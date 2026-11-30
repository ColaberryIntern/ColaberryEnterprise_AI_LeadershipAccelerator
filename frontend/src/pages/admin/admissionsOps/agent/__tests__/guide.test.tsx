import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from 'util';
import { GuideProvider, useGuide } from '../guideContext';
import AgentDock from '../AgentDock';
import { backoff, openGuideStream, parseSse, stopAgent, type GuideEvent, type ModeState } from '../../../../../services/admissionsOpsGuideApi';

jest.mock('../../../../../services/admissionsOpsGuideApi', () => ({ ...jest.requireActual('../../../../../services/admissionsOpsGuideApi'), stopAgent: jest.fn(async () => ({ mode: 'answer', run: 2 })) }));
jest.mock('../../../../../services/admissionsOpsApi', () => ({ postIntent: jest.fn(async () => ({})), newRequestId: () => 'r-1' }));
(globalThis as { TextDecoder?: unknown }).TextDecoder ??= NodeTextDecoder;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('AO9.1 the stream client', () => {
  it('parses complete events, keeps a partial one for the next chunk, and reads the id', () => {
    const a = parseSse('id: 4\nevent: navigate\ndata: {"type":"navigate","screen":"payments","params":{}}\n\n: keep-alive\n\nid: 5\ndata: {"type":"mo');
    expect(a.events).toEqual([{ id: 4, data: '{"type":"navigate","screen":"payments","params":{}}' }]);
    expect(parseSse(`${a.rest}de","mode":"answer","reason":"Stopped"}\n\n`).events).toEqual([{ id: 5, data: '{"type":"mode","mode":"answer","reason":"Stopped"}' }]);
  });
  it('backs off 1, 2, 4 ... seconds, never past 30', () => {
    expect([0, 1, 2, 5, 9].map(backoff)).toEqual([1000, 2000, 4000, 30000, 30000]);
  });
  it('reconnects after a drop and sends Last-Event-ID so nothing is missed or repeated; the token goes in a header', async () => {
    jest.useFakeTimers();
    localStorage.setItem('admin_token', 'tok');
    const enc = new NodeTextEncoder();
    const body = (text: string) => { let sent = false; return { getReader: () => ({ read: async () => (sent ? { done: true, value: undefined } : (sent = true, { done: false, value: enc.encode(text) })) }) }; };
    const calls: Array<Record<string, string>> = [];
    const fetchImpl = jest.fn(async (_url: string, init: { headers: Record<string, string> }) => { calls.push(init.headers); return { ok: true, body: calls.length === 1 ? body('id: 7\ndata: {"type":"agent","enabled":false}\n\n') : body('') }; });
    const got: GuideEvent[] = []; const states: string[] = [];
    const close = openGuideStream((e) => got.push(e), (s) => states.push(s), fetchImpl as unknown as typeof fetch);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(got).toEqual([{ type: 'agent', enabled: false }]);
    await act(async () => { jest.advanceTimersByTime(1000); await Promise.resolve(); await Promise.resolve(); });
    expect(calls[0]).toEqual({ Accept: 'text/event-stream', Authorization: 'Bearer tok' });
    expect(calls[1]).toMatchObject({ Authorization: 'Bearer tok', 'Last-Event-ID': '7' });
    expect(states).toContain('retrying');
    close();
    jest.useRealTimers();
  });
});

