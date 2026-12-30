import { parseMintArgs, runMint } from '../../../scripts/mintSolutionPackSources';
import { applyMint, mintName, planMint } from '../packSourceMinting';
import { flyerSheet, MAX_FLYERS } from '../packFlyer';
import { packRedirectFor } from '../packUrls';
import { livePack, memoryPackStore, readFixture, draftPack } from './memoryPackWorld';
import { memoryStore, REGISTRY } from '../../synapseConnect/__tests__/memoryLeadSourceStore';

/**
 * SP1.3 and SP1.4: minting the pack's field sources from the outreach list, the redirect a pack code gets, and the
 * flyer sheet. The fixture is synthetic (made-up agencies, 555 numbers, example domains, RFC 5737 address).
 */
const LIST = readFixture('insurance.agencies.example.json') as Array<Record<string, string>>;
let n = 0;
const codes = () => `gen${String(++n).padStart(3, '0')}`;

function setup() {
  const sources = memoryStore();
  const packs = memoryPackStore([livePack()]);
  return { sources, packs, deps: { sources, packs, code: codes } };
}

describe('mint', () => {
  it('plans one walk source per row, named "INS01 <agency>", and creates them', async () => {
    const { sources, deps, packs } = setup();
    const plan = await planMint(LIST, 'insurance', deps);
    expect(plan.rows.map((r) => r.action)).toEqual(['create', 'create', 'create']);
    expect(sources.inserts).toBe(0);
    const { created } = await applyMint(plan, deps);
    expect(created).toHaveLength(3);
    expect(created[0]).toMatchObject({ name: 'INS01 Example Harbor Insurance', kind: 'walk', city: 'Sampletown', ends_on: null, solution_pack_id: packs.rows[0].id, lead_source_id: REGISTRY, slug: 'pack-insurance-ins01' });
    expect(created[0].code).toMatch(/^gen\d{3}$/);
  });

  it('stores only code, name and city: no phone, address or website from the list', async () => {
    const { sources, deps } = setup();
    await applyMint(await planMint(LIST, 'insurance', deps), deps);
    const stored = JSON.stringify(sources.rows);
    expect(stored).not.toContain('555-0100');
    expect(stored).not.toContain('100 Example Way');
    expect(stored).not.toContain('agency-one.example.com');
  });

  it('a rerun creates 0', async () => {
    const { deps } = setup();
    await applyMint(await planMint(LIST, 'insurance', deps), deps);
    const again = await planMint(LIST, 'insurance', deps);
    expect(again.rows.map((r) => r.action)).toEqual(['exists', 'exists', 'exists']);
    expect((await applyMint(again, deps)).created).toHaveLength(0);
  });

  it('a slug on another pack is a conflict and is never changed', async () => {
    const { sources, deps } = setup();
    await sources.insert({ slug: 'pack-insurance-ins02', code: 'keepme', name: 'Something else', kind: 'walk', city: null, area: null, starts_on: null, ends_on: null, audience: null,
      primary_objective: null, secondary_objective: null, follow_up_preference: null, lead_source_id: null, brand_event_id: null, created_by: null, solution_pack_id: null });
    const plan = await planMint(LIST, 'insurance', deps);
    expect(plan.rows[1]).toMatchObject({ action: 'conflict', code: 'keepme' });
    await applyMint(plan, deps);
    expect(sources.rows.find((r) => r.slug === 'pack-insurance-ins02')?.name).toBe('Something else');
  });

  it('a generated code that collides draws again', async () => {
    const { sources, deps } = setup();
    const draws = ['card', 'card', 'fresh1', 'fresh2', 'fresh3'];
    await applyMint(await planMint(LIST, 'insurance', deps), { ...deps, code: () => draws.shift()! });
    expect(sources.rows.filter((r) => r.slug.startsWith('pack-')).map((r) => r.code)).toEqual(['fresh1', 'fresh2', 'fresh3']);
  });

  it('refuses a malformed list, a repeated code and an unknown pack', async () => {
    const { deps } = setup();
    await expect(planMint([{ name: 'x' }], 'insurance', deps)).rejects.toMatchObject({ errorClass: 'ValidationError' });
    await expect(planMint([LIST[0], LIST[0]], 'insurance', deps)).rejects.toMatchObject({ errorClass: 'ValidationError' });
    await expect(planMint(LIST, 'dental', deps)).rejects.toMatchObject({ errorClass: 'NotFound' });
    expect(mintName('ins7', 'A'.repeat(300))).toHaveLength(200);
  });

  it('the script is a dry run unless --apply', async () => {
    const { sources, deps } = setup();
    expect(parseMintArgs(['list.json'])).toEqual({ file: 'list.json', pack: 'insurance', apply: false });
    expect(parseMintArgs(['--pack', 'dental', 'list.json', '--apply'])).toEqual({ file: 'list.json', pack: 'dental', apply: true });
    expect(() => parseMintArgs([])).toThrow(/Usage/);
    const dry = await runMint({ file: 'x', pack: 'insurance', apply: false }, deps, () => JSON.stringify(LIST));
    expect(dry.created).toBe(0);
    expect(dry.text).toMatch(/DRY RUN/);
    expect(sources.inserts).toBe(0);
    expect((await runMint({ file: 'x', pack: 'insurance', apply: true }, deps, () => JSON.stringify(LIST))).created).toBe(3);
  });
});

