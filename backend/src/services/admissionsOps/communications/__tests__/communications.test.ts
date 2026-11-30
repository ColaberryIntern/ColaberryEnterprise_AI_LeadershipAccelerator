// AO7.2 Communications: the bulk rule (more than one recipient is level 5), opt-out flagged per channel, a policy
// mismatch flagged against Knowledge, thread ordering across channels, and the inbox counts and filters.
const mockThread = jest.fn();
const mockPerson = jest.fn();
const mockOptOuts = jest.fn();
const mockTickets = jest.fn();
const mockApprovals = jest.fn();
const mockVersions = jest.fn();
jest.mock('../commsQueries', () => ({ ...jest.requireActual('../commsQueries'), readThread: (...a: unknown[]) => mockThread(...a), readPerson: (...a: unknown[]) => mockPerson(...a),
  readOptOuts: (...a: unknown[]) => mockOptOuts(...a), readInbox: jest.fn() }));
jest.mock('../../support/supportQueries', () => ({ AI_STAFF_EMAILS: ['reese@colaberry.com'], readOpenTickets: (...a: unknown[]) => mockTickets(...a) }));
jest.mock('../../../../models/AdmissionsOpsApproval', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockApprovals(...a) } }));
jest.mock('../../knowledge/knowledgeStore', () => ({ allVersions: (...a: unknown[]) => mockVersions(...a) }));

import fs from 'fs';
import path from 'path';
import { effectiveAction, recipientCount, decideIntent } from '../../intentPolicy';
import { ACTIONS } from '../../agentManifest';
import { checkDraft, consentOf, findCommitments, plainText } from '../beforeYouSend';
import { assembleInbox, buildThread, checkThreadDraft } from '../commsOverview';
import { parseThreadRef, type InboxRow, type MessageRow } from '../commsQueries';
import type { DocVersion } from '../../knowledge/knowledgeRules';

const NOW = new Date('2026-11-29T18:00:00Z');
const PERSON = { lead_id: 42, enrollment_id: '8b2f7a8e-1c2d-4e5f-9a0b-1c2d3e4f5a6b', name: 'Renee Okafor', email: 'renee@example.test', phone: '+15550100' };
const msg = (at: string, channel: string, direction: string, body: string, over: Partial<MessageRow> = {}): MessageRow => ({ lead_id: 42, enrollment_id: null, at, channel, direction, provider: 'mandrill', subject: null, body, status: 'sent', ...over });
const doc = (over: Partial<DocVersion>): DocVersion => ({ doc_key: 'refunds', kind: 'policy', title: 'Refunds and withdrawals', area: 'Payment', version: 2, effective_on: '2026-01-01', status: 'approved',
  body: 'A refund is decided by leadership within 10 days of a written request.', channel: null, created_by: 'a', ...over });
beforeEach(() => { jest.clearAllMocks(); mockPerson.mockResolvedValue(PERSON); mockOptOuts.mockResolvedValue([]); mockTickets.mockResolvedValue([]); mockApprovals.mockResolvedValue([]); mockVersions.mockResolvedValue([]); });

describe('AO7.2 the bulk rule: more than one recipient is level 5', () => {
  const draft = ACTIONS.get('communications.draftMessage')!;
  it('a 2-recipient draft is level 5 and goes to Approvals as level 5; one recipient stays level 3', () => {
    expect(recipientCount('a@x.test, B@x.test')).toBe(2);
    expect(recipientCount('a@x.test; a@x.test\n')).toBe(1);
    expect(recipientCount('')).toBe(0);
    // No separator slips a second person under the rule.
    expect(recipientCount('a@x.test b@x.test')).toBe(2);
    expect(recipientCount('Renee and Bob')).toBe(2);
    expect(recipientCount('Renee & Bob')).toBe(2);
    expect(recipientCount('+1 555 010 0000 +1 555 010 0001')).toBe(2);
    expect(recipientCount('Renee Okafor <renee@x.test>')).toBe(1);
    expect(recipientCount('+1 (555) 010-0000')).toBe(1);
    const two = effectiveAction(draft, { recipients: 'a@x.test, b@x.test' });
    expect(two?.level).toBe(5);
    expect(decideIntent({ type: 'invoke', actor: 'agent', mode: 'answer', action: two })).toEqual({ outcome: 'sent_to_approval', reason: 'level_5_needs_a_person', createApproval: true });
    expect(effectiveAction(draft, { recipients: 'a@x.test' })?.level).toBe(3);
    expect(draft.level).toBe(3); // the catalog entry itself is never changed
  });
  it('the rule applies to every draft or send, never to a read or a navigation', () => {
    expect(effectiveAction(ACTIONS.get('student360.draftMessage')!, { recipients: 'a@x.test,b@x.test' })?.level).toBe(5);
    expect(effectiveAction(ACTIONS.get('students.search')!, { recipients: 'a,b' })?.level).toBe(ACTIONS.get('students.search')!.level);
    expect(effectiveAction(null, { recipients: 'a,b' })).toBeNull();
  });
  it('the draft check says so before anything is sent', () => {
    expect(checkDraft({ body: 'Hi all', recipients: 'a@x.test, b@x.test, c@x.test', channel: 'email' }, consentOf([]), () => [])).toMatchObject({ recipients: 3, level: 5, bulk_note: '3 recipients: anything to more than one person is level 5 and waits for the owner.' });
    expect(checkDraft({ body: 'Hi', recipients: 'a@x.test', channel: 'email' }, consentOf([]), () => [])).toMatchObject({ recipients: 1, level: 3, bulk_note: null, clear: true });
  });
});

