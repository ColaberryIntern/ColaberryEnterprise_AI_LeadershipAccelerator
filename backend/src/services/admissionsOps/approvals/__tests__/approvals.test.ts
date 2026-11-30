// AO5.3 Approvals: a draft becomes an item with its text (never sent), the item view, and the decision rules
// (human approve and hold, agent refused, level 5 only for leadership, the first decision stands).
const logRows: Array<Record<string, unknown>> = [];
const approvals = new Map<string, Record<string, unknown>>();
jest.mock('../../../../config/database', () => ({ sequelize: { transaction: (fn: (t: unknown) => unknown) => fn({}) } }));
jest.mock('../../../../models/AdmissionsOpsAgentLog', () => ({
  __esModule: true,
  default: {
    findOne: jest.fn(async ({ where }: { where: { request_id: string } }) => logRows.find((r) => r.request_id === where.request_id) ?? null),
    bulkCreate: jest.fn(async (rows: Array<Record<string, unknown>>) => { for (const r of rows) if (!logRows.some((x) => x.request_id === r.request_id)) logRows.push(r); }),
  },
}));
jest.mock('../../../../models/AdmissionsOpsApproval', () => ({
  __esModule: true,
  default: {
    findOrCreate: jest.fn(async ({ where, defaults }: { where: { request_id: string }; defaults: Record<string, unknown> }) => {
      const hit = [...approvals.values()].find((a) => a.request_id === where.request_id);
      if (hit) return [hit, false];
      const row = { id: `ap-${approvals.size + 1}`, status: 'open', decided_by: null, decided_at: null, created_at: new Date('2026-12-02T15:00:00Z'), ...defaults };
      approvals.set(row.id as string, row);
      return [row, true];
    }),
    findByPk: jest.fn(async (id: string) => approvals.get(id) ?? null),
    update: jest.fn(async (vals: Record<string, unknown>, { where }: { where: { id: string; status: string } }) => {
      const a = approvals.get(where.id);
      if (!a || a.status !== where.status) return [0];
      Object.assign(a, vals);
      return [1];
    }),
    findAll: jest.fn(async ({ where }: { where: { status: string } }) => [...approvals.values()].filter((a) => a.status === where.status).map((a) => ({ get: () => a }))),
  },
}));
jest.mock('../../agentReadActions', () => ({ isReadAction: () => false, runReadAction: jest.fn() }));

import { decideApproval, handleIntent, type Caller } from '../../intentService';
import { listApprovals, recordsOf, toView } from '../approvalQueue';

const PERSON: Caller = { onBehalfOf: 'taiwo@example.test', mgmtRole: 'lead_intake', actor: 'person', agentId: null, agentVersion: null };
const OWNER: Caller = { ...PERSON, onBehalfOf: 'owner@example.test', mgmtRole: 'owner' };
const AGENT: Caller = { ...PERSON, actor: 'agent', agentId: 'aura', agentVersion: '0.1' };
const DRAFT = { ref: 'e-1', channel: 'email', body: 'Hi Renee, thanks for your patience.', reason: 'Unanswered email from Nov 12' };
let n = 0;
const draft = (caller: Caller = AGENT) => handleIntent({ request_id: `draft-${String(++n).padStart(6, '0')}`, type: 'invoke', screen: 'student360', action: 'student360.draftMessage', params: DRAFT }, caller);
beforeEach(() => { logRows.length = 0; approvals.clear(); });

