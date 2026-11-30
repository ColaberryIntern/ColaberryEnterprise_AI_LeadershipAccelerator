// AO9.1 Guide mode: a Guide navigate moves the open screen and is audited; Answer changes nothing; Stop drops to Answer
// as the very next event; the global off switch refuses every agent intent and audits it; raising a mode is a
// permission; a reconnect replays only what was missed.
const logRows: Array<Record<string, unknown>> = [];
const modes = new Map<string, Record<string, unknown>>();
const settings = new Map<string, unknown>();
const changes: Array<Record<string, unknown>> = [];
jest.mock('../../../../config/database', () => ({ sequelize: { transaction: (fn: (t: unknown) => unknown) => fn({}) } }));
jest.mock('../../../../models/AdmissionsOpsAgentLog', () => ({ __esModule: true, default: {
  findOne: jest.fn(async ({ where }: { where: { request_id: string } }) => logRows.find((r) => r.request_id === where.request_id) ?? null),
  bulkCreate: jest.fn(async (rows: Array<Record<string, unknown>>) => { for (const r of rows) if (!logRows.some((x) => x.request_id === r.request_id)) logRows.push(r); }),
} }));
jest.mock('../../../../models/AdmissionsOpsApproval', () => ({ __esModule: true, default: { findOrCreate: jest.fn() } }));
jest.mock('../../../../models/AdmissionsOpsAgentMode', () => ({ __esModule: true, default: {
  findByPk: jest.fn(async (p: string) => modes.get(p) ?? null),
  upsert: jest.fn(async (r: Record<string, unknown>) => { modes.set(r.person as string, { ...r }); }),
  destroy: jest.fn(async ({ where }: { where: { person: string } }) => { modes.delete(where.person); }),
} }));
jest.mock('../../../../models/AdmissionsOpsSettingChange', () => ({ __esModule: true, default: { create: jest.fn(async (r: Record<string, unknown>) => { changes.push(r); }) } }));
jest.mock('../../../settingsService', () => ({ getSetting: async (k: string) => (settings.has(k) ? settings.get(k) : null), setSetting: async (k: string, v: unknown) => { settings.set(k, v); } }));
jest.mock('../../agentReadActions', () => ({ isReadAction: () => false, runReadAction: jest.fn() }));

import { EventEmitter } from 'events';
import type { Response } from 'express';
import { handleIntent, type Caller } from '../../intentService';
import { openStreams, publish, resetChannel, subscribe } from '../guideChannel';
import { resetGuideHooks } from '../guideHooks';
import { agentEnabled, modeFor, registerGuide, setAgentEnabled, setMode, stop } from '../guideState';

const TAIWO = 'taiwo@example.test';
const AGENT: Caller = { onBehalfOf: TAIWO, mgmtRole: 'lead_intake', actor: 'agent', agentId: 'aura', agentVersion: '1' };
const PERSON: Caller = { ...AGENT, actor: 'person', agentId: null, agentVersion: null };
let n = 0;
const navigate = (caller: Caller = AGENT, action = 'payments.open', params: Record<string, string> = {}) =>
  handleIntent({ request_id: `nav-${String(++n).padStart(6, '0')}`, type: 'navigate', screen: 'today', action, params }, caller);

/** A fake response that records what the stream wrote. */
function fakeRes() {
  const r = Object.assign(new EventEmitter(), { head: null as unknown, chunks: [] as string[] });
  return Object.assign(r, { writeHead: (code: number, h: unknown) => { r.head = { code, h }; return r; }, write: (c: string) => { r.chunks.push(c); return true; } }) as unknown as Response & { head: { code: number; h: Record<string, string> }; chunks: string[] };
}
const events = (res: { chunks: string[] }) => res.chunks.filter((c) => c.startsWith('id: ')).map((c) => JSON.parse(c.split('data: ')[1]));

beforeEach(() => { logRows.length = 0; modes.clear(); settings.clear(); changes.length = 0; resetChannel(); registerGuide(); });
afterAll(() => resetGuideHooks());

