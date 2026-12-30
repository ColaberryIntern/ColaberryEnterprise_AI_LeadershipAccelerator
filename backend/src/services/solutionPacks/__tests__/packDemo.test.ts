import { demoSummary, demoTurn, knowledgeFor, MESSAGES, startDemo } from '../packDemo';
import type { DemoSettings } from '../packDemoSettings';
import { MAX_TURNS } from '../packDemoPrompt';
import { SEQ_STARTED } from '../packDemoStore';
import type { SolutionPackRow } from '../packSchema';
import { reply, world, type World } from './memoryPackWorld';

/** SP1.2: the demo's caps and failure paths, with every boundary in memory. */
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const logs = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

const CID = '7c0e0000-0000-4000-8000-000000000001';

async function started(w: World, over: Partial<DemoSettings> = {}): Promise<{ pack: SolutionPackRow; id: string }> {
  const pack = w.packs.rows[0];
  const session = await w.sessionRows.insert({ field_lead_source_id: w.sources.rows[0].id, correlation_id: CID });
  const settings: DemoSettings = {
    agency: 'Sample Agency', agent_first_name: 'Sam', website: null, city: 'Sampletown', office_hours: null, office_hours_source: null,
    lines: [], persona: pack.personas[0].key, summary_email: null, ...over,
  };
  const r = await startDemo(pack, session.id, settings, CID, w.demo);
  expect(r.status).toBe('ok');
  return { pack, id: session.id };
}

describe('startDemo', () => {
  it('records pack_demo_started once and purges expired demos first', async () => {
    const w = world();
    const { pack, id } = await started(w);
    await startDemo(pack, id, (await w.knowledge.findDemo(id))!.settings as DemoSettings, CID, w.demo);
    expect(w.store.events.filter((e) => e.seq === SEQ_STARTED)).toHaveLength(1);
    expect(w.knowledge.purges).toBe(2);
  });

  it('reads the site, prefills hours from it, and reuses it for the next demo on that site (24 h cache)', async () => {
    const w = world();
    w.pages.set('https://agency.example.com/', { url: 'https://agency.example.com/', title: 'Sample Agency', description: '', text: 'Open Mon-Fri 9am-5pm. Auto and home.' });
    await started(w, { website: 'https://agency.example.com' });
    expect(w.knowledge.rows[0]).toMatchObject({ site_status: 'read', site_key: 'agency.example.com' });
    expect((w.knowledge.rows[0].settings as DemoSettings).office_hours).toBe('Mon-Fri 9am-5pm');
    const fetches: string[] = [];
    w.demo.fetchPage = async (u) => { fetches.push(u); return null; };
    await started(w, { website: 'https://www.agency.example.com/' });
    expect(fetches).toEqual([]);
    expect(w.knowledge.rows[1].site_status).toBe('cached');
  });

  it('still opens when the site cannot be read, and skips reads past the daily cap', async () => {
    const w = world();
    await started(w, { website: 'https://down.example.com' });
    expect(w.knowledge.rows[0].site_status).toBe('failed');
    w.demo.siteReadsPerDay = 0;
    expect((await knowledgeFor('https://other.example.com', CID, w.demo)).status).toBe('skipped');
  });

  it('a purge failure is logged, not silent, and the demo still opens', async () => {
    const w = world();
    w.knowledge.purgeExpired = async () => { throw new Error('db down'); };
    await started(w);
    expect(logs().some((l) => l.event === 'pack_demo_purge_failed')).toBe(true);
  });
});

