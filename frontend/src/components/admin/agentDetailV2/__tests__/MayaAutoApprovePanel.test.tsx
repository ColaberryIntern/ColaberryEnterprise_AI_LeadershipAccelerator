/**
 * Explorer auto-approval panel. Rendered with `createRoot` and `act`, like the sibling suites:
 * the repo has no Testing Library.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import MayaAutoApprovePanel from '../MayaAutoApprovePanel';
import * as client from '../../../../services/mayaAutoApproveApi';

jest.mock('../../../../services/mayaAutoApproveApi', () => ({
  ...jest.requireActual('../../../../services/mayaAutoApproveApi'),
  getAutoApprove: jest.fn(),
  updateAutoApprove: jest.fn(),
  flagAutoSent: jest.fn(),
}));

const settings: client.AutoApproveSettings = {
  enabled: false, dailyCap: 3, copyToReviewer: true, copyTo: 'ali@colaberry.com', maxAgeHours: 48, minScore: 0,
  minGapMinutes: 5, perPersonDays: 3, windowStartHour: 8, windowEndHour: 19,
  activeDays: [0, 1, 2, 3, 4, 5, 6], checkEveryMinutes: 5, spreadEvenly: true,
  tripped: null, enabledAt: null, updatedBy: null, updatedAt: null,
};
const status = (over: Partial<client.AutoApproveStatus> = {}): client.AutoApproveStatus => ({
  settings,
  limits: {
    dailyCap: { min: 1, max: 25 }, maxAgeHours: { min: 1, max: 168 }, minScore: { min: 0, max: 100 },
    minGapMinutes: { min: 5, max: 240 }, perPersonDays: { min: 3, max: 30 },
    windowStartHour: { min: 8, max: 18 }, windowEndHour: { min: 9, max: 19 },
    checkEveryMinutes: { min: 5, max: 60 },
  },
  defaults: settings,
  standing: { decisions: 9, rejections: 2, decisionsShort: 11, rejectionsShort: 3, meetsFloor: false, floor: { decisions: 20, rejections: 5 } },
  locked_reason: 'Locked until the evidence floor is met: 9 of 20 decisions and 2 of 5 rejections.',
  auto_sent_today: 0,
  planned_send_times: ['8:00 AM', '11:40 AM', '3:20 PM'],
  recent: [],
  ...over,
});

const mocked = client as jest.Mocked<typeof client>;
let container: HTMLDivElement;
let root: Root | null = null;

const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };

async function mount(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<MayaAutoApprovePanel />);
  });
  await settle();
}

async function click(el: Element | null): Promise<void> {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await settle();
}

/** React tracks a range input's value itself; set it through the native setter so onChange fires. */
async function slide(id: string, value: number): Promise<void> {
  const el = container.querySelector<HTMLInputElement>(`#${id}`);
  expect(el).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, String(value));
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const saveButton = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Save dials') ?? null;

const theSwitch = () => container.querySelector<HTMLInputElement>('#maya-auto-approve-switch');

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container.remove();
});

it('while the floor is short, the switch is locked and the count that unlocks it is shown', async () => {
  mocked.getAutoApprove.mockResolvedValue(status());
  await mount();
  expect(theSwitch()?.disabled).toBe(true);
  expect(container.textContent).toContain('9 of 20 decisions');
  expect(container.querySelector('[aria-label="Decisions"]')?.getAttribute('aria-valuenow')).toBe('9');
});

it('once unlocked, turning it on asks first and then saves', async () => {
  mocked.getAutoApprove.mockResolvedValue(status({ locked_reason: null }));
  mocked.updateAutoApprove.mockResolvedValue({ ...settings, enabled: true });
  await mount();
  expect(theSwitch()?.disabled).toBe(false);
  await click(theSwitch());
  expect(window.confirm).toHaveBeenCalled();
  expect(mocked.updateAutoApprove).toHaveBeenCalledWith({ enabled: true });
});