describe('AO9.1 Guide navigate moves the open screen and is audited', () => {
  it('in Answer mode the agent navigate is refused, audited and pushes nothing', async () => {
    const res = fakeRes(); subscribe(TAIWO, res, null);
    expect(await navigate()).toMatchObject({ outcome: 'refused', reason: 'answer_mode_changes_nothing_on_screen' });
    expect(logRows[0]).toMatchObject({ actor_kind: 'agent', mode: 'answer', outcome: 'refused' });
    expect(events(res)).toEqual([]);
  });
  it('in Guide mode it is done, audited with the mode, and the screen receives it once; a replay pushes nothing', async () => {
    await setMode(TAIWO, 'guide', 'ali@example.test', true);
    const res = fakeRes(); subscribe(TAIWO, res, null);
    const r = await handleIntent({ request_id: 'nav-guide-000001', type: 'navigate', screen: 'today', action: 'payments.open', params: { filter: 'failures' } }, AGENT);
    expect(r).toMatchObject({ outcome: 'done', replayed: false });
    expect(logRows.find((x) => x.request_id === 'nav-guide-000001')).toMatchObject({ mode: 'guide', outcome: 'done', intent_type: 'navigate' });
    expect(events(res)).toEqual([{ type: 'navigate', screen: 'payments', params: { filter: 'failures' } }]);
    await handleIntent({ request_id: 'nav-guide-000001', type: 'navigate', screen: 'today', action: 'payments.open', params: { filter: 'failures' } }, AGENT);
    expect(events(res)).toHaveLength(1);
  });
  it('annotate highlights a target in Guide mode; a draft or action can never be annotated into done', async () => {
    await setMode(TAIWO, 'guide', 'ali@example.test', true);
    const res = fakeRes(); subscribe(TAIWO, res, null);
    await handleIntent({ request_id: 'ann-000001', type: 'annotate', screen: 'payments', action: 'payments.open', params: { target: 'check-paid_vs_activated', note: 'Start here' } }, AGENT);
    expect(events(res)).toEqual([{ type: 'annotate', screen: 'payments', target: 'check-paid_vs_activated', note: 'Start here' }]);
    expect(await handleIntent({ request_id: 'ann-000002', type: 'annotate', screen: 'student360', action: 'student360.draftMessage', params: {} }, AGENT)).toMatchObject({ outcome: 'refused', reason: 'use_invoke_for_this_action' });
    expect(events(res)).toHaveLength(1);
  });
  it('a person own navigation is recorded and pushes nothing (the person is already there)', async () => {
    const res = fakeRes(); subscribe(TAIWO, res, null);
    expect(await navigate(PERSON)).toMatchObject({ outcome: 'done' });
    expect(events(res)).toEqual([]);
  });
});

describe('AO9.1 Stop drops to Answer within one event', () => {
  it('after Stop the next event is the mode change, and the next agent navigate is refused', async () => {
    await setMode(TAIWO, 'guide', 'ali@example.test', true);
    const res = fakeRes(); subscribe(TAIWO, res, null);
    await navigate();
    expect(await stop(TAIWO)).toMatchObject({ mode: 'answer', run: 2 });
    expect(events(res).slice(-1)).toEqual([{ type: 'mode', mode: 'answer', reason: 'Stopped' }]);
    expect(await navigate()).toMatchObject({ outcome: 'refused' });
    expect(events(res).slice(-1)[0]).toMatchObject({ type: 'mode' });
    expect(await modeFor(TAIWO)).toBe('answer');
  });
});

describe('AO9.1 global off: every agent intent refused and audited', () => {
  it('off refuses navigate, invoke and annotate from the agent with a logged reason; screens are told; a person still works', async () => {
    await setMode(TAIWO, 'guide', 'ali@example.test', true);
    const res = fakeRes(); subscribe(TAIWO, res, null);
    await setAgentEnabled(false, 'ali@example.test');
    expect(events(res).slice(-1)).toEqual([{ type: 'agent', enabled: false }]);
    const r = await Promise.all([navigate(),
      handleIntent({ request_id: 'inv-off-000001', type: 'invoke', screen: 'students', action: 'students.search', params: { query: 'a' } }, AGENT),
      handleIntent({ request_id: 'ann-off-000001', type: 'annotate', screen: 'payments', action: 'payments.open', params: {} }, AGENT)]);
    expect(r.map((x) => [x.outcome, x.reason])).toEqual([['refused', 'agent_turned_off'], ['refused', 'agent_turned_off'], ['refused', 'agent_turned_off']]);
    expect(logRows.filter((x) => x.reason === 'agent_turned_off')).toHaveLength(3);
    expect(events(res).filter((e) => e.type === 'navigate')).toEqual([]);
    expect(await navigate(PERSON)).toMatchObject({ outcome: 'done' });
    expect(changes.map((c) => c.setting)).toContain('admissions_ops_agent_enabled');
    await setAgentEnabled(true, 'ali@example.test');
    expect(await agentEnabled()).toBe(true);
  });
});

