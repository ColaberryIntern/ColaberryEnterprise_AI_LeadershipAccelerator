import fs from 'fs';
import path from 'path';
import { VersionContentSchema, KB_REF } from '../../../services/voice/profiles/versionContent';
import { CONSOLE_AGENT_SAFE_TOOLS } from '../../../services/voice/profiles/voiceToolPolicy';
import { ACTOR, AGENT_KEY, ENTRY, KB_KEY, PLACEHOLDERS, PROMPT, demoDraftContent, runSeed, type SeedDeps } from '../seedDemoAutoShopAgent';
import type { KnowledgeEntry } from '../../../services/voice/knowledge/knowledgeStore';

const NUMBER_ID = 'd062263f-2c72-4346-89ff-952a9be472a7';

/** In-memory stand-ins for the profile, knowledge and number stores. */
function fake(opts: { existingAgent?: { name: string; brand_slug: string; direction: string }; published?: boolean; numberRef?: string } = {}) {
  const writes: string[] = [];
  const profiles = new Map<string, any>();
  const versions: Array<{ id: string; profile_id: string; author: string; content: unknown }> = [];
  if (opts.existingAgent) profiles.set(AGENT_KEY, { id: 'p-existing', agent_key: AGENT_KEY, ...opts.existingAgent, name: opts.existingAgent.name });
  let sourceExists = false;
  const entries: KnowledgeEntry[] = [];
  let assigned: string | null = null;
  const d: SeedDeps = {
    agents: {
      findProfileByKey: async (_t, key) => profiles.get(key) ?? null,
      versionCount: async (pid) => versions.filter((v) => v.profile_id === pid).length,
      ensureProfile: async (p) => {
        const existing = profiles.get(p.agentKey);
        if (existing) return { profile: existing, created: false };
        writes.push('profile');
        const row = { id: 'p-new', agent_key: p.agentKey, name: p.name, brand_slug: p.brandSlug, direction: p.direction, tenant_id: p.tenantId };
        profiles.set(p.agentKey, row);
        return { profile: row as any, created: true };
      },
      createDraftVersion: async (pid, raw, author) => {
        const parsed = VersionContentSchema.safeParse(raw);
        if (!parsed.success) throw Object.assign(new Error(parsed.error.message), { name: 'ValidationError' });
        const same = versions.find((v) => v.profile_id === pid && JSON.stringify(v.content) === JSON.stringify(raw)); // content hash
        if (same) return { version: same as any, created: false };
        writes.push('draft');
        const v = { id: `v-${versions.length + 1}`, profile_id: pid, author, content: raw, status: 'draft' };
        versions.push(v);
        return { version: v as any, created: true };
      },
    },
    knowledge: {
      createSource: async () => { if (sourceExists) return { created: false }; sourceExists = true; writes.push('source'); return { created: true }; },
      listEntries: async () => entries.map((e) => ({ ...e })),
      addEntry: async (_k, e) => { writes.push(`add:${e.title}`); const row = { id: `e-${entries.length + 1}`, source_key: KB_KEY, title: e.title, content: e.content, status: 'active' as const, updated_at: '' }; entries.push(row); return { id: row.id, created: true, sameContent: true }; },
      changeEntry: async (_k, id, change) => { writes.push(`change:${id}`); const e = entries.find((x) => x.id === id)!; e.content = change.content!; return true; },
    },
    publishedVersionId: async () => (opts.published ? 'v-pub' : null),
    numbers: {
      getNumber: async (id) => (id === NUMBER_ID ? { id, numberRef: opts.numberRef ?? 'test-line', testLine: true, status: 'active', brandSlug: null } : null),
      getAgent: async (pid) => ({ id: pid, name: 'Demo: auto-shop front desk', brandSlug: 'colaberry', direction: 'inbound', tenantOk: true }),
      assign: async (_n, pid) => { const previous = assigned; assigned = pid; writes.push(`assign:${pid}`); return { previous }; },
    },
  };
  return { d, writes, entries, versions, get assigned() { return assigned; } };
}
const run = (argv: string[], f: ReturnType<typeof fake>) => runSeed(['node', 'seed', ...argv], async () => f.d);

