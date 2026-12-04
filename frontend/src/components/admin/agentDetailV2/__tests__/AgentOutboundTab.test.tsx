/**
 * RELOCATED 2026-11-15 from pages/admin/__tests__/AdminOutboundApprovalsPage.test.tsx, when the
 * standalone page became a part of the agent workspace. The assertions are the page's own,
 * carried over rather than rewritten, because the behaviour moved verbatim and these are the
 * properties that would otherwise be lost in the move.
 */
/**
 * T15 - the review queue, and the one property that carries all the risk.
 *
 * THERE IS NO WAY TO APPROVE A MESSAGE WITHOUT OPENING IT.
 *
 * Not a checkbox column, not an "approve all", not an approve button on a list row. The
 * assertions below count controls rather than look for a named element, because the way this
 * property gets lost is somebody adding a convenience, not somebody removing a guard.
 *
 * The reason is measured, not theoretical: `approvalRequestTimeoutJob.ts` approved every expired
 * pending row on a fifteen-minute cron and `reeseOutreachHolds.ts` records the cost - 851
 * replayed DMs to 52 students, one of them 37 times. A bulk button is the same decision made by a
 * person in one click.
 *
 * TEST STYLE: this repo has no `@testing-library/react`; frontend suites drive React through
 * `createRoot` and `act`. Matching the sibling suites rather than adding a dependency.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';

const mockList = jest.fn();
const mockGet = jest.fn();
const mockApprove = jest.fn();
const mockReject = jest.fn();
const mockHistory = jest.fn();
const mockAutomation = jest.fn();
const mockUpcoming = jest.fn();
jest.mock('../../../../services/mayaConsoleApi', () => ({
  listOutboundQueue: (...a: unknown[]) => mockList(...a),
  getOutboundMessage: (...a: unknown[]) => mockGet(...a),
  approveOutboundMessage: (...a: unknown[]) => mockApprove(...a),
  rejectOutboundMessage: (...a: unknown[]) => mockReject(...a),
  // The history and the controls panels are part of this tab now. Mocked here rather than left
  // undefined, because an undefined export would throw inside an effect and every assertion in
  // this file would then be about a crashed render.
  listOutboundHistory: (...a: unknown[]) => mockHistory(...a),
  getOutboundAutomation: (...a: unknown[]) => mockAutomation(...a),
  listOutboundUpcoming: (...a: unknown[]) => mockUpcoming(...a),
  // Mirrors the real one, so the "the server's own sentence" assertion is not vacuous.
  mayaErrorMessage: (e: unknown, fallback: string) => (
    (e as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback
  ),
}));

// eslint-disable-next-line import/first
import AgentOutboundTab from '../AgentOutboundTab';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | undefined;

async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter><AgentOutboundTab /></MemoryRouter>);
  });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}

async function click(el: Element | null): Promise<void> {
  await act(async () => { (el as HTMLElement).click(); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}

const SUMMARY = {
  id: 'msg-1',
  recipient_ref: 'lead:abc',
  recipient_masked: 's***@example.com',
  recipient_display: 'A Student',
  channel: 'email',
  subject: 'Your program guide',
  body_preview: 'Hello from Maya, an AI assistant.',
  composed_by: 'send_document',
  capability: 'sendDocument',
  correlation_id: 'corr-1',
  status: 'pending_approval',
  created_at: '2026-11-15T12:00:00Z',
  expires_at: '2026-11-22T12:00:00Z',
};
const DETAIL = {
  ...SUMMARY,
  body: '<p>Hello from Maya, an AI assistant.</p>',
  body_hash: 'abcdef0123456789abcdef',
  decided_by: null, decided_at: null, decision_note: null, delivered_at: null, failure_reason: null,
};

/** One decided message, so the history panel renders a real row rather than an empty state. */
const HISTORY_ROW = {
  id: 'msg-old',
  recipient_ref: 'lead:xyz',
  recipient_masked: 'o***@example.com',
  recipient_display: 'An Alum',
  channel: 'email',
  subject: 'Your last lesson',
  composed_by: 'explorer_growth:d1',
  capability: 'sendEmail',
  correlation_id: 'corr-old',
  status: 'sent',
  decided_by: 'ali@colaberry.com',
  decided_at: '2026-12-04T17:40:00Z',
  decided_by_kind: 'human',
  decision_note: null,
  delivered_at: '2026-12-04T17:40:43Z',
  failure_reason: null,
  created_at: '2026-12-04T09:00:00Z',
  gap_minutes_since_previous_send: 0.7,
};

const buttons = () => [...container.querySelectorAll('button')];
const labels = () => buttons().map((b) => (b.textContent || '').trim().toLowerCase());
/**
 * Scoped to the QUEUE table on purpose.
 *
 * There are two tables on this screen now. A `tbody button` count across both would pass while an
 * approve button sat on a queue row, as long as the totals happened to line up, and that is the
 * exact property these tests exist to defend.
 */