describe('AO9.1 the mode is per person and raising it is a permission', () => {
  it('Guide needs the permission; Answer never does; each change is audited; another person is untouched', async () => {
    expect(await setMode(TAIWO, 'guide', TAIWO, false)).toEqual({ ok: false, reason: 'needs_permission' });
    expect(await modeFor(TAIWO)).toBe('answer');
    expect(await setMode(TAIWO, 'guide', 'ali@example.test', true)).toMatchObject({ ok: true, mode: 'guide' });
    expect(await modeFor('Taiwo@Example.test')).toBe('guide');
    expect(await modeFor('other@example.test')).toBe('answer');
    expect(await setMode(TAIWO, 'answer', TAIWO, false)).toMatchObject({ ok: true, mode: 'answer' });
    expect(changes.filter((c) => c.setting === `agent_mode:${TAIWO}`).map((c) => (c.new_value as { mode: string }).mode)).toEqual(['guide', 'answer']);
  });
});

describe('AO9.1 the channel: reconnect, buffer, close', () => {
  it('opens as an unbuffered event stream; a reconnect with Last-Event-ID replays only what came after', () => {
    const first = fakeRes(); const off = subscribe(TAIWO, first, null);
    expect(first.head).toMatchObject({ code: 200, h: { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' } });
    const a = publish(TAIWO, { type: 'navigate', screen: 'today', params: {} });
    publish(TAIWO, { type: 'navigate', screen: 'payments', params: {} });
    off();
    expect(openStreams(TAIWO)).toBe(0);
    publish(TAIWO, { type: 'navigate', screen: 'support', params: {} }); // sent while disconnected
    const again = fakeRes(); subscribe(TAIWO, again, a);
    expect(events(again).map((e) => e.screen)).toEqual(['payments', 'support']);
    const fresh = fakeRes(); subscribe(TAIWO, fresh, null);
    expect(events(fresh)).toEqual([]); // a new tab does not replay history
  });
  it('keeps only the last 50 events per person; another person never sees them', () => {
    for (let i = 0; i < 60; i++) publish(TAIWO, { type: 'navigate', screen: `s${i}`, params: {} });
    const res = fakeRes(); subscribe(TAIWO, res, 0);
    expect(events(res)).toHaveLength(50);
    expect(events(res)[0].screen).toBe('s10');
    const other = fakeRes(); subscribe('other@example.test', other, 0);
    expect(events(other)).toEqual([]);
  });
});

describe('AO9.1 a mode never changes without its audit row', () => {
  it('when the audit write fails the mode is put back (or removed) and nothing is pushed', async () => {
    const Change = jest.requireMock('../../../../models/AdmissionsOpsSettingChange').default;
    const res = fakeRes(); subscribe(TAIWO, res, null);
    Change.create.mockRejectedValueOnce(new Error('db down'));
    await expect(setMode(TAIWO, 'guide', 'ali@example.test', true)).rejects.toThrow('db down');
    expect(await modeFor(TAIWO)).toBe('answer');
    expect(modes.has(TAIWO)).toBe(false);
    await setMode(TAIWO, 'guide', 'ali@example.test', true);
    Change.create.mockRejectedValueOnce(new Error('db down'));
    await expect(stop(TAIWO)).rejects.toThrow('db down');
    expect(await modeFor(TAIWO)).toBe('guide');
    expect(events(res).map((e) => e.mode)).toEqual(['guide']);
  });
});

describe('AO9.1 setting the mode a person already has records nothing', () => {
  it('a second Guide is a no-op: same run, no audit row, nothing pushed; Stop always records', async () => {
    const res = fakeRes(); subscribe(TAIWO, res, null);
    const first = await setMode(TAIWO, 'guide', 'ali@example.test', true);
    const again = await setMode(TAIWO, 'guide', 'ali@example.test', true);
    expect(again).toEqual(first);
    expect(changes.filter((c) => c.setting === `agent_mode:${TAIWO}`)).toHaveLength(1);
    expect(events(res)).toHaveLength(1);
    await stop(TAIWO); await stop(TAIWO);
    expect(events(res).filter((e) => e.reason === 'Stopped')).toHaveLength(2);
  });
});