describe('the draft content', () => {
  it('passes the real VersionContentSchema (disclosure says AI, knowledge key format, safety policy)', () => {
    expect(VersionContentSchema.safeParse(demoDraftContent()).success).toBe(true);
  });
  it('reads only the demo knowledge source with a console-safe read-only tool, and names no shop', () => {
    const c = demoDraftContent();
    expect(c.kb_refs).toEqual([KB_KEY]);
    expect(KB_REF.test(KB_KEY)).toBe(true);
    for (const t of c.tool_permissions) expect(CONSOLE_AGENT_SAFE_TOOLS).toContain(t);
    expect(c.disclosure).not.toContain(PLACEHOLDERS.shop);
    expect(c.prompt).not.toContain(PLACEHOLDERS.shop); // the shop lives in knowledge, so a swap needs no new version
  });
  it('the prompt carries the demo rules: five details, read-back, listed prices only with the caveat, honest about being an AI, callback for a person', () => {
    const p = demoDraftContent().prompt;
    for (const s of ['name', 'callback number', 'year, make and model', 'read all five back', 'Quote ONLY a dollar amount listed', 'The final price is confirmed', 'Never estimate', 'Never promise', 'are you a robot', 'call you back']) expect(p).toContain(s);
    // the one dollar figure allowed is the worked example of a discount offer (tested wording, Jan 2)
    expect(p.replace(/^ *A "save \$20" or "\$20 off" offer is a discount[^\n]*$/m, '')).not.toMatch(/\$\d/); // no price lives in the script: prices come from knowledge, so a shop swap needs no new version
  });
});