describe('AO7.2 opt-out recipients are flagged', () => {
  it('consent per channel: the newest opt-out wins; no opt-out on file says so', () => {
    const c = consentOf([{ channel: 'email', source: 'unsubscribe', at: '2026-10-01T00:00:00.000Z' }, { channel: 'EMAIL', source: 'consent revoked', at: '2026-11-01T00:00:00.000Z' }]);
    expect(c).toEqual([
      { channel: 'email', state: 'opted_out', source: 'consent revoked', since: '2026-11-01T00:00:00.000Z' },
      { channel: 'sms', state: 'no_opt_out_on_file', source: null, since: null },
      { channel: 'voice', state: 'no_opt_out_on_file', source: null, since: null },
    ]);
  });
  it('a draft on an opted-out channel is flagged and not clear; another channel is fine', () => {
    const c = consentOf([{ channel: 'sms', source: 'unsubscribe', at: '2026-11-02T00:00:00.000Z' }]);
    expect(checkDraft({ body: 'Hi', recipients: '+15550100', channel: 'sms' }, c, () => [])).toMatchObject({ opted_out: true, clear: false, consent_note: 'Opted out of sms (unsubscribe, 2026-11-02). Do not send on this channel.' });
    expect(checkDraft({ body: 'Hi', recipients: 'r@x.test', channel: 'email' }, c, () => [])).toMatchObject({ opted_out: false, consent_note: null, clear: true });
  });
  it('the thread panel carries the person\'s opt-outs', async () => {
    mockOptOuts.mockResolvedValue([{ channel: 'email', source: 'preference', at: new Date('2026-09-09T00:00:00Z') }]);
    mockThread.mockResolvedValue([]);
    const t = await buildThread('lead-42', NOW);
    expect(t?.before_you_send.consent[0]).toEqual({ channel: 'email', state: 'opted_out', source: 'preference', since: '2026-09-09T00:00:00.000Z' });
  });
});

describe('AO7.2 a policy mismatch is flagged against Knowledge', () => {
  it('a topic with a current approved policy is cited; one without is a mismatch; a neutral draft has no findings', async () => {
    mockVersions.mockResolvedValue([doc({})]);
    const c = await checkThreadDraft('lead-42', { body: 'We can issue a refund and you can keep attending.', recipients: 'renee@example.test', channel: 'email' }, NOW);
    expect(c?.policy).toEqual([
      { topic: 'refund', label: 'a refund', state: 'covered', policy: { doc_key: 'refunds', title: 'Refunds and withdrawals', version: 2, effective_on: '2026-01-01' } },
      { topic: 'attendance', label: 'attendance or keeping a seat', state: 'no_policy', note: 'No approved policy covers attendance or keeping a seat; a person must decide before this is sent.' },
    ]);
    expect(c?.clear).toBe(false);
    expect((await checkThreadDraft('lead-42', { body: 'Thanks, see you Monday.', recipients: 'r@x.test', channel: 'email' }, NOW))?.policy).toEqual([]);
  });
  it('a draft, retired or future policy never covers a topic', async () => {
    mockVersions.mockResolvedValue([doc({ status: 'draft' }), doc({ doc_key: 'b', status: 'approved', effective_on: '2027-01-01' })]);
    expect((await checkThreadDraft('lead-42', { body: 'About your refund', recipients: 'r@x.test', channel: null }, NOW))?.policy[0]).toMatchObject({ state: 'no_policy' });
  });
  it('an unknown person is null (404 at the route)', async () => {
    mockPerson.mockResolvedValue(null);
    expect(await checkThreadDraft('lead-9', { body: 'x', recipients: 'r', channel: null }, NOW)).toBeNull();
    expect(await checkThreadDraft('nope', { body: 'x', recipients: 'r', channel: null }, NOW)).toBeNull();
  });
});