describe('AO5.3 a draft becomes an Approvals item; nothing is sent', () => {
  it('the agent drafts a message: one open item with the draft, the audit row redacts the text', async () => {
    const r = await draft();
    expect(r).toMatchObject({ outcome: 'sent_to_approval', reason: 'level_3_prepared_for_a_person', result: null });
    const item = approvals.get(r.approval_id as string)!;
    expect(item).toMatchObject({ action: 'student360.draftMessage', level: 3, status: 'open', prepared_by_kind: 'agent', prepared_by: 'aura', params: DRAFT });
    expect(logRows[0].params).toMatchObject({ body: '[redacted]', ref: 'e-1' });
  });
  it('an internal note (level 4, not authorized yet) is prepared the same way', async () => {
    const r = await handleIntent({ request_id: 'note-0000001', type: 'invoke', screen: 'student360', action: 'student360.addNote', params: { ref: 'e-1', body: 'Called, left voicemail' } }, PERSON);
    expect(r).toMatchObject({ outcome: 'sent_to_approval', reason: 'level_4_not_authorized_yet' });
  });
});

describe('AO5.3 the item view', () => {
  const row = (over: Record<string, unknown> = {}) => ({ id: 'ap-1', created_at: '2026-12-02T15:00:00Z', level: 3, action: 'student360.draftMessage', screen: 'student360',
    summary: 'Draft a message', params: DRAFT, prepared_by_kind: 'agent', prepared_by: 'aura', on_behalf_of: 'taiwo@example.test', status: 'open', decided_by: null, decided_at: null, ...over });
  it('what is the item title when given, else the kind and its record (never the kind twice)', async () => {
    expect(toView(row({ summary: 'Reply to Renee Okafor' })).what).toBe('Reply to Renee Okafor');
    expect(toView(row()).what).toBe('Draft a message about e-1');
    const r = await handleIntent({ request_id: 'titled-000001', type: 'invoke', screen: 'student360', action: 'student360.draftMessage', params: { ...DRAFT, title: 'Reply to Renee Okafor' } }, AGENT);
    expect(approvals.get(r.approval_id as string)!.summary).toBe('Reply to Renee Okafor');
  });
  it('shows kind, channel, what, why, the draft and the record behind it; nothing to copy until approved', () => {
    expect(toView(row())).toMatchObject({ kind: 'Draft a message', channel: 'email', why: 'Unanswered email from Nov 12', draft: DRAFT.body,
      records: [{ system: 'app_colaberry', ref: 'e-1', href: '/admin/admissions-ops/students/e-1' }], copy_text: null, deep_link: null });
  });
  it('approved: the text to copy and the record link (nothing was sent)', () => {
    expect(toView(row({ status: 'approved', decided_by: 'owner@example.test', decided_at: '2026-12-02T16:00:00Z' })))
      .toMatchObject({ copy_text: DRAFT.body, deep_link: '/admin/admissions-ops/students/e-1', decided_by: 'owner@example.test' });
    expect(toView(row({ status: 'held' })).copy_text).toBeNull();
  });
  it('other references are listed as given; empty params give no records', () => {
    expect(recordsOf({ threadRef: 't-9' })).toEqual([{ system: 'thread', ref: 't-9', href: null }]);
    expect(recordsOf({})).toEqual([]);
  });
  it('lists by status', async () => {
    await draft();
    expect((await listApprovals('open')).map((v) => v.kind)).toEqual(['Draft a message']);
    expect(await listApprovals('approved')).toEqual([]);
  });
});