it('declining the confirmation changes nothing', async () => {
  (window.confirm as jest.Mock).mockReturnValue(false);
  mocked.getAutoApprove.mockResolvedValue(status({ locked_reason: null }));
  await mount();
  await click(theSwitch());
  expect(mocked.updateAutoApprove).not.toHaveBeenCalled();
});

it('when it is on, switching off needs no confirmation', async () => {
  mocked.getAutoApprove.mockResolvedValue(status({ settings: { ...settings, enabled: true }, locked_reason: null }));
  mocked.updateAutoApprove.mockResolvedValue(settings);
  await mount();
  await click(theSwitch());
  expect(window.confirm).not.toHaveBeenCalled();
  expect(mocked.updateAutoApprove).toHaveBeenCalledWith({ enabled: false });
});

it('shows why a tripwire switched it off', async () => {
  mocked.getAutoApprove.mockResolvedValue(status({
    settings: { ...settings, tripped: { reason: 'flagged_by_reviewer', at: '2026-12-21T16:00:00Z', detail: 'approval x' } },
  }));
  await mount();
  expect(container.textContent).toContain('a reviewer flagged an automatic send');
});

it('Flag on a recent automatic send switches it off', async () => {
  mocked.getAutoApprove.mockResolvedValue(status({
    settings: { ...settings, enabled: true }, locked_reason: null,
    recent: [{ id: 'r1', subject: 'Your next step', recipient_ref: 'lead:1', status: 'sent', decided_at: null, delivered_at: null }],
  }));
  mocked.flagAutoSent.mockResolvedValue(settings);
  await mount();
  const flag = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Flag') ?? null;
  await click(flag);
  expect(mocked.flagAutoSent).toHaveBeenCalledWith('r1');
});

it('a read failure is shown, not hidden', async () => {
  mocked.getAutoApprove.mockRejectedValue({ response: { data: { error: 'boom' } } });
  await mount();
  expect(container.textContent).toContain('boom');
});

describe('the #maya-auto-approve anchor', () => {
  const scroll = jest.fn();
  beforeEach(() => {
    scroll.mockClear();
    Element.prototype.scrollIntoView = scroll;
  });
  afterEach(() => { window.history.replaceState(null, '', '/'); });

  it('carries the anchor id and scrolls to it once the dials have loaded', async () => {
    window.history.replaceState(null, '', '/admin/agents/1?tab=outbound#maya-auto-approve');
    mocked.getAutoApprove.mockResolvedValue(status());
    await mount();
    expect(container.querySelector('#maya-auto-approve')).not.toBeNull();
    expect(scroll).toHaveBeenCalled();
    expect(scroll.mock.instances[0]).toBe(container.querySelector('#maya-auto-approve'));
  });

  it('does not scroll when the link has no anchor', async () => {
    window.history.replaceState(null, '', '/admin/agents/1?tab=outbound');
    mocked.getAutoApprove.mockResolvedValue(status());
    await mount();
    expect(scroll).not.toHaveBeenCalled();
  });
});


describe('the pacing dials', () => {

  it('shows all four, each starting at the agreed rule and unable to go below it', async () => {
    mocked.getAutoApprove.mockResolvedValue(status());
    await mount();
    for (const [id, min] of [['maya-auto-gap', '5'], ['maya-auto-person', '3'], ['maya-auto-start', '8']]) {
      expect(container.querySelector<HTMLInputElement>(`#${id}`)?.min).toBe(min);
    }
    expect(container.querySelector<HTMLInputElement>('#maya-auto-end')?.max).toBe('19');
    expect(container.textContent).toContain('Window closes: 7 PM');
  });

  it('a moved dial is saved with Save dials', async () => {
    mocked.getAutoApprove.mockResolvedValue(status());
    mocked.updateAutoApprove.mockResolvedValue({ ...settings, minGapMinutes: 30 });
    await mount();
    await slide('maya-auto-gap', 30);
    expect(container.textContent).toContain('Gap between sends: 30 min');
    await click(saveButton());
    expect(mocked.updateAutoApprove).toHaveBeenCalledWith({ minGapMinutes: 30 });
  });

  it('opening the window later never leaves it closing before it opens', async () => {
    mocked.getAutoApprove.mockResolvedValue(status({ settings: { ...settings, windowEndHour: 12 } }));
    await mount();
    await slide('maya-auto-start', 14);
    expect(container.textContent).toContain('Window opens: 2 PM');
    expect(container.textContent).toContain('Window closes: 3 PM');
  });

  it('a backend without the pacing dials hides them instead of breaking the panel', async () => {
    const { minGapMinutes, perPersonDays, windowStartHour, windowEndHour, ...older } = status().limits;
    void minGapMinutes; void perPersonDays; void windowStartHour; void windowEndHour;
    mocked.getAutoApprove.mockResolvedValue(status({ limits: older }));
    await mount();
    expect(container.querySelector('#maya-auto-gap')).toBeNull();
    expect(container.querySelector('#maya-auto-cap')).not.toBeNull();
  });
});

