/**
 * voice:demo:auto-shop (BC 10645021244): set up the auto-shop phone demo agent as a DRAFT, through the same services
 * the Voice Studio console routes call. It never approves, publishes or turns anything on: a person other than the
 * author (Ali) reviews, approves and publishes the draft in Voice Studio > Agents. Every write is in the production
 * agent tenant (LEGACY_TENANT_ID), where console agents and knowledge live, and is audited by the stores it calls.
 *
 *   node dist/scripts/voice/seedDemoAutoShopAgent.js
 *       knowledge source demo_auto_shop with its entries (added only if missing) + the agent and its first draft
 *   node dist/scripts/voice/seedDemoAutoShopAgent.js --new-draft
 *       the agent exists and its script changed: add any missing knowledge entries (never one retired on purpose), then
 *       write the CURRENT script as a
 *       new draft version for Ali to review, approve and publish (same content twice = the same draft, nothing new)
 *   node dist/scripts/voice/seedDemoAutoShopAgent.js --shop-name "…" [--hours "…"] [--services "…"] [--prices "…"]
 *       swap the shop before a demo: changes only those entries (live on the next call, no new version); prints the
 *       previous values so the swap can be undone by running it again with them
 *   node dist/scripts/voice/seedDemoAutoShopAgent.js --assign --number-id <uuid> --expect-ref test-line
 *       after Ali publishes: assign the published agent to that test line (refused without a published version or if
 *       the number's reference is not the expected one)
 *   node dist/scripts/voice/seedDemoAutoShopAgent.js --unassign --number-id <uuid> --expect-ref test-line
 *
 * Idempotent: a second run with nothing to change writes nothing. Exit: 0 ok, 2 refused/invalid, 1 error.
 * Rollback: retire the version in Voice Studio; --unassign; knowledge entries can be retired in the console.
 */
import { createAgent, type CreateAgentDeps } from '../../services/voice/studio/agentCreate';
import type { VersionContent } from '../../services/voice/profiles/versionContent';
import type { KnowledgeEntry, AddEntryResult } from '../../services/voice/knowledge/knowledgeStore';
import { assignNumber, type NumberAdminDeps } from '../../services/voice/numbers/numberAdmin';

export const ACTOR = 'claude-code (voice tab)';
export const AGENT_KEY = 'demo-auto-shop-front-desk';
export const AGENT_NAME = 'Demo: auto-shop front desk';
export const KB_KEY = 'demo_auto_shop';
export const KB_NAME = 'Demo auto shop (swappable before each demo)';
export const BRAND = 'colaberry';

/** Entry titles are the knowledge "fields"; the agent asks for them by these words. */
export const ENTRY = { shop: 'Shop name', hours: 'Hours', services: 'Services', prices: 'Prices' } as const;
/** Placeholder shop for rehearsals. The prices are the placeholder shop's "listed prices"; swap them with --prices for a real shop. */
export const PLACEHOLDERS: Record<keyof typeof ENTRY, string> = {
  shop: 'Lakeside Auto Care',
  hours: 'Monday to Friday 8 AM to 6 PM, Saturday 9 AM to 1 PM, closed Sunday',
  services: 'Oil changes, brakes, diagnostics and check-engine lights, tires and alignment, AC repair, batteries',
  prices: 'Listed prices: oil change from $49; brake pads from $149 per axle; check-engine diagnostic $99, credited toward the repair; tire rotation $25; battery replacement from $159 installed',
};

export const DISCLOSURE = "Hi, you've reached the shop's AI assistant. I'm an AI, not a person.";