describe('seed', () => {
  it('creates the source, the placeholder entries, the agent and ONE draft authored by the seed actor', async () => {
    const f = fake();
    const r = await run([], f);
    expect(r.code).toBe(0);
    expect(r.out).toMatchObject({ action: 'seed', profileId: 'p-new', versionId: 'v-1', draftCreated: true });
    expect(f.entries.map((e) => e.title)).toEqual([ENTRY.shop, ENTRY.hours, ENTRY.services, ENTRY.prices]);
    expect(f.versions).toHaveLength(1);
    expect(f.versions[0].author).toBe(ACTOR);
  });

  it('idempotent: a second run writes nothing', async () => {
    const f = fake();
    await run([], f);
    const before = f.writes.length;
    const r = await run([], f);
    expect(r.code).toBe(0);
    expect(r.out).toMatchObject({ draftCreated: false });
    expect(f.writes.length).toBe(before);
    expect(f.versions).toHaveLength(1);
  });

  it('a plain seed never overwrites a shop that was already swapped in', async () => {
    const f = fake();
    await run(['--shop-name', 'Joe\'s Garage'], f);
    await run([], f);
    expect(f.entries.find((e) => e.title === ENTRY.shop)!.content).toBe('Joe\'s Garage');
  });

  it('the key held by a DIFFERENT agent: refused (exit 2), nothing at all written', async () => {
    const f = fake({ existingAgent: { name: 'Someone else', brand_slug: 'colaberry', direction: 'inbound' } });
    const r = await run([], f);
    expect(r.code).toBe(2);
    expect(r.out.refused).toBe('agent_key_taken_by_a_different_agent');
    expect(f.writes).toEqual([]);
    expect(f.entries).toEqual([]);
  });

  it('never approves, publishes, assigns or enables anything', () => {
    const src = fs.readFileSync(path.join(__dirname, '../seedDemoAutoShopAgent.ts'), 'utf8');
    expect(src).not.toMatch(/changeVersionStatus|setNumberInbound|setInbound\(|'approve'|'publish'/);
  });
});

describe('shop swap', () => {
  it('changes only the named entries, prints the previous values, and repeating it writes nothing', async () => {
    const f = fake();
    await run([], f);
    const seeded = f.writes.length;
    const r = await run(['--shop-name', 'Joe\'s Garage', '--hours', 'Mon-Sat 7-7'], f);
    expect(r.code).toBe(0);
    expect(r.out).toMatchObject({ action: 'swap', changed: [ENTRY.shop, ENTRY.hours], previous: { [ENTRY.shop]: PLACEHOLDERS.shop, [ENTRY.hours]: PLACEHOLDERS.hours } });
    expect(f.entries.find((e) => e.title === ENTRY.services)!.content).toBe(PLACEHOLDERS.services);
    expect(f.writes.slice(seeded)).toEqual(['change:e-1', 'change:e-2']); // entries only: no profile, no draft
    const n = f.writes.length;
    await run(['--shop-name', 'Joe\'s Garage', '--hours', 'Mon-Sat 7-7'], f);
    expect(f.writes.length).toBe(n);
  });

  it('refuses a flag without a usable value', async () => {
    const f = fake();
    expect((await run(['--shop-name'], f)).code).toBe(2);
    expect((await run(['--shop-name', '--hours', 'x y'], f)).code).toBe(2);
    expect((await run(['--shop-name', 'x'.repeat(501)], f)).code).toBe(2);
  });
});

describe('new draft (script changed after the first publish)', () => {
  it('adds the missing Prices entry without touching swapped ones, then writes ONE new draft by the seed actor; repeating writes nothing', async () => {
    const f = fake();
    await run([], f);
    await run(['--shop-name', 'Joe\'s Garage'], f);
    f.entries.splice(f.entries.findIndex((e) => e.title === ENTRY.prices), 1); // an agent seeded before prices existed
    (f.versions[0] as { content: unknown }).content = { old: true }; // its first draft had the old script
    const r = await run(['--new-draft'], f);
    expect(r).toMatchObject({ code: 0, out: { action: 'new_draft', profileId: 'p-new', versionId: 'v-2', draftCreated: true } });
    expect(f.entries.find((e) => e.title === ENTRY.prices)!.content).toBe(PLACEHOLDERS.prices);
    expect(f.entries.find((e) => e.title === ENTRY.shop)!.content).toBe('Joe\'s Garage');
    expect(f.versions[1].author).toBe(ACTOR);
    const n = f.writes.length;
    const again = await run(['--new-draft'], f);
    expect(again.out).toMatchObject({ versionId: 'v-2', draftCreated: false });
    expect(f.writes.length).toBe(n);
  });

  it('never brings back an entry that was retired on purpose (the placeholders after a real shop import, Jan 2)', async () => {
    const f = fake();
    await run([], f);
    for (const e of f.entries.filter((x) => x.title !== ENTRY.services)) (e as { status: string }).status = 'retired';
    (f.versions[0] as { content: unknown }).content = { old: true };
    const before = f.writes.length;
    const r = await run(['--new-draft'], f);
    expect(r).toMatchObject({ code: 0, out: { action: 'new_draft', draftCreated: true, knowledge: { added: [] } } });
    expect(f.writes.slice(before).filter((w) => w.startsWith('add:'))).toEqual([]);
    expect((await run([], f)).out).toMatchObject({ knowledge: { added: [] } }); // a plain seed neither
    expect((await run(['--hours', 'Mon-Fri 9-5'], f)).out).toMatchObject({ action: 'swap', added: [ENTRY.hours] }); // an explicit swap still adds
  });

  it('refused before the agent exists, and when the key belongs to a different agent, writing nothing', async () => {
    const none = fake();
    expect((await run(['--new-draft'], none)).out.refused).toBe('agent_not_found');
    expect(none.writes).toEqual([]);
    const other = fake({ existingAgent: { name: 'Someone else', brand_slug: 'colaberry', direction: 'inbound' } });
    expect((await run(['--new-draft'], other)).out.refused).toBe('agent_key_taken_by_a_different_agent');
    expect(other.writes).toEqual([]);
  });

  it('--prices swaps the listed prices like any other entry', async () => {
    const f = fake();
    await run([], f);
    const r = await run(['--prices', 'Oil change $39'], f);
    expect(r.out).toMatchObject({ action: 'swap', changed: [ENTRY.prices], previous: { [ENTRY.prices]: PLACEHOLDERS.prices } });
  });
});

describe('assign / unassign', () => {
  it('refused without a published version', async () => {
    const f = fake();
    await run([], f);
    const r = await run(['--assign', '--number-id', NUMBER_ID, '--expect-ref', 'test-line'], f);
    expect(r).toMatchObject({ code: 2, out: { refused: 'no_published_version' } });
    expect(f.assigned).toBeNull();
  });

  it('refused when the number reference is not the expected one', async () => {
    const f = fake({ published: true, numberRef: 'cora-line' });
    await run([], f);
    const r = await run(['--assign', '--number-id', NUMBER_ID, '--expect-ref', 'test-line'], f);
    expect(r.out).toMatchObject({ refused: 'number_ref_mismatch', actual: 'cora-line' });
    expect(f.assigned).toBeNull();
  });

  it('refused with a bad or unknown number id', async () => {
    const f = fake({ published: true });
    expect((await run(['--assign', '--number-id', 'nope', '--expect-ref', 'test-line'], f)).code).toBe(2);
    expect((await run(['--assign', '--number-id', '11111111-1111-1111-1111-111111111111', '--expect-ref', 'test-line'], f)).out.refused).toBe('number_not_found');
  });

  it('assigns the published agent through assignNumber, then unassigns', async () => {
    const f = fake({ published: true });
    await run([], f);
    const a = await run(['--assign', '--number-id', NUMBER_ID, '--expect-ref', 'test-line'], f);
    expect(a).toMatchObject({ code: 0, out: { action: 'assign', profileId: 'p-new', previous: null } });
    expect(f.assigned).toBe('p-new');
    const u = await run(['--unassign', '--number-id', NUMBER_ID, '--expect-ref', 'test-line'], f);
    expect(u).toMatchObject({ code: 0, out: { action: 'unassign', profileId: null, previous: 'p-new' } });
    expect(f.assigned).toBeNull();
  });

  it('refuses both flags at once', async () => {
    expect((await run(['--assign', '--unassign'], fake())).code).toBe(2);
  });
});

it('no file in this feature carries the test line digits', () => {
  const src = fs.readFileSync(path.join(__dirname, '../seedDemoAutoShopAgent.ts'), 'utf8') + fs.readFileSync(__filename, 'utf8');
  expect(src).not.toMatch(new RegExp(['70', '90'].join('')));
});

it('a caller who asks something first gets an answer, not only a greeting (practice chat, Dec 31)', () => {
  // The old line ("Before you say anything else ... then say 'Thanks for calling <shop name>, how can I help?'") made
  // the agent spend a lookup on the shop name and reply with the greeting alone: 5 of 12 real-model answers.
  expect(PROMPT).not.toMatch(/Before you say anything else/);
  expect(PROMPT).toMatch(/greet AND answer their question in that one reply/);
  expect(PROMPT).toMatch(/Never answer a question with only a greeting/);
});

it('the Jan 2 test battery fixes stay in the prompt (name, AI honesty, discounts, unknowns, spoken read-back)', () => {
  expect(PROMPT).toMatch(/Never say a placeholder such as "\[Shop Name\]"/);
  expect(PROMPT).toMatch(/"shop name" lookup is required in your first turn/);
  expect(PROMPT).toMatch(/Greet only in that first reply/);
  expect(PROMPT).toMatch(/say no, you're not a person, you're the shop's AI assistant/);
  expect(PROMPT).not.toMatch(/say yes, you're the shop's AI assistant/);
  expect(PROMPT).toMatch(/is a discount, not the price/);
  expect(PROMPT).not.toMatch(/starts at <the listed price>/);
  expect(PROMPT).toMatch(/I don't have that detail, but someone from the shop can follow up/);
  expect(PROMPT).toMatch(/Only after they confirm, finish with/);
  expect(PROMPT).toMatch(/never use lists, numbering/);
});