const queueRowButtons = () => [
  ...container.querySelectorAll('[data-testid="outbound-queue-table"] tbody button'),
];
/**
 * The first control on a QUEUE row, for the tests that open a message and decide it.
 *
 * These used to reach for `firstQueueButton()`, the first row control
 * anywhere on the screen. That worked only because the queue table happens to render first, and
 * it would have silently started clicking a different panel's button the day the order changed.
 * Scoped now, so a reordering breaks loudly or not at all.
 */
const firstQueueButton = (): Element | null => queueRowButtons()[0] ?? null;

beforeEach(() => {
  mockList.mockReset().mockResolvedValue({ pending: [SUMMARY, { ...SUMMARY, id: 'msg-2' }], count: 2 });
  mockGet.mockReset().mockResolvedValue(DETAIL);
  mockApprove.mockReset().mockResolvedValue({ ok: true, id: 'msg-1', status: 'sent' });
  mockReject.mockReset().mockResolvedValue({ ok: true, id: 'msg-1', status: 'rejected' });
  mockHistory.mockReset().mockResolvedValue({
    history: [HISTORY_ROW],
    count: 1,
    totals: { sent: 4, rejected: 1, failed: 0, expired: 0, pending: 2, decided_by_human: 5, decided_by_automation: 0 },
  });
  mockUpcoming.mockReset().mockResolvedValue({
    ready_to_queue: [{
      id: 'se-1',
      stage: 'ready_to_queue',
      subject: 'Build an MCP server this week',
      recipient_masked: 'l***@example.com',
      drafted_at: '2026-10-31T16:08:00.000Z',
      age_days: 34,
      decision_date: '2026-09-02',
      decision_id: 'd-old',
      refusal_reasons: [],
      brain_snapshot_present: false,
    }],
    copy_refused: [{
      id: 'se-2',
      stage: 'copy_refused',
      subject: 'Next step: build an MCP server',
      recipient_masked: 'j***@example.com',
      drafted_at: '2026-12-04T15:54:00.000Z',
      age_days: 0,
      decision_date: '2026-12-04',
      decision_id: 'd-new',
      refusal_reasons: ['Explorer subject uses a colon-separated label.'],
      brain_snapshot_present: true,
    }],
    not_drafted: { count: 1349, window_days: 7, by_date: [{ decision_date: '2026-12-04', decided: 1356, drafted: 7 }] },
    promotion: { automatic: false, explanation: 'Nothing below moves into your approval queue on its own.' },
    totals: { ready_to_queue: 1, copy_refused: 1, oldest_age_days: 34 },
  });
  mockAutomation.mockReset().mockResolvedValue({
    rules: { min_gap_minutes: 5, per_person_cooldown_days: 3 },
    controls: [
      {
        key: 'auto_approve_confidence',
        label: 'Send without approval above a confidence score',
        what_it_does: 'Would let a message above a chosen confidence percentage go out without a click.',
        state: 'not_built', value: 'off, no threshold', settable: false,
        blocked_until: 'Nothing reads a threshold yet.',
      },
    ],
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = undefined;
  container?.remove();
});

describe('the list cannot decide anything', () => {
  it('CONTROL - the queue really did render two rows, so the counts below mean something', async () => {
    await render();
    expect(container.querySelectorAll('[data-testid="outbound-queue-table"] tbody tr')).toHaveLength(2);
  });

  it('offers exactly one control per row, and it is Open', async () => {
    await render();
    // Two rows, two buttons in the queue body, both Open. A third per row would be an approve.
    const rowButtons = queueRowButtons();
    expect(rowButtons).toHaveLength(2);
    for (const b of rowButtons) expect((b.textContent || '').trim()).toBe('Open');
  });

  it('and neither can the history table, which is the other list on this screen', async () => {
    await render();
    const historyRowButtons = [
      ...container.querySelectorAll('[data-testid="outbound-history-table"] tbody button'),
    ];
    // CONTROL: the history really did render, so this is not a count of nothing.
    expect(historyRowButtons).toHaveLength(1);
    for (const b of historyRowButtons) expect((b.textContent || '').trim()).toBe('Open');
  });

  /**
   * The upcoming lists are the surface most likely to grow a "queue this" button, because a list
   * of ready drafts beside a nearly empty approval queue is an obvious invitation. Promotion
   * belongs to the render path, which has a gate on it; a control here would route around it.
   */
  it('and the upcoming lists carry no row control at all', async () => {
    await render();
    const upcoming = container.querySelector('[data-testid="outbound-upcoming-table"]');
    const refused = container.querySelector('[data-testid="outbound-refused-table"]');
    // CONTROL: both tables really did render, so the counts below are not counts of nothing.
    expect(upcoming).toBeTruthy();
    expect(refused).toBeTruthy();
    expect(upcoming!.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(refused!.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(upcoming!.querySelectorAll('tbody button')).toHaveLength(0);
    expect(refused!.querySelectorAll('tbody button')).toHaveLength(0);
  });

  it('says plainly that nothing in the upcoming lists moves on its own', async () => {
    await render();
    const text = container.textContent || '';
    // The sentence is the panel, not a footnote: without it, 54 rows under the word "upcoming"
    // would assert a pipeline that does not run.
    expect(text).toContain('Nothing here moves on its own');
    expect(text).toContain('34 days old');
    // The gate's own reason, so a held message is distinguishable from one awaiting approval.
    expect(text).toContain('colon-separated label');
  });

  it('renders no approve or reject control before a message is opened', async () => {
    await render();
    expect(labels().some((l) => l.includes('approve'))).toBe(false);
    expect(labels().some((l) => l.includes('reject'))).toBe(false);
  });

  it('renders no bulk control of any shape', async () => {
    await render();
    for (const l of labels()) {
      expect(l).not.toMatch(/all|bulk|selected|batch/);
    }
    // A checkbox column is the other way a bulk decision arrives.
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  });
});

describe('a decision is made on one opened message', () => {
  /**
   * AMENDED 2026-12-04. This used to assert that the body is only ever shown as source. It now
   * asserts the property that assertion was really protecting: the composed HTML must never
   * become live markup in the admin document, and the exact bytes must stay reachable.
   *
   * The default view changed to the render because a reviewer who cannot see the message cannot
   * judge it (Ali, 2026-12-04: "I need a format that shows me what it will actually look like").
   * The render is sandboxed; `OutboundBodyView.test.tsx` pins that sandbox.
   */
  it('renders the message without letting it become live markup here', async () => {
    await render();
    await click(firstQueueButton());
    expect(mockGet).toHaveBeenCalledWith('msg-1');

    const frame = container.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame!.getAttribute('sandbox')).toBe('');
    expect(frame!.getAttribute('srcdoc')).toContain('<p>Hello from Maya, an AI assistant.</p>');
    // Injected rather than framed, this paragraph would be a real node in this document.
    expect(container.querySelector('p')?.textContent).not.toBe('Hello from Maya, an AI assistant.');
  });

  it('still offers the exact bytes, as text', async () => {
    await render();
    await click(firstQueueButton());
    const toBytes = buttons().find((b) => /exact bytes/i.test(b.textContent || ''));
    expect(toBytes).toBeDefined();
    await click(toBytes!);

    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    // The HTML is TEXT. If it had been injected, the <p> would be an element and this would be
    // "Hello from Maya, an AI assistant." with no tags.
    expect(pre!.textContent).toContain('<p>Hello from Maya, an AI assistant.</p>');
    expect(pre!.querySelector('p')).toBeNull();
  });

  it('now offers exactly one approve, for that one id', async () => {
    await render();
    await click(firstQueueButton());
    const approve = buttons().filter((b) => (b.textContent || '').toLowerCase().includes('approve'));
    expect(approve).toHaveLength(1);
    await click(approve[0]);
    expect(mockApprove).toHaveBeenCalledTimes(1);
    expect(mockApprove).toHaveBeenCalledWith('msg-1', undefined);
  });

  it('never names an approver, because the server reads it off the session', async () => {
    await render();
    await click(firstQueueButton());
    await click(buttons().find((b) => (b.textContent || '').toLowerCase().includes('approve'))!);
    const [, second] = mockApprove.mock.calls[0];
    expect(second).toBeUndefined();
    expect(JSON.stringify(mockApprove.mock.calls)).not.toMatch(/ali@|system:|unknown/);
  });

  it('will not reject without a note', async () => {
    await render();
    await click(firstQueueButton());
    const reject = buttons().find((b) => (b.textContent || '').trim() === 'Reject') as HTMLButtonElement;
    expect(reject.disabled).toBe(true);
    await click(reject);
    expect(mockReject).not.toHaveBeenCalled();
  });

  it('shows the server\'s own refusal sentence rather than a generic failure', async () => {
    mockApprove.mockRejectedValue({
      response: { data: { error: 'This message changed after it was composed. It was not sent. Compose it again.' } },
    });
    await render();
    await click(firstQueueButton());
    await click(buttons().find((b) => (b.textContent || '').toLowerCase().includes('approve'))!);
    expect(container.textContent).toContain('It was not sent. Compose it again.');
  });

  it('closes the message and refreshes the queue after a decision', async () => {
    await render();
    expect(mockList).toHaveBeenCalledTimes(1);
    await click(firstQueueButton());
    await click(buttons().find((b) => (b.textContent || '').toLowerCase().includes('approve'))!);
    expect(mockList).toHaveBeenCalledTimes(2);
    // And the panel is gone, so a second click cannot re-decide what was just decided.
    expect(container.querySelector('pre')).toBeNull();
    expect(labels().some((l) => l.includes('approve'))).toBe(false);
  });

  it('never shows an unmasked address, because the API does not carry one', async () => {
    await render();
    await click(firstQueueButton());
    expect(container.textContent).toContain('s***@example.com');
    expect(container.textContent).not.toContain('student@example.com');
  });
});

describe('the empty queue says so', () => {
  it('renders an empty state and no decision controls', async () => {
    mockList.mockResolvedValue({ pending: [], count: 0 });
    await render();
    expect(container.textContent).toContain('Nothing is waiting');
    expect(labels().some((l) => l.includes('approve'))).toBe(false);
  });
});