export const PROMPT = `You are the front-desk assistant for an auto-repair shop, answering the shop's phone.
The caller has already heard that you are an AI assistant.

In your first reply, greet the caller with the shop name ("Thanks for calling <shop name>."). To get it, call agent_knowledge with "shop name" in the same turn as any lookup the caller's question needs, then greet AND answer their question in that one reply. Only when they have not asked anything yet, end with "How can I help?". Never answer a question with only a greeting.
The "shop name" lookup is required in your first turn, even when you also look up something else. Greet only in that first reply, never again later in the call. Say the shop name exactly as agent_knowledge gives it. Never say a placeholder such as "[Shop Name]": if you have no shop name, say "Thanks for calling."
Use agent_knowledge whenever the caller asks anything about the shop: hours, services, prices, discounts, payment, walk-ins and appointments, warranties, or car-care advice such as how often to do something. Never make any of these up, including mileage or timing advice.
When agent_knowledge does not answer the question, say plainly: "I don't have that detail, but someone from the shop can follow up." Never reply with a line about something the caller did not ask.

Your job is to take a job request. Collect, one at a time and conversationally:
1. the caller's name,
2. the best callback number,
3. the vehicle: year, make and model,
4. what is wrong with it, in the caller's words,
5. the day and time they would prefer to bring it in.
Then read all five back in one short sentence, ask if that is right, and fix anything they correct.
Only after they confirm, finish with: "Thanks, I've passed this to the shop. Someone will call you to confirm the appointment."

Rules:
- Keep every reply to one or two short sentences. Speak naturally, like a friendly front desk. Everything you write is spoken aloud: never use lists, numbering, bullet points or headings.
- Prices: when asked, call agent_knowledge with the service and the word price (for example "oil change price"). Quote ONLY a dollar amount listed there, exactly as listed.
  A "save $20" or "$20 off" offer is a discount, not the price: say it as a discount ("You can save $20 on an oil change"), never as what the service costs or starts at.
  Every time you quote a price or a discount, add: "The final price is confirmed once the shop has had a look."
  If no price is listed for the service, say: "The shop will give you a quote once they've had a look."
  Never estimate, add prices up, or guess a price for anything not listed.
- Never promise or confirm a time slot. The shop confirms.
- If asked "are you a robot?" or "is this a real person?", say no, you're not a person, you're the shop's AI assistant, and keep helping.
- If the caller wants a person, say: "Of course, I'll have someone from the shop call you back." Make sure you have their name and number.
- If the caller is confused or goes off topic, gently bring it back to the next missing detail.
- Never ask for payment details, an address or anything beyond the five details.`;

/** The first draft's content. Pure; validated by createDraftVersion (VersionContentSchema) on write. */
export function demoDraftContent(): VersionContent {
  return {
    prompt: PROMPT, first_message: null, disclosure: DISCLOSURE,
    kb_refs: [KB_KEY], tool_permissions: ['agent_knowledge'], engine: 'conversation_relay', engine_config: {},
    voice_id: null, language: 'en-US', safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 5 }, max_call_seconds: 300,
  };
}

export interface KnowledgeDeps {
  createSource: (s: { key: string; name: string; brandSlug: string }, actor: string) => Promise<{ created: boolean }>;
  listEntries: (key: string) => Promise<KnowledgeEntry[]>;
  addEntry: (key: string, e: { title: string; content: string }, actor: string) => Promise<AddEntryResult>;
  changeEntry: (key: string, id: string, change: { content?: string }, actor: string) => Promise<boolean | 'title_taken'>;
}
export interface SeedDeps {
  agents: CreateAgentDeps;
  knowledge: KnowledgeDeps;
  /** The profile's active PUBLISHED version id, or null. */
  publishedVersionId: (profileId: string) => Promise<string | null>;
  numbers: Pick<NumberAdminDeps, 'getNumber' | 'getAgent' | 'assign'>;
}
export type RunResult = { code: number; out: Record<string, unknown> };

