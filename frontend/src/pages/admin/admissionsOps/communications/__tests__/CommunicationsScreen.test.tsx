import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import CommunicationsScreen from '../CommunicationsScreen';
import { checkDraft, getInbox, getThread, type InboxPayload, type ThreadPayload } from '../../../../../services/admissionsOpsCommunicationsApi';
import { postIntent } from '../../../../../services/admissionsOpsApi';

jest.mock('../../../../../services/admissionsOpsCommunicationsApi', () => ({ getInbox: jest.fn(), getThread: jest.fn(), checkDraft: jest.fn() }));
jest.mock('../../../../../services/admissionsOpsApi', () => ({ postIntent: jest.fn(), newRequestId: () => 'req-test-0001' }));
const inbox = getInbox as unknown as jest.Mock;
const thread = getThread as unknown as jest.Mock;
const check = checkDraft as unknown as jest.Mock;
const intent = postIntent as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-11-29T18:00:00.000Z';
const INBOX: InboxPayload = {
  generated_at: AT, window_days: 90, filter: 'all', counts: { all: 2, unanswered: 1 },
  threads: [{ ref: 'lead-42', name: 'Renee Okafor', last_at: AT, messages: 3, channels: ['Email', 'Text (GHL)'], unanswered: true, days_since: 2 }, { ref: 'lead-7', name: 'Sofia', last_at: AT, messages: 1, channels: ['Text (GHL)'], unanswered: false, days_since: 0 }],
  not_read: [{ channel: 'Gmail', needs: 'A connected company mailbox' }, { channel: 'Zendesk', needs: 'A Zendesk API token with read scope' }],
  rule: 'Anything sent to more than one person is level 5 and waits for the owner. WhatsApp is announcements and invitations only.',
};
const THREAD: ThreadPayload = {
  ref: 'lead-42', name: 'Renee Okafor', profile: '/admin/admissions-ops/students/e1', window_days: 90,
  messages: [
    { at: '2026-09-22T15:00:00.000Z', channel: 'sms', direction: 'outbound', source: 'ghl', subject: null, text: 'Payment reminder.', status: 'sent' },
    { at: '2026-11-12T15:00:00.000Z', channel: 'dm', direction: 'inbound', source: 'student', subject: null, text: 'Can I keep attending?', status: 'sent' },
  ],
  before_you_send: {
    commitments: [{ at: '2026-09-22T15:00:00.000Z', channel: 'sms', direction: 'outbound', sentence: 'We will hold your seat until Friday.' }], commitments_note: 'Sentences that read as a promise, found by pattern.',
    open: [{ kind: 'ticket', label: 'Ticket #7: DM conversation', since: AT, link: '/admin/admissions-ops/support' }],
    consent: [{ channel: 'email', state: 'no_opt_out_on_file', source: null, since: null }, { channel: 'sms', state: 'opted_out', source: 'unsubscribe', since: '2026-11-02T00:00:00.000Z' }, { channel: 'voice', state: 'no_opt_out_on_file', source: null, since: null }],
  },
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { jest.clearAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); inbox.mockResolvedValue(INBOX); thread.mockResolvedValue(THREAD); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { root.render(<MemoryRouter><CommunicationsScreen /></MemoryRouter>); }); await flush(); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const type = (sel: string, value: string) => {
  const el = host.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => { Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
};

describe('AO7.2 Communications screen', () => {
  it('the inbox names what is not read and the bulk rule; a filter asks the server again', async () => {
    await mount();
    expect(q('comms-not-read')?.textContent).toContain('Gmail (A connected company mailbox)');
    expect(q('comms-rule')?.textContent).toBe(INBOX.rule);
    expect(q('comms-inbox')?.textContent).toContain('unanswered 2 days');
    await click([...host.querySelectorAll('[role="group"] button')].find((b) => b.textContent === 'Unanswered') ?? null);
    expect(inbox).toHaveBeenLastCalledWith('unanswered');
  });
  it('a thread shows its messages in the order given, and the panel shows promises, open conversations and the opt-out', async () => {
    await mount();
    await click(q('thread-lead-42'));
    expect(thread).toHaveBeenCalledWith('lead-42');
    const items = [...host.querySelectorAll('[data-testid="comms-messages"] li')].map((li) => li.getAttribute('data-direction'));
    expect(items).toEqual(['outbound', 'inbound']);
    expect(q('comms-commitments')?.textContent).toContain('We will hold your seat until Friday.');
    expect(q('comms-open')?.textContent).toContain('Ticket #7');
    expect(host.querySelector('[data-testid="comms-consent"] [data-state="opted_out"]')?.textContent).toBe('Text: opted out (unsubscribe, 2026-11-02)');
  });
  it('a draft to two people says level 5; an opt-out and a policy mismatch are flagged; it only ever goes to Approvals', async () => {
    check.mockResolvedValue({ recipients: 2, level: 5, bulk_note: '2 recipients: anything to more than one person is level 5 and waits for the owner.', channel: 'sms', opted_out: true,
      consent_note: 'Opted out of sms (unsubscribe, 2026-11-02). Do not send on this channel.', policy: [{ topic: 'refund', label: 'a refund', state: 'no_policy', note: 'No approved policy covers a refund; a person must decide before this is sent.' }], clear: false });
    intent.mockResolvedValue({ request_id: 'req-test-0001', outcome: 'sent_to_approval', reason: 'level_5_needs_a_person', approval_id: 'a1', replayed: false });
    await mount();
    await click(q('thread-lead-42'));
    type('#comms-to', 'a@x.test, b@x.test');
    type('#comms-body', 'We can refund you.');
    await click([...host.querySelectorAll('[data-testid="comms-draft"] button')].find((b) => b.textContent === 'Check before sending') ?? null);
    expect(check).toHaveBeenCalledWith('lead-42', { body: 'We can refund you.', recipients: 'a@x.test, b@x.test', channel: 'email' });
    expect(q('comms-bulk')?.textContent).toContain('level 5');
    expect(q('comms-optout')).not.toBeNull();
    expect(q('comms-policy-refund')?.textContent).toContain('No approved policy covers a refund');
    expect(q('comms-queue')?.textContent).toBe('Send to Approvals (level 5)');
    await click(q('comms-queue'));
    expect(intent).toHaveBeenCalledWith(expect.objectContaining({ type: 'invoke', action: 'communications.draftMessage', params: expect.objectContaining({ threadRef: 'lead-42', recipients: 'a@x.test, b@x.test' }) }));
    expect(q('comms-draft-queued')?.textContent).toContain('Nothing was sent.');
  });
  it('empty, thread failure and inbox failure each say so', async () => {
    inbox.mockResolvedValue({ ...INBOX, threads: [], counts: { all: 0, unanswered: 0 } });
    await mount();
    expect(q('comms-empty')).not.toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    inbox.mockResolvedValue(INBOX); thread.mockRejectedValue(new Error('x'));
    await mount();
    await click(q('thread-lead-7'));
    expect(q('comms-thread-error')).not.toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    inbox.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('comms-error')).not.toBeNull();
  });
});