describe('AO5.3 deciding', () => {
  it('a person approves; another holds; each recorded with who', async () => {
    const a = (await draft()).approval_id as string;
    const b = (await draft()).approval_id as string;
    expect(await decideApproval(a, 'approve', PERSON, 'dec-a0000001')).toMatchObject({ status: 'decided', decision: 'approved', decided_by: 'taiwo@example.test', already: false });
    expect(await decideApproval(b, 'hold', PERSON, 'dec-b0000001')).toMatchObject({ decision: 'held', decided_by: 'taiwo@example.test' });
    expect(approvals.get(a)).toMatchObject({ status: 'approved', decided_by: 'taiwo@example.test' });
  });
  it('the agent is refused and the item stays open', async () => {
    const a = (await draft()).approval_id as string;
    expect(await decideApproval(a, 'approve', AGENT, 'dec-c0000001')).toEqual({ status: 'refused', reason: 'the_agent_cannot_decide' });
    expect(approvals.get(a)!.status).toBe('open');
  });
  it('a level-5 item: refused for a non-approver, decided by the owner', async () => {
    const r = await handleIntent({ request_id: 'refund-000001', type: 'invoke', screen: 'payments', action: 'payments.requestRefund', params: { ref: 'e-1', reason: 'duplicate' } }, AGENT);
    expect(await decideApproval(r.approval_id as string, 'approve', PERSON, 'dec-d0000001')).toEqual({ status: 'refused', reason: 'level_5_needs_a_leadership_approver' });
    expect(await decideApproval(r.approval_id as string, 'approve', OWNER, 'dec-d0000002')).toMatchObject({ decision: 'approved', decided_by: 'owner@example.test' });
  });
  it('deciding twice is a no-op that keeps the first decision', async () => {
    const a = (await draft()).approval_id as string;
    await decideApproval(a, 'hold', PERSON, 'dec-e0000001');
    expect(await decideApproval(a, 'approve', OWNER, 'dec-e0000002')).toMatchObject({ decision: 'held', decided_by: 'taiwo@example.test', already: true });
    expect(approvals.get(a)!.status).toBe('held');
  });
});

describe('AO6.1 a draft to a prospect lands in Approvals, linked to the lead, never sent', () => {
  it('admissions.draftOutreach by the agent: one open item; the record is the lead', async () => {
    const r = await handleIntent({ request_id: 'outreach-000001', type: 'invoke', screen: 'admissions', action: 'admissions.draftOutreach',
      params: { subjectRef: '42', channel: 'email', body: 'Hi, following up on the Open House.', title: 'Follow up with lead 42' } }, AGENT);
    expect(r).toMatchObject({ outcome: 'sent_to_approval', result: null });
    const view = (await listApprovals('open')).find((v) => v.action === 'admissions.draftOutreach')!;
    expect(view).toMatchObject({ what: 'Follow up with lead 42', channel: 'email', records: [{ system: 'lead', ref: '42', href: '/admin/leads/42' }], copy_text: null });
    expect(logRows.find((x) => x.request_id === 'outreach-000001')!.params).toMatchObject({ body: '[redacted]' });
  });
});

describe('AO6.2 a check-in draft lands in Approvals, linked to the student, never sent', () => {
  it('academics.draftCheckIn: one open item whose record is the student 360', async () => {
    const r = await handleIntent({ request_id: 'checkin-0000001', type: 'invoke', screen: 'academics', action: 'academics.draftCheckIn',
      params: { ref: 'e-9', channel: 'email', body: 'Hi Priya, want a help session this week?', title: 'Check in with Priya' } }, AGENT);
    expect(r).toMatchObject({ outcome: 'sent_to_approval', result: null });
    const view = (await listApprovals('open')).find((v) => v.action === 'academics.draftCheckIn')!;
    expect(view).toMatchObject({ what: 'Check in with Priya', records: [{ system: 'app_colaberry', ref: 'e-9', href: '/admin/admissions-ops/students/e-9' }], copy_text: null });
  });
});

describe('AO6.3 a refund request from the agent: an Approvals item, nothing executes, and the agent cannot decide it', () => {
  it('payments.requestRefund (level 5) is prepared, never run; only the owner may decide', async () => {
    const r = await handleIntent({ request_id: 'refund-ao63-001', type: 'invoke', screen: 'payments', action: 'payments.requestRefund', params: { ref: 'e-5', reason: 'Duplicate charge' } }, AGENT);
    expect(r).toMatchObject({ outcome: 'sent_to_approval', reason: 'level_5_needs_a_person', result: null });
    expect(await decideApproval(r.approval_id as string, 'approve', AGENT, 'dec-ao63-0001')).toEqual({ status: 'refused', reason: 'the_agent_cannot_decide' });
    expect(await decideApproval(r.approval_id as string, 'approve', PERSON, 'dec-ao63-0002')).toEqual({ status: 'refused', reason: 'level_5_needs_a_leadership_approver' });
    expect(approvals.get(r.approval_id as string)!.status).toBe('open');
  });
});