describe('AO7.2 thread ordering across channels', () => {
  it('messages from every channel come back oldest first, whatever order the reads arrive in; HTML is reduced to text', async () => {
    mockThread.mockResolvedValue([
      msg('2026-11-18T10:00:00Z', 'dm', 'inbound', 'Why am I still getting TFC notices?', { provider: 'student' }),
      msg('2026-09-22T15:00:00Z', 'sms', 'outbound', 'Payment reminder.', { provider: 'ghl' }),
      msg('2026-11-12T09:00:00Z', 'email', 'outbound', '<p>Hi&nbsp;Renee,</p><style>p{x}</style><p>We will confirm by Wednesday.</p>'),
    ]);
    const t = await buildThread('lead-42', NOW);
    expect(t?.messages.map((m) => [m.channel, m.direction])).toEqual([['sms', 'outbound'], ['email', 'outbound'], ['dm', 'inbound']]);
    expect(t?.messages[1].text).toBe('Hi Renee, We will confirm by Wednesday.');
    expect(t?.before_you_send.commitments).toEqual([{ at: '2026-11-12T09:00:00.000Z', channel: 'email', direction: 'outbound', sentence: 'Hi Renee, We will confirm by Wednesday.' }]);
    expect(t?.profile).toBe(`/admin/admissions-ops/students/${PERSON.enrollment_id}`);
  });
  it('other open conversations: this person\'s ticket and their waiting drafts only', async () => {
    mockThread.mockResolvedValue([]);
    mockTickets.mockResolvedValue([{ ticket_number: 7, title: 'DM', created_at: '2026-11-20T00:00:00Z', enrollment_id: PERSON.enrollment_id }, { ticket_number: 8, title: 'other', created_at: '2026-11-20T00:00:00Z', enrollment_id: 'someone-else' }]);
    mockApprovals.mockResolvedValue([{ summary: 'Reply to Renee', created_at: new Date('2026-11-21T00:00:00Z'), params: { threadRef: 'lead-42' } }, { summary: 'Other', created_at: new Date('2026-11-21T00:00:00Z'), params: { threadRef: 'lead-1' } }]);
    const t = await buildThread('lead-42', NOW);
    expect(t?.before_you_send.open.map((o) => o.label)).toEqual(['Ticket #7: DM', 'Waiting in Approvals: Reply to Renee']);
  });
  it('the read itself orders by time and reads only live sends; refs parse strictly', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'commsQueries.ts'), 'utf8');
    expect(src).toContain('ORDER BY msg.at ASC');
    expect(src).toContain("cl.delivery_mode = 'live'");
    expect(src).not.toMatch(/`lead:\$\{/);
    expect(parseThreadRef('lead-42')).toEqual({ kind: 'lead', id: 42 });
    expect(parseThreadRef(`enr-${PERSON.enrollment_id.toUpperCase()}`)).toEqual({ kind: 'enrollment', id: PERSON.enrollment_id });
    for (const bad of ['lead-', 'lead-1; DROP', 'enr-123', 'lead:42']) expect(parseThreadRef(bad)).toBeNull();
  });
});

describe('AO7.2 the inbox', () => {
  const row = (ref: string, last: string, dir: string, channels: string[]): InboxRow => ({ ref, lead_id: 1, enrollment_id: null, name: ref, last_at: last, messages: 2, channels, last_direction: dir });
  const rows = [row('lead-1', '2026-11-28T00:00:00Z', 'inbound', ['dm', 'email']), row('lead-2', '2026-11-20T00:00:00Z', 'outbound', ['sms'])];
  it('counts unanswered (the last message is theirs), filters by channel, and lists what is not read', () => {
    const all = assembleInbox(rows, 'all', NOW);
    expect(all.counts).toEqual({ all: 2, unanswered: 1 });
    expect(all.threads[0]).toEqual({ ref: 'lead-1', name: 'lead-1', last_at: '2026-11-28T00:00:00.000Z', messages: 2, channels: ['Mentor or curriculum chat', 'Email'], unanswered: true, days_since: 1 });
    expect(assembleInbox(rows, 'unanswered', NOW).threads.map((t) => t.ref)).toEqual(['lead-1']);
    expect(assembleInbox(rows, 'sms', NOW).threads.map((t) => t.ref)).toEqual(['lead-2']);
    expect(all.not_read.map((n) => n.channel)).toEqual(['GHL conversations', 'Gmail', 'Zendesk', 'WhatsApp']);
    expect(assembleInbox([], 'all', NOW)).toMatchObject({ counts: { all: 0, unanswered: 0 }, threads: [] });
  });
  it('plain text: entities decoded, tags and styles out, long bodies capped', () => {
    expect(plainText('<div>A &amp; B<br/>C</div>')).toBe('A & B C');
    expect(plainText('x'.repeat(700))).toHaveLength(600);
    expect(plainText(null)).toBe('');
    expect(findCommitments([{ at: 'a', channel: 'email', direction: 'outbound', source: 's', subject: null, text: 'Thanks. See the attached file.', status: 'sent' }])).toEqual([]);
  });
});
