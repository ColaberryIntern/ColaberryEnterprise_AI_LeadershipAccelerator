import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import type { Assignment } from '../assignmentApi';

const mockRecorder = jest.fn();
jest.mock('../TryRecorder', () => ({
  TryRecorder: (p: { segmentIndex: number; prompt: string; onScored?: () => void }) => { mockRecorder(p); return <div data-testid={`rec-${p.segmentIndex}`}>{p.prompt}</div>; },
}));
const mockApi = { list: jest.fn(), start: jest.fn(), checks: jest.fn() };
jest.mock('../assignmentApi', () => ({
  fetchAssignmentsApi: (...a: unknown[]) => mockApi.list(...a),
  startAssignmentApi: (...a: unknown[]) => mockApi.start(...a),
  setAssignmentChecksApi: (...a: unknown[]) => mockApi.checks(...a),
}));

/* eslint-disable import/first */
import { AssignmentView } from '../AssignmentView';
import { CareerPrepRoom } from '../CareerPrepRoom';
import { RoomRail } from '../RoomRail';
import { useAssignments, type AssignmentsApi } from '../useAssignments';
/* eslint-enable import/first */

let root: Root | null = null;
let host: HTMLDivElement | null = null;
function mount(el: React.ReactElement): HTMLDivElement {
  const h = document.createElement('div');
  document.body.appendChild(h);
  const r = createRoot(h);
  host = h; root = r;
  act(() => { r.render(el); });
  return h;
}
afterEach(() => { if (root) { const r = root; act(() => r.unmount()); } host?.remove(); host = null; root = null; });
beforeEach(() => { mockRecorder.mockReset(); Object.values(mockApi).forEach((m) => m.mockReset()); });
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const q = (h: HTMLElement, id: string) => h.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

const base: Assignment = {
  id: 'fde-returns-assistant', title: 'Forward Deployed Engineer: put a returns assistant to work', role: 'Forward Deployed Engineer',
  summary: 'You work for Tallgrove AI.', fictionNote: 'Both companies and every figure are made up, and the AI is simulated.',
  path: '/career-prep/simulations/fde-returns-assistant/index.html',
  exercises: [{ name: 'Discovery room', does: 'Interview five people.' }, { name: 'Go or no-go', does: 'Decide on the pilot.' }],
  questions: [
    { index: 0, asker: 'Finance', text: 'Can it pay the same refund twice?', evidence: 'Reference build checks', answered: true, goodAnswer: ['Each refund has its own key.'] },
    { index: 1, asker: 'Sponsor', text: 'Is it worth the money?', evidence: 'Business value page', answered: false, goodAnswer: null },
  ],
  selfChecks: [{ index: 0, text: 'I can say how much staff time it saves.', checked: true }, { index: 1, text: 'I can explain the $250 limit.', checked: false }],
  sessionId: 's1', startedAt: '2026-12-30T10:00:00Z', completedAt: null, answered: 1, total: 2,
};
const view = (a: Assignment, over: Partial<React.ComponentProps<typeof AssignmentView>> = {}) =>
  <AssignmentView a={a} busy={false} problem={null} onStart={jest.fn()} onChecks={jest.fn()} onScored={jest.fn()} {...over} />;

