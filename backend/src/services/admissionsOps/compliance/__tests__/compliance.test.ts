// AO7.3 Compliance: the named-staff gate, a letter with a missing field refused (never blanked), deadlines counted in
// Central across DST, invoiced enrollments' age, and idempotent request and document records.
const requests: Array<Record<string, unknown>> = [];
const docs: Array<Record<string, unknown>> = [];
const settings = new Map<string, unknown>();
const mockFacts = jest.fn();
const mockVersions = jest.fn();
const mockCompletion = jest.fn();
jest.mock('../../../../models/AdmissionsOpsAgencyRequest', () => ({ __esModule: true, default: {
  findOrCreate: jest.fn(async ({ where, defaults }: { where: { request_key: string }; defaults: Record<string, unknown> }) => {
    const hit = requests.find((r) => r.request_key === where.request_key); if (hit) return [hit, false];
    const row = { id: `r-${requests.length + 1}`, ...defaults }; requests.push(row); return [row, true];
  }),
  update: jest.fn(async (v: Record<string, unknown>, { where }: { where: { id: string } }) => { const r = requests.find((x) => x.id === where.id); if (!r) return [0]; Object.assign(r, v); return [1]; }),
  findAll: jest.fn(async () => requests.filter((r) => ['open', 'waiting_on_student', 'letter_drafted'].includes(r.status as string))),
  findOne: jest.fn(async ({ where }: { where: { request_key: string } }) => requests.find((r) => r.request_key === where.request_key) ?? null),
} }));
jest.mock('../../../../models/AdmissionsOpsComplianceDocument', () => ({ __esModule: true, default: {
  findOrCreate: jest.fn(async ({ where, defaults }: { where: { doc_key: string }; defaults: Record<string, unknown> }) => {
    const hit = docs.find((d) => d.doc_key === where.doc_key);
    if (hit) return [{ ...hit, id: hit.id, update: async (v: Record<string, unknown>) => Object.assign(hit, v) }, false];
    const row = { id: `d-${docs.length + 1}`, updated_at: new Date(), ...defaults }; docs.push(row); return [row, true];
  }),
  findAll: jest.fn(async () => docs),
} }));
jest.mock('../../../settingsService', () => ({ getSetting: async (k: string) => settings.get(k) ?? null, setSetting: async (k: string, v: unknown) => { settings.set(k, v); } }));
jest.mock('../complianceQueries', () => ({ readLetterFacts: (...a: unknown[]) => mockFacts(...a), readInvoices: jest.fn(async () => []), readNames: jest.fn(async () => new Map()) }));
jest.mock('../../knowledge/knowledgeStore', () => ({ allVersions: (...a: unknown[]) => mockVersions(...a) }));
jest.mock('../../academics/academicsOverview', () => ({ completionPct: (...a: unknown[]) => mockCompletion(...a) }));

import { UniqueConstraintError } from 'sequelize';
import AdmissionsOpsAgencyRequest from '../../../../models/AdmissionsOpsAgencyRequest';
import { daysUntil, dueLabel, invoiceView, mayOpenDocuments, renderLetter } from '../complianceRules';
import { logRequest, namedStaff, recordDocument, saveNamedStaff, setRequestStatus, RequestInput } from '../complianceStore';
import { buildLetter } from '../complianceOverview';
import { centralDay } from '../../alerts/alertEngine';
import type { DocVersion } from '../../knowledge/knowledgeRules';

const ID = '8b2f7a8e-1c2d-4e5f-9a0b-1c2d3e4f5a6b';
const TEMPLATE = 'To the counselor for {{student_name}}: enrolled in {{program}}. Attended {{attended}} of {{sessions}} sessions between {{start_date}} and {{end_date}}; {{completion_pct}} complete. {{today}}';
const tpl = (over: Partial<DocVersion> = {}): DocVersion => ({ doc_key: 'verification-letter', kind: 'template', title: 'Workforce verification letter', area: 'Compliance', version: 3, effective_on: '2026-01-01',
  status: 'approved', body: TEMPLATE, channel: 'email', created_by: 'a', ...over });
const FACTS = { enrollment_id: ID, full_name: 'Kevin Zhou', program: 'AI Accelerator, December cohort', attended: 9, sessions: 11, start_date: '2026-10-06', end_date: '2026-11-24' };
const NOW = new Date('2026-11-29T18:00:00Z');
beforeEach(() => { requests.length = 0; docs.length = 0; settings.clear(); mockFacts.mockResolvedValue(FACTS); mockVersions.mockResolvedValue([tpl()]); mockCompletion.mockResolvedValue(72); });