describe('demoTurn caps', () => {
  it('answers a turn and records pack_demo_message', async () => {
    const w = world();
    const { pack, id } = await started(w);
    w.model.next.push(reply('Happy to help. What is your name?'));
    const r = await demoTurn(pack, id, { history: [], message: 'I need a quote' }, CID, w.demo);
    expect(r).toMatchObject({ status: 'ok', turn: 1, turns_left: MAX_TURNS - 1 });
    expect(w.store.events.some((e) => e.name === 'pack_demo_message')).toBe(true);
  });

  it('stops at the turn cap without calling the model', async () => {
    const w = world();
    const { pack, id } = await started(w);
    w.store.turns.set(id, MAX_TURNS);
    expect(await demoTurn(pack, id, { history: [], message: 'hi' }, CID, w.demo)).toEqual({ status: 'turns_used', message: MESSAGES.turnsUsed });
    expect(w.model.calls).toHaveLength(0);
  });

  it('fails closed at the daily call ceiling, and when the ceiling cannot be read', async () => {
    const w = world();
    const { pack, id } = await started(w);
    w.store.calls = w.demo.dailyCalls;
    expect((await demoTurn(pack, id, { history: [], message: 'hi' }, CID, w.demo)).status).toBe('ceiling');
    w.store.calls = 0;
    w.store.callsToday = async () => { throw new Error('ai_events unreachable'); };
    expect((await demoTurn(pack, id, { history: [], message: 'hi' }, CID, w.demo)).status).toBe('ceiling');
    w.store.callsToday = async () => 0;
    w.demo.spentToday = async () => 99;
    expect((await demoTurn(pack, id, { history: [], message: 'hi' }, CID, w.demo)).status).toBe('ceiling');
    expect(w.model.calls).toHaveLength(0);
  });

  it('a model timeout or error is a friendly unavailable with error_class logged', async () => {
    const w = world();
    const { pack, id } = await started(w);
    w.model.next.push('hang');
    const t = await demoTurn(pack, id, { history: [], message: 'hi' }, CID, w.demo);
    expect(t).toEqual({ status: 'unavailable', message: MESSAGES.unavailable, errorClass: 'TimeoutError' });
    w.model.next.push(Object.assign(new Error('429'), { status: 429 }));
    const e = await demoTurn(pack, id, { history: [], message: 'hi' }, CID, w.demo);
    expect(e.status).toBe('unavailable');
    const failed = logs().filter((l) => l.event === 'pack_demo_model_failed');
    expect(failed).toHaveLength(2);
    expect(failed[0].error_class).toBe('TimeoutError');
    expect(failed[1].error_class).toBeTruthy();
  });

  it('redacts a restricted number before it reaches the model', async () => {
    const w = world();
    const { pack, id } = await started(w);
    await demoTurn(pack, id, { history: [], message: 'my license number is D1234567' }, CID, w.demo);
    expect(w.model.calls[0].user).not.toContain('1234567');
  });

  it('no session, or no start, answers without a model call', async () => {
    const w = world();
    const pack = w.packs.rows[0];
    expect((await demoTurn(pack, '5e550000-0000-4000-8000-000000000999', { history: [], message: 'hi' }, CID, w.demo)).status).toBe('no_session');
    const s = await w.sessionRows.insert({ field_lead_source_id: w.sources.rows[0].id, correlation_id: CID });
    expect((await demoTurn(pack, s.id, { history: [], message: 'hi' }, CID, w.demo)).status).toBe('not_started');
    expect(w.model.calls).toHaveLength(0);
  });
});

describe('demoSummary', () => {
  it('returns the summary on screen and records pack_demo_summary', async () => {
    const w = world();
    const { pack, id } = await started(w);
    w.model.next.push(JSON.stringify({ line: 'auto', fields: { name: 'Pat Example', phone: '555-0100' }, callback: 'tomorrow 2 PM', notes: null, urgent: false }));
    const r = await demoSummary(pack, id, [{ role: 'visitor', text: 'quote' }], CID, w.demo);
    expect(r.status).toBe('ok');
    if (r.status === 'ok') expect(r.summary.line).toBe('auto');
    expect(w.store.events.some((e) => e.name === 'pack_demo_summary')).toBe(true);
  });

  it('an unusable summary is unavailable (ContractViolation), never a half summary', async () => {
    const w = world();
    const { pack, id } = await started(w);
    w.model.next.push('nope');
    expect(await demoSummary(pack, id, [{ role: 'visitor', text: 'quote' }], CID, w.demo)).toMatchObject({ status: 'unavailable', errorClass: 'ContractViolation' });
  });
});