describe('AO6.3 a payment-assistance draft lands in Approvals, never sent', () => {
  it('payments.draftPaymentAssistance: one open item linked to the student', async () => {
    const r = await handleIntent({ request_id: 'assist-ao63-001', type: 'invoke', screen: 'payments', action: 'payments.draftPaymentAssistance',
      params: { ref: 'e-5', channel: 'email', body: 'Hi Dana, we can move your payment date.' } }, AGENT);
    expect(r).toMatchObject({ outcome: 'sent_to_approval', result: null });
    expect((await listApprovals('open')).find((v) => v.action === 'payments.draftPaymentAssistance')).toMatchObject({ records: [{ system: 'app_colaberry', ref: 'e-5' }], copy_text: null });
  });
});

describe('AO6.4 the TFC inquiry draft lands in Approvals, never sent to TFC', () => {
  it('tfcAudit.draftInquiry: one open level-3 item with the draft, no copy until approved', async () => {
    const r = await handleIntent({ request_id: 'tfc-inquiry-ao64-001', type: 'invoke', screen: 'tfcAudit', action: 'tfcAudit.draftInquiry',
      params: { body: 'Please confirm in writing the charge-off status for the 3 accounts listed.' } }, AGENT);
    expect(r).toMatchObject({ outcome: 'sent_to_approval', result: null });
    expect((await listApprovals('open')).find((v) => v.action === 'tfcAudit.draftInquiry')).toMatchObject({ level: 3, records: [], copy_text: null, draft: 'Please confirm in writing the charge-off status for the 3 accounts listed.' });
  });
});

describe('AO7.1 a support reply is drafted on the existing ticket and lands in Approvals, never sent', () => {
  it('support.draftReply: one open level-3 item linked to the ticket and the student', async () => {
    const r = await handleIntent({ request_id: 'support-reply-ao71-001', type: 'invoke', screen: 'support', action: 'support.draftReply',
      params: { ticketRef: 'T-101', ref: 'e-7', body: 'Your access is on now. Sign in at the portal with your email.' } }, AGENT);
    expect(r).toMatchObject({ outcome: 'sent_to_approval', result: null });
    expect((await listApprovals('open')).find((v) => v.action === 'support.draftReply')).toMatchObject({ level: 3, copy_text: null,
      records: [{ system: 'app_colaberry', ref: 'e-7' }, { system: 'ticket', ref: 'T-101', href: null }] });
  });
});

describe('AO7.2 a draft to two people waits in Approvals as level 5', () => {
  it('communications.draftMessage with two recipients is a level-5 item; with one it is level 3', async () => {
    const two = await handleIntent({ request_id: 'comms-bulk-ao72-001', type: 'invoke', screen: 'communications', action: 'communications.draftMessage',
      params: { threadRef: 'lead-42', recipients: 'a@example.test, b@example.test', channel: 'email', body: 'Hi both.' } }, AGENT);
    const one = await handleIntent({ request_id: 'comms-one-ao72-001', type: 'invoke', screen: 'communications', action: 'communications.draftMessage',
      params: { threadRef: 'lead-42', recipients: 'a@example.test', channel: 'email', body: 'Hi.' } }, AGENT);
    expect([two.outcome, one.outcome]).toEqual(['sent_to_approval', 'sent_to_approval']);
    const open = (await listApprovals('open')).filter((v) => v.action === 'communications.draftMessage');
    expect(open.map((v) => v.level).sort()).toEqual([3, 5]);
    expect(open.find((v) => v.level === 5)).toMatchObject({ records: [{ system: 'thread', ref: 'lead-42' }], copy_text: null });
  });
});