describe('schedule dials (Ali, 2026-12-22: days, how often, spread)', () => {
  const dayButton = (name: string) => Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-labelledby="maya-auto-days-label"] button'))
    .find((b) => b.textContent === name) ?? null;

  it('shows when each of the day\'s sends may go', async () => {
    mocked.getAutoApprove.mockResolvedValue(status());
    await mount();
    expect(container.querySelector('[data-testid="maya-auto-plan"]')?.textContent).toContain('8:00 AM, 11:40 AM, 3:20 PM');
  });

  it('turning off weekends saves the remaining days', async () => {
    mocked.getAutoApprove.mockResolvedValue(status());
    mocked.updateAutoApprove.mockResolvedValue({ ...settings, activeDays: [1, 2, 3, 4, 5] });
    await mount();
    await click(dayButton('Sun'));
    await click(dayButton('Sat'));
    expect(dayButton('Sat')?.getAttribute('aria-pressed')).toBe('false');
    await click(saveButton());
    expect(mocked.updateAutoApprove).toHaveBeenCalledWith({ activeDays: [1, 2, 3, 4, 5] });
  });

  it('the check interval and spread are saved too', async () => {
    mocked.getAutoApprove.mockResolvedValue(status());
    mocked.updateAutoApprove.mockResolvedValue(settings);
    await mount();
    await slide('maya-auto-check', 30);
    expect(container.textContent).toContain('Looks for a message every 30 min');
    await click(container.querySelector('#maya-auto-spread'));
    await click(saveButton());
    expect(mocked.updateAutoApprove).toHaveBeenCalledWith({ checkEveryMinutes: 30, spreadEvenly: false });
  });

  // 2026-12-26: at hundreds a day the plan is a count, not a list of 600 times.
  it('a long plan shows its first sends, its last, and how many', async () => {
    const plan = Array.from({ length: 600 }, (_, i) => `t${i}`);
    mocked.getAutoApprove.mockResolvedValue(status({ planned_send_times: plan }));
    await mount();
    expect(container.querySelector('[data-testid="maya-auto-plan"]')?.textContent).toContain('t0, t1, t2, t3 ... t599 (600 sends)');
  });

  it('the daily digest can be chosen instead of a copy per send, and is saved', async () => {
    mocked.getAutoApprove.mockResolvedValue(status());
    mocked.updateAutoApprove.mockResolvedValue({ ...settings, copyMode: 'digest' });
    await mount();
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Copy mode"]');
    expect(select?.value).toBe('each');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(select, 'digest');
      select?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    await click(saveButton());
    expect(mocked.updateAutoApprove).toHaveBeenCalledWith({ copyMode: 'digest' });
  });

  it('a backend without the schedule dials hides them', async () => {
    const { checkEveryMinutes, ...older } = status().limits;
    void checkEveryMinutes;
    mocked.getAutoApprove.mockResolvedValue(status({ limits: older }));
    await mount();
    expect(container.querySelector('#maya-auto-check')).toBeNull();
    expect(container.querySelector('#maya-auto-gap')).not.toBeNull();
  });
});