describe('AssignmentView', () => {
  it('always says the work is fictional, and opens the simulation in a new tab without an opener', () => {
    const h = mount(view(base));
    expect(q(h, 'cp-asg-fiction')!.textContent).toMatch(/made up/);
    const link = q(h, 'cp-asg-open') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(base.path);
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
  });
  it('before starting: one Start button, no recorder, and the self-checks are locked', () => {
    const onStart = jest.fn();
    const h = mount(view({ ...base, sessionId: null, answered: 0 }, { onStart }));
    act(() => (q(h, 'cp-asg-start') as HTMLButtonElement).click());
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(mockRecorder).not.toHaveBeenCalled();
    expect((q(h, 'cp-asg-check-1') as HTMLInputElement).disabled).toBe(true);
  });
  it('after starting: counts answers, opens the first unanswered question, and records into the assignment session at its index', () => {
    const onScored = jest.fn();
    const h = mount(view(base, { onScored }));
    expect(q(h, 'cp-asg-progress')!.textContent).toBe('1 of 2 answered');
    expect(q(h, 'rec-1')).not.toBeNull();
    const p = mockRecorder.mock.calls[mockRecorder.mock.calls.length - 1][0];
    expect(p).toMatchObject({ sessionId: 's1', segmentIndex: 1, prompt: 'Sponsor asks: "Is it worth the money?"' });
    act(() => p.onScored());
    expect(onScored).toHaveBeenCalled();
    expect(q(h, 'cp-asg-hint-1')).not.toBeNull();
    expect(q(h, 'cp-asg-good-1')).toBeNull();
  });
  it('shows "a good answer includes" for an answered question, with where to check it', () => {
    const h = mount(view(base));
    act(() => (q(h, 'cp-asg-q-0')!.querySelector('button') as HTMLButtonElement).click());
    expect(q(h, 'cp-asg-good-0')!.textContent).toContain('Each refund has its own key.');
    expect(q(h, 'cp-asg-good-0')!.textContent).toContain('Reference build checks');
  });
  it('ticking or unticking a self-check sends the whole new list', () => {
    const onChecks = jest.fn();
    const h = mount(view(base, { onChecks }));
    act(() => (q(h, 'cp-asg-check-1') as HTMLInputElement).click());
    expect(onChecks).toHaveBeenLastCalledWith([0, 1]);
    act(() => (q(h, 'cp-asg-check-0') as HTMLInputElement).click());
    expect(onChecks).toHaveBeenLastCalledWith([]);
  });
  it('says when the assignment is complete, and shows a problem as an alert', () => {
    const h = mount(view({ ...base, completedAt: '2026-12-30T12:00:00Z' }, { problem: 'Could not save your ticks.' }));
    expect(q(h, 'cp-asg-complete')).not.toBeNull();
    expect(h.querySelector('[role="alert"]')!.textContent).toBe('Could not save your ticks.');
  });
});

describe('room tab and rail', () => {
  const tabs = { progress: <p>progress body</p>, plan: <p>plan body</p>, session: <p>session body</p> };
  it('no Assignment tab without an assignment panel; asking for it falls back to Your progress', () => {
    const h = mount(<CareerPrepRoom anchor={null} onChangeAnchor={jest.fn()} onClose={jest.fn()} cora={null} tabs={tabs} tab="assignment" />);
    expect(h.querySelector('#cp-tab-assignment')).toBeNull();
    expect(q(h, 'cp-panel-progress')).not.toBeNull();
  });
  it('the Assignment tab appears with a panel and shows it', () => {
    const h = mount(<CareerPrepRoom anchor={null} onChangeAnchor={jest.fn()} onClose={jest.fn()} cora={null} tabs={{ ...tabs, assignment: <p>assignment body</p> }} />);
    act(() => (h.querySelector('#cp-tab-assignment') as HTMLButtonElement).click());
    expect(q(h, 'cp-panel-assignment')!.textContent).toBe('assignment body');
  });
  it('the rail lists Assignment only when there is one', () => {
    const props = { tab: 'progress' as const, onTab: jest.fn(), onSheet: jest.fn(), dashboard: null, anchor: null, onSkill: jest.fn() };
    expect(q(mount(<RoomRail {...props} />), 'cp-rail-tab-assignment')).toBeNull();
    act(() => root!.unmount()); host!.remove(); root = null;
    const h = mount(<RoomRail {...props} hasAssignment />);
    act(() => (q(h, 'cp-rail-tab-assignment') as HTMLButtonElement).click());
    expect(props.onTab).toHaveBeenCalledWith('assignment');
  });
});

describe('useAssignments', () => {
  let api: AssignmentsApi;
  function Probe(): null { api = useAssignments(); return null; }
  it('loads the list, and each action replaces that assignment with the server answer', async () => {
    mockApi.list.mockResolvedValue([{ ...base, sessionId: null }]);
    mount(<Probe />);
    await flush();
    expect(api.list![0].sessionId).toBeNull();
    mockApi.start.mockResolvedValue(base);
    await act(async () => { await api.start('fde-returns-assistant'); });
    expect(mockApi.start).toHaveBeenCalledWith('fde-returns-assistant');
    expect(api.list![0].sessionId).toBe('s1');
  });
  it('a failed load means no assignment (the room still works) plus a problem to show', async () => {
    mockApi.list.mockRejectedValue(new Error('500'));
    mount(<Probe />);
    await flush();
    expect(api.list).toEqual([]);
    expect(api.problem).toMatch(/Could not load/);
  });
  it('a failed action keeps the assignment as it was and says why', async () => {
    mockApi.list.mockResolvedValue([base]);
    mount(<Probe />);
    await flush();
    mockApi.checks.mockRejectedValue(new Error('500'));
    await act(async () => { await api.setChecks('fde-returns-assistant', [0, 1]); });
    expect(api.list![0]).toEqual(base);
    expect(api.problem).toMatch(/Could not save your ticks/);
    expect(api.busy).toBe(false);
  });
});