describe('a pack code', () => {
  it('redirects to the pack URL when the pack is live, and not for a draft unless previewing', async () => {
    const { sources, deps, packs } = setup();
    await applyMint(await planMint(LIST, 'insurance', deps), deps);
    const code = sources.rows.find((r) => r.slug === 'pack-insurance-ins01')!.code;
    const sourceDeps = { store: sources, now: () => new Date(), code: () => 'x' };
    expect(await packRedirectFor(code, sourceDeps, packs, false)).toBe(`/solutions/insurance?s=${code}`);
    expect(await packRedirectFor('card', sourceDeps, packs, false)).toBeNull();
    packs.rows[0].status = 'draft';
    expect(await packRedirectFor(code, sourceDeps, packs, false)).toBeNull();
    expect(await packRedirectFor(code, sourceDeps, packs, true)).toBe(`/solutions/insurance?s=${code}`);
  });
});

describe('flyerSheet', () => {
  it('renders N flyers with distinct QR URLs, in the order asked, and reports unknown codes', async () => {
    const { sources, deps, packs } = setup();
    await applyMint(await planMint(LIST, 'insurance', deps), deps);
    const own = sources.rows.filter((r) => r.solution_pack_id);
    const all = await flyerSheet(packs.rows[0], sources.rows, null, 'https://enterprise.colaberry.ai');
    expect(all.flyers).toHaveLength(3);
    expect(new Set(all.flyers.map((f) => f.url)).size).toBe(3);
    expect(new Set(all.flyers.map((f) => f.qr_data_uri)).size).toBe(3);
    expect(all.flyers[0].url).toBe(`https://enterprise.colaberry.ai/solutions/insurance?s=${own[0].code}`);
    expect(all.flyers[0].qr_data_uri).toMatch(/^data:image\/svg\+xml;base64,/);
    const two = await flyerSheet(packs.rows[0], sources.rows, [own[2].code, 'card', 'nope'], 'https://enterprise.colaberry.ai');
    expect(two.flyers.map((f) => f.code)).toEqual([own[2].code]);
    expect(two.unknown_codes).toEqual(['card', 'nope']);
    expect(MAX_FLYERS).toBeGreaterThanOrEqual(30);
  });

  it('a pack with no codes renders no flyers', async () => {
    const packs = memoryPackStore([draftPack()]);
    expect((await flyerSheet(packs.rows[0], [], null)).flyers).toEqual([]);
  });
});
