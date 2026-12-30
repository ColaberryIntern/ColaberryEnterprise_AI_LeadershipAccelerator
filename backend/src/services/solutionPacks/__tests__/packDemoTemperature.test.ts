const created: Array<Record<string, unknown>> = [];
jest.mock('../../openaiInstrumented', () => ({
  getInstrumentedOpenAI: () => ({
    chat: { completions: { create: jest.fn(async (body: Record<string, unknown>) => { created.push(body); return { choices: [{ message: { content: '{"reply":"Hi there, what is your name?"}' } }] }; }) } },
  }),
}));

import { DEMO_TEMPERATURE, demoSummary, demoTurn, modelComplete, startDemo } from '../packDemo';
import type { DemoSettings } from '../packDemoSettings';
import { world } from './memoryPackWorld';

/**
 * "We don't do scripts": a demo reply samples at DEMO_TEMPERATURE (0.7) through the real Connect client, while the
 * summary (and every other Connect caller) keeps the client default, 0. The hard rules are not left to temperature:
 * the prompt, guardReply and the acceptance checker hold them (see packDemoPrompt.test.ts, packAcceptanceChecks.test.ts).
 */
const CID = '7c0e0000-0000-4000-8000-000000000003';
let spies: jest.SpyInstance[] = [];
beforeEach(() => { created.length = 0; spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));

async function started() {
  const w = world();
  w.demo.complete = modelComplete();
  w.demo.timeoutMs = 1000;
  const pack = w.packs.rows[0];
  const s = await w.sessionRows.insert({ field_lead_source_id: w.sources.rows[0].id, correlation_id: CID });
  const settings: DemoSettings = { agency: 'Sample Agency', agent_first_name: 'Sam', website: null, city: 'Sampletown', office_hours: null, office_hours_source: null, lines: [], persona: pack.personas[0].key, summary_email: null };
  await startDemo(pack, s.id, settings, CID, w.demo);
  return { w, pack, id: s.id };
}

describe('demo sampling temperature', () => {
  it('is 0.7 by decision', () => expect(DEMO_TEMPERATURE).toBe(0.7));

  it('a demo reply goes to the model at 0.7', async () => {
    const { w, pack, id } = await started();
    expect((await demoTurn(pack, id, { history: [], message: 'I need a quote' }, CID, w.demo)).status).toBe('ok');
    expect(created).toHaveLength(1);
    expect(created[0].temperature).toBe(0.7);
  });

  it('the summary keeps the default 0 (same conversation, same fields)', async () => {
    const { w, pack, id } = await started();
    await demoSummary(pack, id, [{ role: 'visitor', text: 'quote' }], CID, w.demo);
    expect(created).toHaveLength(1);
    expect(created[0].temperature).toBe(0);
  });

  it('the fake world records the same split', async () => {
    const w = world();
    const pack = w.packs.rows[0];
    const s = await w.sessionRows.insert({ field_lead_source_id: w.sources.rows[0].id, correlation_id: CID });
    await startDemo(pack, s.id, { agency: 'A', agent_first_name: 'S', website: null, city: 'C', office_hours: null, office_hours_source: null, lines: [], persona: pack.personas[0].key, summary_email: null }, CID, w.demo);
    await demoTurn(pack, s.id, { history: [], message: 'hi' }, CID, w.demo);
    w.model.next.push('nope');
    await demoSummary(pack, s.id, [{ role: 'visitor', text: 'hi' }], CID, w.demo);
    expect(w.model.calls.map((c) => c.temperature)).toEqual([0.7, undefined]);
  });
});
