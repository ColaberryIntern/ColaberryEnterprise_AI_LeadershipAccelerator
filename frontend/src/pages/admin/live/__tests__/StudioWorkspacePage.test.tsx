import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The class workspace (WL4.3): tabs, the computed checklist, the cohort row with the Accelerator's own
 * actions (the same QR, Edit and Attendance modals), the storyline preview, the deck and brief cards,
 * and the Setup tab for a login that cannot read the workspace.
 */
jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));
jest.mock('../../../../services/weeklyLiveWorkspaceApi', () => ({
  ...jest.requireActual('../../../../services/weeklyLiveWorkspaceApi'),
  getWorkspace: jest.fn(), setProofReady: jest.fn(), getCohortSessions: jest.fn(), getDeck: jest.fn(), startDeck: jest.fn(), getBrief: jest.fn(), startBrief: jest.fn(), approveBrief: jest.fn(),
  getBlueprint: jest.fn(), editBlueprint: jest.fn(), unlockBlueprint: jest.fn(),
}));
jest.mock('../../../../components/admin/ClassKitModal', () => ({ __esModule: true, default: ({ sessionId }: { sessionId: string }) => <div data-testid="class-kit-modal">{sessionId}</div> }));
jest.mock('../StudioSetupPage', () => ({ __esModule: true, default: ({ embedded }: { embedded?: boolean }) => <div data-testid="setup-form">{embedded ? 'embedded' : 'page'}</div> }));
jest.mock('../../../../services/weeklyLiveHandoffApi', () => ({ __esModule: true, getHandoff: jest.fn() }));
jest.mock('../StudioRail', () => ({ __esModule: true, default: () => <nav aria-label="Studio" /> }));

import apiClient from '../../../../utils/api';
import * as wsApi from '../../../../services/weeklyLiveWorkspaceApi';
import { getHandoff } from '../../../../services/weeklyLiveHandoffApi';
import StudioWorkspacePage from '../workspace/StudioWorkspacePage';

const api = wsApi as jest.Mocked<typeof wsApi>;
const http = apiClient as unknown as { patch: jest.Mock; get: jest.Mock };
const SID = 's-ep2'; const CID = 'c-nov';
const slide = (title: string, over: Partial<wsApi.StorySlide> = {}): wsApi.StorySlide => ({ title, min: 5, do: `Do for ${title}`, say: [`Say for ${title}`], read: '', clip: '', follow: `Screen for ${title}`, prompt: null, vote: false, ...over });
const ws = (over: Partial<wsApi.Workspace> = {}): wsApi.Workspace => ({
  session: { id: SID, title: 'It Works While You Sleep (Weekly Live Ep 2)', cohortId: CID, cohortName: 'Cohort - November 2026', sessionNumber: 5, date: '2026-11-30', start: '18:30', end: '19:30', status: 'scheduled', meetingLink: 'https://colaberry.zoom.us/j/8563379136' },
  plan: { id: 'p1', status: 'chosen', origin: 'adopted', topic: { title: 'Stop Doing It Nightly', week: 8, score: 90 } },
  deck: { saved: true, studio: true, slides: [slide('Welcome', { min: 2 }), slide('Sort the inbox', { prompt: 'Copy prompt: Sort', clip: 'A useful sort tells you what could go wrong.' }), slide('Vote', { vote: true })] },
  brief: null,
  checklist: [
    { key: 'session', label: 'Session in the batch', state: 'done', detail: 'Scheduled.' }, { key: 'zoom', label: 'Zoom link set', state: 'done', detail: 'Meeting 8563379136.' },
    { key: 'deck', label: 'Deck saved', state: 'done', detail: '16 slides.' }, { key: 'brief', label: "Jackie's brief sent", state: 'manual', detail: 'Promoted outside Studio.' },
    { key: 'proof', label: 'Proof marked ready', state: 'todo', detail: 'Mark it.' },
  ],
  ...over,
});
const rows: wsApi.CohortSession[] = [
  { id: 's-ep1', cohort_id: CID, session_number: 3, title: 'Your Know-How Is Now a Product', description: '', session_date: '2026-11-23', start_time: '18:30:00', end_time: '19:30:00', session_type: 'core', meeting_link: '', status: 'completed' },
  { id: SID, cohort_id: CID, session_number: 5, title: 'It Works While You Sleep (Weekly Live Ep 2)', description: '', session_date: '2026-11-30', start_time: '18:30:00', end_time: '19:30:00', session_type: 'core', meeting_link: '', status: 'scheduled' },
];

let container: HTMLDivElement; let root: Root;
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); }); };
const open = async () => {
  act(() => { root.render(<MemoryRouter initialEntries={[`/admin/live/studio/${SID}`]}><Routes><Route path="/admin/live/studio/:sessionId" element={<StudioWorkspacePage />} /></Routes></MemoryRouter>); });
  await flush();
};
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`no button "${text}"`); act(() => { b.click(); }); await flush(); };