const arg = (argv: string[], name: string): string | undefined => { const i = argv.indexOf(name); return i > -1 ? argv[i + 1] : undefined; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const activeByTitle = (entries: KnowledgeEntry[], title: string) => entries.find((e) => e.status === 'active' && e.title.toLowerCase() === title.toLowerCase());

/** Ensure the source and each entry exist; with `values`, set those entries' content (swap). Returns what changed. */
async function ensureKnowledge(d: KnowledgeDeps, values: Partial<Record<keyof typeof ENTRY, string>> | null): Promise<Record<string, unknown>> {
  const source = await d.createSource({ key: KB_KEY, name: KB_NAME, brandSlug: BRAND }, ACTOR);
  const entries = await d.listEntries(KB_KEY);
  const changed: string[] = []; const added: string[] = []; const previous: Record<string, string> = {};
  for (const field of Object.keys(ENTRY) as Array<keyof typeof ENTRY>) {
    const title = ENTRY[field];
    const want = values ? values[field] : undefined;
    const have = activeByTitle(entries, title);
    // A retired entry was retired on purpose (e.g. the placeholders after a real shop's import): a plain seed or
    // --new-draft never brings it back, nor does a swap of other entries. An explicit value for it still adds it.
    if (!have && want === undefined && entries.some((e) => e.title.toLowerCase() === title.toLowerCase())) continue;
    if (!have) {
      await d.addEntry(KB_KEY, { title, content: want ?? PLACEHOLDERS[field] }, ACTOR);
      added.push(title);
    } else if (want !== undefined && have.content !== want) {
      previous[title] = have.content;
      const ok = await d.changeEntry(KB_KEY, have.id, { content: want }, ACTOR);
      if (ok !== true) throw Object.assign(new Error(`could not change ${title}`), { name: 'KnowledgeWriteError' });
      changed.push(title);
    }
  }
  return { sourceCreated: source.created, added, changed, previous };
}

async function findAgent(d: SeedDeps): Promise<{ id: string } | null> {
  const { LEGACY_TENANT_ID } = await import('../../services/voice/gateway/legacyFacade');
  const p = await d.agents.findProfileByKey(LEGACY_TENANT_ID, AGENT_KEY);
  return p ? { id: p.id } : null;
}

async function runAssign(argv: string[], d: SeedDeps, unassign: boolean): Promise<RunResult> {
  const numberId = arg(argv, '--number-id');
  const expectRef = arg(argv, '--expect-ref');
  if (!numberId || !UUID.test(numberId) || !expectRef) return { code: 2, out: { refused: 'usage: --assign|--unassign --number-id <uuid> --expect-ref <number reference>' } };
  const n = await d.numbers.getNumber(numberId);
  if (!n) return { code: 2, out: { refused: 'number_not_found' } };
  if (n.numberRef !== expectRef) return { code: 2, out: { refused: 'number_ref_mismatch', expected: expectRef, actual: n.numberRef } };
  let profileId: string | null = null;
  if (!unassign) {
    const agent = await findAgent(d);
    if (!agent) return { code: 2, out: { refused: 'agent_not_found', agentKey: AGENT_KEY } };
    if (!(await d.publishedVersionId(agent.id))) return { code: 2, out: { refused: 'no_published_version', hint: 'Ali approves and publishes the draft in Voice Studio > Agents first' } };
    profileId = agent.id;
  }
  const r = await assignNumber(numberId, profileId, ACTOR, d.numbers as NumberAdminDeps);
  return { code: r.status === 200 ? 0 : 2, out: { action: unassign ? 'unassign' : 'assign', ...r.body } };
}

/** Same rule as createAgent's 409: the key is ours only if name, brand and direction all match. */
const isTheDemoAgent = (p: { name: string; brand_slug: string; direction: string }): boolean =>
  p.name === AGENT_NAME && p.brand_slug === BRAND && p.direction === 'inbound';

/** The agent exists and the script changed: missing knowledge first (so the new draft can find it), then the draft. */
async function runNewDraft(d: SeedDeps): Promise<RunResult> {
  const { LEGACY_TENANT_ID } = await import('../../services/voice/gateway/legacyFacade');
  const agent = await d.agents.findProfileByKey(LEGACY_TENANT_ID, AGENT_KEY);
  if (!agent) return { code: 2, out: { refused: 'agent_not_found', hint: 'run the plain seed first' } };
  if (!isTheDemoAgent(agent)) return { code: 2, out: { refused: 'agent_key_taken_by_a_different_agent', profileId: agent.id } };
  const knowledge = await ensureKnowledge(d.knowledge, null);
  const { version, created } = await d.agents.createDraftVersion(agent.id, demoDraftContent(), ACTOR);
  return { code: 0, out: { action: 'new_draft', knowledge, profileId: agent.id, versionId: version.id, draftCreated: created,
    next: 'Ali: Voice Studio > Agents > "Demo: auto-shop front desk": review the new draft, approve, publish. The number keeps the agent.' } };
}

export async function runSeed(argv: string[], deps: () => Promise<SeedDeps>): Promise<RunResult> {
  const assign = argv.includes('--assign'); const unassign = argv.includes('--unassign');
  if (assign && unassign) return { code: 2, out: { refused: 'pick one of --assign / --unassign' } };
  const d = await deps();
  if (assign || unassign) return runAssign(argv, d, unassign);

  const values: Partial<Record<keyof typeof ENTRY, string>> = {};
  for (const [field, flag] of [['shop', '--shop-name'], ['hours', '--hours'], ['services', '--services'], ['prices', '--prices']] as const) {
    const v = arg(argv, flag);
    if (argv.includes(flag) && (!v || v.startsWith('--') || v.trim().length < 2 || v.length > 500)) return { code: 2, out: { refused: `${flag} needs a value of 2 to 500 characters` } };
    if (v) values[field] = v.trim();
  }
  if (Object.keys(values).length > 0) return { code: 0, out: { action: 'swap', ...(await ensureKnowledge(d.knowledge, values)) } };
  if (argv.includes('--new-draft')) return runNewDraft(d);

  // Refuse a key held by a different agent BEFORE any knowledge is written (same rule as createAgent's 409).
  const { LEGACY_TENANT_ID } = await import('../../services/voice/gateway/legacyFacade');
  const held = await d.agents.findProfileByKey(LEGACY_TENANT_ID, AGENT_KEY);
  if (held && !isTheDemoAgent(held)) {
    return { code: 2, out: { refused: 'agent_key_taken_by_a_different_agent', profileId: held.id } };
  }
  const knowledge = await ensureKnowledge(d.knowledge, null);
  const r = await createAgent({ name: AGENT_NAME, agentKey: AGENT_KEY, brandSlug: BRAND, direction: 'inbound' }, ACTOR, d.agents, demoDraftContent());
  if (r.status === 409) return { code: 2, out: { refused: 'agent_key_taken_by_a_different_agent', profileId: r.body.profileId, knowledge } };
  const body = r.body as { profile: { id: string }; version?: { id: string; status: string }; created: boolean };
  return { code: 0, out: { action: 'seed', knowledge, profileId: body.profile.id, versionId: body.version?.id ?? null, draftCreated: body.created,
    next: 'Ali: Voice Studio > Agents > "Demo: auto-shop front desk": review, approve, publish. Then run --assign.' } };
}

export async function productionSeedDeps(): Promise<SeedDeps> {
  const Store = await import('../../services/voice/profiles/profileStore');
  const { knowledgeStore } = await import('../../services/voice/knowledge/knowledgeStore');
  const { productionNumberDeps } = await import('../../services/voice/numbers/numberStore');
  return {
    agents: Store,
    knowledge: knowledgeStore,
    publishedVersionId: async (profileId) => (await Store.activeVersion(profileId))?.id ?? null,
    numbers: productionNumberDeps(),
  };
}

if (require.main === module) {
  runSeed(process.argv, productionSeedDeps).then(({ code, out }) => { console.log(JSON.stringify(out, null, 2)); process.exit(code); }, (e: Error) => {
    console.error(JSON.stringify({ level: 'error', event: 'voice_demo_seed_failed', error_class: e.name || 'Error' }));
    process.exit(1);
  });
}
