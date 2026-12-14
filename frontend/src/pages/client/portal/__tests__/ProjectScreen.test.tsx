/** EP1.3 the client's Project screen: their plan in order with status words and dates, empty and failed states. */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockProject = jest.fn();
jest.mock('../../../../services/clientPortalApi', () => ({ getClientProject: (...a: unknown[]) => mockProject(...a) }));

// eslint-disable-next-line import/first
import ProjectScreen from '../ProjectScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DEMO = { state: 'ready', message: 'Ready.', commandCenterUrl: 'https://cc.example', demoUrl: 'https://demo.example', linkExpiresAt: null };
let container: HTMLDivElement;
let root: Root | undefined;
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<ProjectScreen />); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
afterEach(() => { act(() => root?.unmount()); container?.remove(); mockProject.mockReset(); });

describe('EP1.3 ProjectScreen', () => {
  it('the plan in the order given, with status words, due days and what they will see', async () => {
    mockProject.mockResolvedValue({
      company: 'Northline Glass',
      milestones: [
        { id: 'a', title: 'Discovery and data review', dueOn: '2026-11-07', status: 'done', whatYouSee: 'Process map' },
        { id: 'b', title: 'Build', dueOn: '2026-12-05', status: 'in_progress', whatYouSee: 'Estimating assistant' },
        { id: 'c', title: 'Test with your team', dueOn: null, status: 'planned', whatYouSee: null },
      ],
      demo: DEMO,
    });
    await render();
    const items = Array.from(q('milestones')!.querySelectorAll('li'));
    expect(items.map((li) => li.getAttribute('data-status'))).toEqual(['done', 'in_progress', 'planned']);
    expect(items[0].textContent).toContain('Done');
    expect(items[1].textContent).toContain('In progress');
    expect(items[1].textContent).toContain('By Sat, Dec 5 · You will see: Estimating assistant');
    expect(items[2].textContent).toContain('Date to be set');
    expect(q('card-demo')!.querySelectorAll('a')).toHaveLength(1);
  });

  it('no milestones yet: a calm note, not an empty table', async () => {
    mockProject.mockResolvedValue({ milestones: [], demo: { ...DEMO, state: 'none', commandCenterUrl: null, demoUrl: null } });
    await render();
    expect(q('milestones')).toBeNull();
    expect(q('client-project')!.textContent).toContain('Your plan will appear here');
  });

  it('hands the company name to the header (so a direct link to Project still shows it)', async () => {
    mockProject.mockResolvedValue({ company: 'Northline Glass', milestones: [], demo: { ...DEMO, state: 'none', commandCenterUrl: null, demoUrl: null } });
    const onCompany = jest.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container); root.render(<ProjectScreen onCompany={onCompany} />); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    expect(onCompany).toHaveBeenCalledWith('Northline Glass');
  });

  it('a failed load says so', async () => {
    mockProject.mockRejectedValue(new Error('500'));
    await render();
    expect(q('project-error')).not.toBeNull();
  });
});