describe('AO7.3 the named-staff gate', () => {
  const named = ['taiwo@colaberry.com'];
  it('named staff open documents (case-insensitive); the owner keeps the list and may; a section holder not named may not; the agent never', () => {
    expect(mayOpenDocuments({ actor: 'person', email: 'Taiwo@Colaberry.com', mgmtRole: 'lead_intake' }, named)).toBe(true);
    expect(mayOpenDocuments({ actor: 'person', email: 'ali@colaberry.com', mgmtRole: 'owner' }, named)).toBe(true);
    expect(mayOpenDocuments({ actor: 'person', email: 'other@colaberry.com', mgmtRole: 'admin' }, named)).toBe(false);
    expect(mayOpenDocuments({ actor: 'agent', email: 'taiwo@colaberry.com', mgmtRole: 'owner' }, named)).toBe(false);
    expect(mayOpenDocuments({ actor: 'person', email: null, mgmtRole: 'admin' }, named)).toBe(false);
    expect(mayOpenDocuments({ actor: 'person', email: 'taiwo@colaberry.com' }, [])).toBe(false);
  });
  it('the list is a setting: saved deduplicated and lowercased, read back; an unset or malformed setting is an empty list', async () => {
    expect(await namedStaff()).toEqual([]);
    expect(await saveNamedStaff(['B@x.test', 'a@x.test', 'b@x.test'], 'not-a-uuid')).toEqual(['a@x.test', 'b@x.test']);
    expect(await namedStaff()).toEqual(['a@x.test', 'b@x.test']);
    settings.set('admissions_ops_compliance_staff', 'oops');
    expect(await namedStaff()).toEqual([]);
  });
});

describe('AO7.3 a letter with a missing field is refused, not blanked', () => {
  it('fills every field from records with the current approved template', async () => {
    const l = await buildLetter(ID, NOW);
    expect(l).toMatchObject({ ok: true, template: { doc_key: 'verification-letter', version: 3 } });
    expect(l && l.ok && l.text).toBe('To the counselor for Kevin Zhou: enrolled in AI Accelerator, December cohort. Attended 9 of 11 sessions between 2026-10-06 and 2026-11-24; 72% complete. 2026-11-29');
  });
  it('no recorded attendance refuses the letter and names every attendance field', async () => {
    mockFacts.mockResolvedValue({ ...FACTS, attended: 0, sessions: 0, start_date: null, end_date: null });
    expect(await buildLetter(ID, NOW)).toMatchObject({ ok: false, reason: 'missing_fields', missing: ['attended', 'sessions', 'start_date', 'end_date'] });
  });
  it('a failed completion read refuses rather than guessing; a template field the records do not have refuses too', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockCompletion.mockRejectedValue(Object.assign(new Error('db'), { name: 'TimeoutError' }));
    expect(await buildLetter(ID, NOW)).toMatchObject({ ok: false, missing: ['completion_pct'] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('admissions_ops_letter_completion_failed'));
    warn.mockRestore();
    expect(renderLetter('Hello {{student_name}}, your GPA is {{gpa}}', { student_name: 'K' })).toEqual({ ok: false, reason: 'missing_fields', missing: ['gpa'] });
  });
  it('no approved, current template refuses; a draft or future template never fills a letter; no such student is null', async () => {
    mockVersions.mockResolvedValue([tpl({ status: 'draft' }), tpl({ doc_key: 'b', effective_on: '2027-01-01' }), tpl({ doc_key: 'c', kind: 'policy' })]);
    expect(await buildLetter(ID, NOW)).toEqual({ ok: false, reason: 'no_template', template: null });
    mockFacts.mockResolvedValue(null);
    expect(await buildLetter(ID, NOW)).toBeNull();
  });
});