describe('AO9.1 Guide on the open screen', () => {
  let host: HTMLDivElement; let root: Root; let push: (e: GuideEvent) => void = () => undefined;
  const fakeOpen = ((onEvent: (e: GuideEvent) => void) => { push = onEvent; return () => undefined; }) as typeof openGuideStream;
  const Where = () => <span data-testid="where">{useLocation().pathname + useLocation().search}</span>;
  const Mode = () => <span data-testid="mode">{useGuide().mode}</span>;
  const mount = async (load: () => Promise<ModeState>) => {
    await act(async () => { root.render(<MemoryRouter initialEntries={['/admin/admissions-ops']}><GuideProvider open={fakeOpen} load={load}><AgentDock screenId="today" /><Where /><Mode /><div data-testid="check-paid_vs_activated">x</div></GuideProvider></MemoryRouter>); });
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
  };
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
  beforeEach(() => { jest.clearAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });
  const GUIDE: ModeState = { mode: 'guide', run: 1, set_by: 'ali', updated_at: null, enabled: true, may_raise: false };

  it('navigate moves the screen with its filter; annotate highlights the element with its note', async () => {
    await mount(async () => GUIDE);
    expect(q('ops-dock-mode')?.textContent).toBe('Guide mode');
    await act(async () => push({ type: 'navigate', screen: 'payments', params: { filter: 'failures' } }));
    expect(q('where')?.textContent).toBe('/admin/admissions-ops/payments?filter=failures');
    await act(async () => push({ type: 'annotate', screen: 'payments', target: 'check-paid_vs_activated', note: 'Start here' }));
    expect(q('check-paid_vs_activated')?.classList.contains('ops-guide-highlight')).toBe(true);
    expect(q('check-paid_vs_activated')?.getAttribute('data-guide-note')).toBe('Start here');
    await act(async () => push({ type: 'annotate', screen: 'payments', target: 'nope', note: '' }));
    // A missing target is reported once the 2 s of retries are over: wait for the note itself, not a fixed delay.
    for (let i = 0; i < 80 && q('ops-dock-note')?.textContent !== 'Could not find nope on this screen'; i++) await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(q('ops-dock-note')?.textContent).toBe('Could not find nope on this screen');
  });
  it('Stop drops to Answer; a mode event from the server does the same in every tab; off shows on the dock', async () => {
    await mount(async () => GUIDE);
    await act(async () => { (q('ops-dock-stop') as HTMLButtonElement).click(); });
    expect(stopAgent).toHaveBeenCalledTimes(1);
    expect(q('mode')?.textContent).toBe('answer');
    expect(q('ops-dock-stop')).toBeNull();
    await act(async () => push({ type: 'mode', mode: 'guide', reason: 'Guide mode turned on' }));
    await act(async () => push({ type: 'mode', mode: 'answer', reason: 'Stopped' }));
    expect(q('ops-dock-mode')?.textContent).toBe('Answer mode');
    await act(async () => push({ type: 'agent', enabled: false }));
    expect(q('ops-dock-mode')?.textContent).toBe('Turned off');
    expect(q('ops-dock-note')?.textContent).toBe('The agent was turned off for everyone');
  });
  it('in Answer mode there is no Stop and the dock says so', async () => {
    await mount(async () => ({ ...GUIDE, mode: 'answer' }));
    expect(q('ops-dock-mode')?.textContent).toBe('Answer mode');
    expect(q('ops-dock-stop')).toBeNull();
  });
});

describe('AO9.1 highlight is safe', () => {
  it('a target with quotes or backslashes cannot break out of the selector; nothing matches, nothing throws', () => {
    const { highlight } = jest.requireActual('../guideContext');
    const el = document.createElement('div'); el.setAttribute('data-testid', 'ok'); document.body.appendChild(el);
    expect(highlight('ok', '')).toBe(true);
    expect(highlight('x"] , [data-testid="ok', '')).toBe(false);
    expect(highlight('a\b', '')).toBe(false);
    el.remove();
  });
});