beforeEach(() => {
  (getHandoff as unknown as jest.Mock).mockResolvedValue({ enabled: false, handoff: null });
  jest.clearAllMocks();
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  api.getWorkspace.mockResolvedValue(ws()); api.getCohortSessions.mockResolvedValue({ sessions: rows, enrollments: [{ id: 'e1', full_name: 'Ada Learner', email: 'ada@example.com', company: 'Acme' }] });
  api.setProofReady.mockResolvedValue(ws());
  http.get.mockResolvedValue({ data: { records: [] } });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('the workspace', () => {
  it('has five tabs and opens on Session, with the class title and batch', async () => {
    await open();
    expect(Array.from(container.querySelectorAll('[role="tab"]')).map((t) => t.textContent)).toEqual(['Session', 'Setup', 'Live', 'Content', 'Hub']);
    expect(container.querySelector('h1')!.textContent).toBe('It Works While You Sleep (Weekly Live Ep 2)');
    expect(container.textContent).toContain('Cohort - November 2026 · 2026-11-30 at 18:30 Central');
    expect(api.getWorkspace).toHaveBeenCalledWith(SID);
  });

  it('shows the computed checklist, and marking the proof saves it', async () => {
    await open();
    const items = Array.from(q('ws-checklist')!.querySelectorAll('li')).map((li) => [li.getAttribute('data-state'), li.textContent]);
    expect(items.map((i) => i[0])).toEqual(['done', 'done', 'done', 'manual', 'todo']);
    expect(items[3][1]).toContain('Not needed');
    await press('Mark proof ready');
    expect(api.setProofReady).toHaveBeenCalledWith(SID, true);
    expect(api.getWorkspace).toHaveBeenCalledTimes(2);
  });

  it('highlights this class in the cohort table, with the actions only on its row', async () => {
    await open();
    const trs = Array.from(q('ws-sessions')!.querySelectorAll('tbody tr'));
    expect(trs.map((tr) => tr.getAttribute('aria-current'))).toEqual([null, 'true']);
    expect(trs[0].querySelectorAll('button')).toHaveLength(0);
    expect(Array.from(trs[1].querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Present', 'Rehearse', 'Guide', 'QR', 'Edit', 'Attendance']);
    expect((container.querySelector('a[href^="/admin/accelerator"]') as HTMLAnchorElement).getAttribute('href')).toBe(`/admin/accelerator?tab=sessions&cohort=${CID}`);
  });

  it('QR, Edit and Attendance open the Accelerator\'s own modals', async () => {
    await open();
    await press('QR');
    expect(q('class-kit-modal')!.textContent).toBe(SID);
    await press('Edit');
    expect(container.querySelector('.modal-title')!.textContent).toBe('Edit Session');
    expect((container.querySelector('#sfTitle') as HTMLInputElement).value).toBe('It Works While You Sleep (Weekly Live Ep 2)');
    http.patch.mockResolvedValue({ data: {} });
    await press('Update');
    expect(http.patch).toHaveBeenCalledWith(`/api/admin/accelerator/sessions/${SID}`, expect.objectContaining({ title: 'It Works While You Sleep (Weekly Live Ep 2)', session_number: 5, live_enabled: false }));
    await press('Attendance');
    expect(http.get).toHaveBeenCalledWith(`/api/admin/accelerator/sessions/${SID}/attendance`);
    expect(container.textContent).toContain('Ada Learner');
  });

  it('a failed sessions load says so and keeps Present and QR, without Edit or Attendance', async () => {
    api.getCohortSessions.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 500 } }));
    await open();
    expect(q('ws-sessions-failed')!.textContent).toContain('could not be loaded');
    expect(q('ws-sessions')).toBeNull();
    expect(Array.from(q('ws-sessions-failed')!.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Present', 'Rehearse', 'Guide', 'QR']);
    await press('QR');
    expect(q('class-kit-modal')!.textContent).toBe(SID);
  });

  it('the storyline shows a presenter preview of any slide', async () => {
    await open();
    expect(q('ws-preview')!.textContent).toContain('Say for Welcome');
    act(() => { (q('ws-slides')!.querySelectorAll('button')[1] as HTMLButtonElement).click(); });
    await flush();
    expect(q('ws-preview')!.textContent).toContain('A useful sort tells you what could go wrong.');
    expect(q('ws-preview')!.textContent).toContain('Copy prompt: Sort');
  });

  it('a class planned outside Studio has no deck or brief cards', async () => {
    await open();
    expect(q('ws-deck')).toBeNull(); expect(q('ws-brief')).toBeNull();
  });

  it('Setup embeds the setup form, and the later tabs say what is coming', async () => {
    await open();
    await press('Setup');
    expect(q('setup-form')!.textContent).toBe('embedded');
    await press('Content');
    expect(container.textContent).toContain('arrives with a later release');
  });

  it('a login that cannot read the workspace still gets the Setup tab', async () => {
    api.getWorkspace.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 403 } }));
    await open();
    expect(Array.from(container.querySelectorAll('[role="tab"]')).map((t) => t.textContent)).toEqual(['Setup']);
    expect(q('setup-form')).not.toBeNull();
  });

  it('a missing class says so', async () => {
    api.getWorkspace.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 404 } }));
    await open();
    expect(container.textContent).toContain('could not be found');
    expect(q('ws-tabs')).toBeNull();
  });

  it('passes axe', async () => {
    await open();
    const r = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('deck and brief for a class Studio planned', () => {
  const created = () => ws({ plan: { id: 'p1', status: 'chosen', origin: 'created', topic: { title: 'Stop Doing It Nightly', week: 8, score: 90 } }, deck: { saved: false, studio: false, slides: [] } });
  const deckStatus = (over: Partial<wsApi.DeckStatus> = {}): wsApi.DeckStatus => ({ status: 'none', error: null, problems: [], saved: false, slides: 0, sessionId: SID, locked: 0, notPlaced: [], ...over });
  const briefView = (over: Partial<wsApi.BriefView> = {}): wsApi.BriefView => ({ status: 'none', error: null, problems: [], html: null, approved: false, sending: false, sendError: null, todoUrl: null, ...over });
  beforeEach(() => { api.getWorkspace.mockResolvedValue(created()); api.getDeck.mockResolvedValue(deckStatus()); api.getBrief.mockResolvedValue(briefView()); });

  it('builds the deck', async () => {
    api.startDeck.mockResolvedValue(deckStatus({ status: 'ready', saved: true, slides: 15 }));
    await open();
    await press('Build the deck');
    expect(api.startDeck).toHaveBeenCalledWith('p1', false);
  });

  it('shows the rules a failed write broke', async () => {
    api.getDeck.mockResolvedValue(deckStatus({ status: 'failed', error: 'The session plan broke 1 rule(s).', problems: ['no hot seat slide'] }));
    await open();
    expect(q('ws-deck')!.textContent).toContain('no hot seat slide');
    expect(button('Write it again')).toBeDefined();
  });

  it('WL9.6: a new plan over reviewed edits asks first, then keeps them', async () => {
    api.getDeck.mockResolvedValue(deckStatus({ status: 'ready', saved: true, slides: 15, locked: 2 }));
    api.startDeck.mockRejectedValueOnce({ response: { status: 409, data: { error: 'You edited 2 fields on this plan. Confirm to write it.', code: 'has_edits' } } });
    await open();
    expect(q('ws-deck-kept')!.textContent).toBe('2 reviewed edits are kept on a new plan.');
    await press('Write a new plan');
    expect(api.startDeck).toHaveBeenLastCalledWith('p1', true, false);
    expect(q('ws-deck-confirm')!.textContent).toContain('You edited 2 fields');
    expect(q('ws-deck')!.querySelector('[role="alert"]')).toBeNull();
    api.startDeck.mockResolvedValue(deckStatus({ status: 'writing' }));
    await press('Write it, keep my edits');
    expect(api.startDeck).toHaveBeenLastCalledWith('p1', true, true);
    expect(q('ws-deck-confirm')).toBeNull();
  });

  it('WL9.6: edits a new plan could not place are named', async () => {
    api.getDeck.mockResolvedValue(deckStatus({ status: 'ready', saved: true, slides: 15, locked: 1, notPlaced: ['slides.3.headline'] }));
    await open();
    expect(q('ws-deck')!.textContent).toContain('no matching slide for: Slide 4 headline');
  });

  it('WL9.6: Edit the plan opens the editor', async () => {
    api.getDeck.mockResolvedValue(deckStatus({ status: 'ready', saved: true, slides: 15 }));
    api.getBlueprint.mockResolvedValue({ blueprint: { promise: 'One job that runs while you sleep.', slides: [] }, locked: [], notPlaced: [] });
    await open();
    expect(q('deck-editor')).toBeNull();
    await press('Edit the plan');
    expect(api.getBlueprint).toHaveBeenCalledWith('p1');
    expect(q('deck-editor')).not.toBeNull();
  });

  it('approving the brief asks first, then sends once', async () => {
    api.getBrief.mockResolvedValue(briefView({ status: 'ready', html: '<html><body>Brief</body></html>' }));
    api.approveBrief.mockResolvedValue(briefView({ status: 'ready', approved: true, todoUrl: 'https://3.basecamp.com/x/todos/1' }));
    await open();
    expect(q('ws-brief')!.querySelector('iframe')!.getAttribute('sandbox')).toBe('');
    await press('Approve and send to Jackie');
    expect(api.approveBrief).not.toHaveBeenCalled();
    expect(q('ws-brief')!.textContent).toContain('This creates a to-do for Jackie in Basecamp.');
    api.getBrief.mockResolvedValue(briefView({ status: 'ready', approved: true, todoUrl: 'https://3.basecamp.com/x/todos/1' }));
    await press('Send it');
    expect(api.approveBrief).toHaveBeenCalledTimes(1);
    expect((q('ws-brief')!.querySelector('a') as HTMLAnchorElement).getAttribute('href')).toBe('https://3.basecamp.com/x/todos/1');
  });
});