describe('AO7.3 deadlines in Central across DST', () => {
  it('days are Central calendar days on both sides of the 2026-11-01 fall-back and the 2027-03-14 spring-forward', () => {
    // 2026-11-01 04:30 UTC is still Oct 31 in Central (CDT, UTC-5); 06:30 UTC is Nov 1 (CST after 2 AM).
    expect(centralDay(new Date('2026-11-01T04:30:00Z'))).toBe('2026-10-31');
    expect(centralDay(new Date('2026-11-01T06:30:00Z'))).toBe('2026-11-01');
    expect(daysUntil('2026-11-03', centralDay(new Date('2026-11-01T04:30:00Z')))).toBe(3);
    expect(daysUntil('2026-11-03', centralDay(new Date('2026-11-01T06:30:00Z')))).toBe(2);
    expect(daysUntil('2027-03-15', '2027-03-13')).toBe(2);
    // 11:30 PM Central on Dec 1 is Dec 2 in UTC: the request due Dec 1 is due today, not overdue.
    expect(daysUntil('2026-12-01', centralDay(new Date('2026-12-02T05:30:00Z')))).toBe(0);
  });
  it('labels: overdue, today, soon', () => {
    expect([dueLabel(-1), dueLabel(-3), dueLabel(0), dueLabel(1), dueLabel(4)]).toEqual(['1 day overdue', '3 days overdue', 'Due today', 'Due in 1 day', 'Due in 4 days']);
  });
  it('an invoice is aged in Central days; paid is found; unpaid past 45 days escalates', () => {
    expect(invoiceView({ payment_status: 'pending_invoice', invoiced_on: '2026-10-02' }, '2026-11-27')).toEqual({ age_days: 56, payment_found: false, step: 'Escalate' });
    expect(invoiceView({ payment_status: 'pending', invoiced_on: '2026-11-03' }, '2026-11-27')).toEqual({ age_days: 24, payment_found: false, step: 'Draft a reminder' });
    expect(invoiceView({ payment_status: 'paid', invoiced_on: '2026-11-03' }, '2026-11-27')).toMatchObject({ payment_found: true, step: 'Nothing to do' });
  });
});

describe('AO7.3 records are idempotent', () => {
  const R = { agency: 'Workforce Solutions', enrollment_id: ID, subject_label: 'Kevin Zhou', asked: 'Attendance dates and completed modules', received_on: '2026-11-25', due_on: '2026-12-01' };
  it('the same request twice keeps one row; a status moves it; an unknown id is false', async () => {
    const a = await logRequest(RequestInput.parse(R), 'taiwo@colaberry.com');
    const b = await logRequest(RequestInput.parse({ ...R, agency: ' workforce solutions ' }), 'someone@colaberry.com');
    expect([a.created, b.created, a.id === b.id, requests.length]).toEqual([true, false, true, 1]);
    expect(requests[0]).toMatchObject({ status: 'open', created_by: 'taiwo@colaberry.com' });
    expect(await setRequestStatus(a.id, 'letter_drafted', 'taiwo@colaberry.com')).toBe(true);
    expect(requests[0].status).toBe('letter_drafted');
    expect(await setRequestStatus('missing', 'closed', 't')).toBe(false);
  });
  it('two identical submissions at the same moment: the loser on the unique index re-reads the winner, never a 500', async () => {
    const first = await logRequest(RequestInput.parse(R), 't');
    (AdmissionsOpsAgencyRequest.findOrCreate as jest.Mock).mockImplementationOnce(async () => { throw new UniqueConstraintError({}); });
    expect(await logRequest(RequestInput.parse(R), 't')).toEqual({ id: first.id, created: false });
    (AdmissionsOpsAgencyRequest.findOrCreate as jest.Mock).mockImplementationOnce(async () => { throw new Error('db down'); });
    await expect(logRequest(RequestInput.parse(R), 't')).rejects.toThrow('db down');
    expect(requests).toHaveLength(1);
  });
  it('a due date before it was received, an unreal date or an extra field is refused at the boundary', () => {
    expect(RequestInput.safeParse({ ...R, due_on: '2026-11-20' }).success).toBe(false);
    expect(RequestInput.safeParse({ ...R, due_on: '2026-02-30' }).success).toBe(false);
    expect(RequestInput.safeParse({ ...R, send: true }).success).toBe(false);
  });
  it('recording a document state again updates the one row', async () => {
    const d = { enrollment_id: ID, kind: 'signed_enrollment_form' as const, period: null, state: 'requested' as const, note: 'Asked Nov 21' };
    const first = await recordDocument(d, 'taiwo@colaberry.com');
    const again = await recordDocument({ ...d, state: 'received', note: null }, 'taiwo@colaberry.com');
    expect([first.created, again.created, docs.length, docs[0].state]).toEqual([true, false, 1, 'received']);
  });
});