describe('AO9.1 attempt 2: the stream survives a move, and a highlight lands on the new screen', () => {
  let host: HTMLDivElement; let root: Root;
  beforeEach(() => { jest.clearAllMocks(); jest.useFakeTimers(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); jest.useRealTimers(); });
  it('navigate then annotate: one stream, never closed, and the target on the new screen is highlighted', async () => {
    let push: (e: GuideEvent) => void = () => undefined; let opens = 0; let closes = 0;
    const open = ((onEvent: (e: GuideEvent) => void) => { opens += 1; push = onEvent; return () => { closes += 1; }; }) as typeof openGuideStream;
    const load = async (): Promise<ModeState> => ({ mode: 'guide', run: 1, set_by: 'ali', updated_at: null, enabled: true, may_raise: false });
    await act(async () => { root.render(<MemoryRouter initialEntries={['/admin/admissions-ops']}><GuideProvider open={open} load={load}><Routes>
      <Route path="/admin/admissions-ops" element={<p>today</p>} />
      <Route path="/admin/admissions-ops/payments" element={<div data-testid="check-paid_vs_activated">payments</div>} />
    </Routes></GuideProvider></MemoryRouter>); });
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
    await act(async () => { push({ type: 'navigate', screen: 'payments', params: {} }); push({ type: 'annotate', screen: 'payments', target: 'check-paid_vs_activated', note: 'Start here' }); });
    await act(async () => { jest.advanceTimersByTime(150); await Promise.resolve(); });
    expect([opens, closes]).toEqual([1, 0]);
    expect(host.querySelector('[data-testid="check-paid_vs_activated"]')?.classList.contains('ops-guide-highlight')).toBe(true);
  });
  it('a move or highlight that arrives while this screen is in Answer is dropped', async () => {
    let push: (e: GuideEvent) => void = () => undefined;
    const open = ((onEvent: (e: GuideEvent) => void) => { push = onEvent; return () => undefined; }) as typeof openGuideStream;
    const load = async (): Promise<ModeState> => ({ mode: 'answer', run: 1, set_by: null, updated_at: null, enabled: true, may_raise: false });
    const Where = () => <span data-testid="where">{useLocation().pathname}</span>;
    await act(async () => { root.render(<MemoryRouter initialEntries={['/admin/admissions-ops']}><GuideProvider open={open} load={load}><Where /></GuideProvider></MemoryRouter>); });
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
    await act(async () => push({ type: 'navigate', screen: 'payments', params: {} }));
    expect(host.querySelector('[data-testid="where"]')?.textContent).toBe('/admin/admissions-ops');
  });
  it('a Stop that fails is said on the dock, not swallowed', async () => {
    (stopAgent as jest.Mock).mockRejectedValueOnce(new Error('500'));
    const load = async (): Promise<ModeState> => ({ mode: 'guide', run: 1, set_by: null, updated_at: null, enabled: true, may_raise: false });
    await act(async () => { root.render(<MemoryRouter><GuideProvider open={(() => () => undefined) as typeof openGuideStream} load={load}><AgentDock screenId="today" /></GuideProvider></MemoryRouter>); });
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
    await act(async () => { (host.querySelector('[data-testid="ops-dock-stop"]') as HTMLButtonElement).click(); await Promise.resolve(); });
    expect(host.querySelector('[data-testid="ops-dock-stop-failed"]')?.textContent).toBe('Stop did not go through. Press it again.');
  });
  it('a 401 or 403 ends the stream instead of retrying forever', async () => {
    const fetchImpl = jest.fn(async () => ({ ok: false, status: 401, body: null }));
    const states: string[] = [];
    const close = openGuideStream(() => undefined, (s) => states.push(s), fetchImpl as unknown as typeof fetch);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { jest.advanceTimersByTime(60_000); await Promise.resolve(); });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(states).toEqual(['off']);
    close();
  });
});

describe('AO9.1 a move that arrives before the mode is known is held, not dropped', () => {
  it('held until the mode loads, then applied in Guide (and dropped in Answer)', async () => {
    const host = document.createElement('div'); document.body.appendChild(host); const root = createRoot(host);
    let push: (e: GuideEvent) => void = () => undefined; let resolve: (m: ModeState) => void = () => undefined;
    const open = ((onEvent: (e: GuideEvent) => void) => { push = onEvent; return () => undefined; }) as typeof openGuideStream;
    const load = () => new Promise<ModeState>((r) => { resolve = r; });
    const Where = () => <span data-testid="where">{useLocation().pathname}</span>;
    await act(async () => { root.render(<MemoryRouter initialEntries={['/admin/admissions-ops']}><GuideProvider open={open} load={load}><Where /></GuideProvider></MemoryRouter>); });
    await act(async () => push({ type: 'navigate', screen: 'payments', params: {} }));
    expect(host.querySelector('[data-testid="where"]')?.textContent).toBe('/admin/admissions-ops');
    await act(async () => { resolve({ mode: 'guide', run: 1, set_by: 'ali', updated_at: null, enabled: true, may_raise: false }); await Promise.resolve(); });
    expect(host.querySelector('[data-testid="where"]')?.textContent).toBe('/admin/admissions-ops/payments');
    act(() => root.unmount()); host.remove();
  });
});
