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
  tripped: null, enabledAt: null, updatedBy: null, updatedAt: null,
};
const status = (over: Partial<client.AutoApproveStatus> = {}): client.AutoApproveStatus => ({
  settings,
  limits: { dailyCap: { min: 1, max: 25 }, maxAgeHours: { min: 1, max: 168 }, minScore: { min: 0, max: 100 } },
  defaults: settings,
  standing: { decisions: 9, rejections: 2, decisionsShort: 11, rejectionsShort: 3, meetsFloor: false, floor: { decisions: 20, rejections: 5 } },
  locked_reason: 'Locked until the evidence floor is met: 9 of 20 decisions and 2 of 5 rejections.',
  auto_sent_today: 0,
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
