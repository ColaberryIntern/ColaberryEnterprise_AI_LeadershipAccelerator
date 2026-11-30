/**
 * EP2.5 Feedback and issues, service level (database mocked):
 *  - the client screen reads issues AND notes only through the wall (an internal note never returns), with names and
 *    the latest activity time; a viewer cannot report;
 *  - reporting: next #number in one insert, keyed (a replay returns the first report), a #number clash between two
 *    colleagues retries a bounded number of times then 409, any other error is not retried;
 *  - staff: status change is company-scoped (404 otherwise); notes are keyed; only a client-visible note moves the
 *    issue's "updated" time.
 */
import { UniqueConstraintError } from 'sequelize';

const mockQuery = jest.fn();
const mockClientRead = jest.fn();
const mockStaffRead = jest.fn();
const mockRoster = jest.fn();
const mockStaffNames = jest.fn();
const mockIssueUpdate = jest.fn();
const mockIssueFindOne = jest.fn();
const mockNoteFindOne = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models', () => ({
  ClientIssue: { name: 'ClientIssue', update: (...a: unknown[]) => mockIssueUpdate(...a), findOne: (...a: unknown[]) => mockIssueFindOne(...a) },
  ClientIssueNote: { name: 'ClientIssueNote', findOne: (...a: unknown[]) => mockNoteFindOne(...a) },
}));
jest.mock('../clientPortalReads', () => ({
  clientRead: (...a: unknown[]) => mockClientRead(...a),
  staffRead: (...a: unknown[]) => mockStaffRead(...a),
  companyRoster: (...a: unknown[]) => mockRoster(...a),
  staffDisplayNames: (...a: unknown[]) => mockStaffNames(...a),
}));

/* eslint-disable import/first */
import { clientIssuesScreen } from '../clientIssues';
import { reportIssue, reportSchema } from '../clientIssueWrites';
import { listIssues, setIssueStatus, addIssueNote, noteBody } from '../staffIssues';
import { IssueRefused, NUMBER_RETRIES } from '../issueShared';
/* eslint-enable import/first */

const ORG = 'org-a';
const row = (v: Record<string, unknown>) => ({ ...v, get: (k: string) => v[k] });
const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as IssueRefused; } throw new Error('expected a refusal'); };
const clash = () => { const e = new UniqueConstraintError({}); (e as unknown as { fields: Record<string, unknown> }).fields = { org_id: ORG, number: 4 }; return e; };
const issue = (over: Record<string, unknown> = {}) => row({ id: 'i1', number: 15, title: 'Drop-off detail missing', detail: null, severity: 'medium', status: 'in_progress',
  reported_by_enrollment_id: 'jordan', created_at: new Date('2026-11-28T00:00:00Z'), updated_at: new Date('2026-11-29T00:00:00Z'), ...over });

beforeEach(() => {
  jest.clearAllMocks();
  mockRoster.mockResolvedValue([{ enrollmentId: 'jordan', name: 'Jordan Lee' }]);
  mockStaffNames.mockResolvedValue(new Map([['karun', 'Karun']]));
});

describe('EP2.5 the client screen', () => {
  it('issues and notes come only through the wall; status, reporter and the latest activity are shown', async () => {
    mockClientRead.mockResolvedValueOnce([issue()]).mockResolvedValueOnce([row({ id: 'n1', issue_id: 'i1', body: 'Fix is in testing', created_at: new Date('2026-11-30T09:00:00Z') })]);
    const out = await clientIssuesScreen(ORG, 'contributor');
    expect(mockClientRead.mock.calls.map((c) => [c[0].name, c[1]])).toEqual([['ClientIssue', ORG], ['ClientIssueNote', ORG]]);
    expect(mockClientRead.mock.calls[1][2]).toEqual({ issue_id: ['i1'] });
    expect(out.issues[0]).toMatchObject({ number: 15, status: 'in_progress', reportedBy: 'Jordan Lee', updatedAt: '2026-11-30T09:00:00.000Z', notes: [{ body: 'Fix is in testing' }] });
    expect(out.canReport).toBe(true);
  });

  it('no issues: no note read; a viewer cannot report', async () => {
    mockClientRead.mockResolvedValueOnce([]);
    expect(await clientIssuesScreen(ORG, 'viewer')).toEqual({ issues: [], canReport: false });
    expect(mockClientRead).toHaveBeenCalledTimes(1);
  });
});

describe('EP2.5 reporting', () => {
  const input = reportSchema.parse({ title: 'Round-trip jobs priced one way', clientKey: 'r-1' });

  it('takes the next #number in one insert, visible to them, keyed, for the session person', async () => {
    mockQuery.mockResolvedValueOnce([{ id: 'i9', number: 16 }]);
    expect(await reportIssue(ORG, 'jordan', input)).toEqual({ id: 'i9', number: 16, created: true });
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/COALESCE\(MAX\(number\), 0\) \+ 1[\s\S]*WHERE org_id = :orgId/);
    expect(sql).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    expect(sql).toMatch(/VALUES|SELECT :orgId, true,/);
    expect(opts.replacements).toMatchObject({ orgId: ORG, me: 'jordan', clientKey: 'r-1', severity: 'medium' });
  });

  it('the same key returns the first report; a #number clash retries, bounded, then 409; other errors are not retried', async () => {
    mockQuery.mockResolvedValueOnce([]);
    mockIssueFindOne.mockResolvedValueOnce(row({ id: 'i9', number: 16 }));
    expect(await reportIssue(ORG, 'jordan', input)).toEqual({ id: 'i9', number: 16, created: false });
    expect(mockIssueFindOne.mock.calls[0][0]).toEqual({ where: { org_id: ORG, client_key: 'r-1' } });
    mockQuery.mockReset();
    mockQuery.mockRejectedValueOnce(clash()).mockResolvedValueOnce([{ id: 'i10', number: 17 }]);
    expect((await reportIssue(ORG, 'jordan', input)).number).toBe(17);
    mockQuery.mockReset();
    mockQuery.mockRejectedValue(clash());
    expect((await refusal(reportIssue(ORG, 'jordan', input))).status).toBe(409);
    // A literal, not the module's own constant: raising the cap must fail this test (no retry storm against the DB).
    expect(NUMBER_RETRIES).toBe(2);
    expect(mockQuery).toHaveBeenCalledTimes(3);
    mockQuery.mockReset();
    mockQuery.mockRejectedValueOnce(new Error('db down'));
    await expect(reportIssue(ORG, 'jordan', input)).rejects.toThrow('db down');
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('the body is bounded: a key is required, severity is a closed list, no extra fields', () => {
    expect(reportSchema.safeParse({ title: 'x' }).success).toBe(false);
    expect(reportSchema.safeParse({ title: 'x', clientKey: 'k', severity: 'urgent' }).success).toBe(false);
    expect(reportSchema.safeParse({ title: 'x', clientKey: 'k', status: 'fixed' }).success).toBe(false);
  });
});

describe('EP2.5 staff side', () => {
  it('status change is company-scoped; an unknown or other company\'s issue is 404', async () => {
    mockIssueUpdate.mockResolvedValueOnce([1]);
    expect(await setIssueStatus(ORG, 'i1', 'fixed')).toEqual({ id: 'i1', status: 'fixed' });
    // The write itself carries the new status (verifier: an echoed return value alone let a no-op update pass).
    expect(mockIssueUpdate.mock.calls[0][0]).toMatchObject({ status: 'fixed' });
    expect(mockIssueUpdate.mock.calls[0][1]).toEqual({ where: { id: 'i1', org_id: ORG } });
    mockIssueUpdate.mockResolvedValueOnce([0]);
    expect((await refusal(setIssueStatus(ORG, 'x', 'fixed'))).status).toBe(404);
  });

  it('a note is keyed; a visible note moves the issue\'s updated time, an internal one does not; a replay returns the first', async () => {
    mockIssueFindOne.mockResolvedValue(issue());
    mockQuery.mockResolvedValueOnce([{ id: 'n1' }]);
    await addIssueNote(ORG, 'i1', 'karun', noteBody.parse({ body: 'Fixed in today\'s build', clientVisible: true, clientKey: 'n-1' }));
    expect(mockIssueUpdate).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    mockQuery.mockResolvedValueOnce([{ id: 'n2' }]);
    await addIssueNote(ORG, 'i1', 'karun', noteBody.parse({ body: 'Root cause was our pricing table', clientVisible: false, clientKey: 'n-2' }));
    expect(mockIssueUpdate).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[1][1].replacements).toMatchObject({ clientVisible: false });
    mockQuery.mockResolvedValueOnce([]);
    mockNoteFindOne.mockResolvedValueOnce(row({ id: 'n2' }));
    expect(await addIssueNote(ORG, 'i1', 'karun', noteBody.parse({ body: 'again', clientVisible: false, clientKey: 'n-2' }))).toEqual({ id: 'n2', created: false });
    mockIssueFindOne.mockResolvedValueOnce(null);
    expect((await refusal(addIssueNote(ORG, 'other', 'karun', noteBody.parse({ body: 'x', clientVisible: true, clientKey: 'n-3' })))).status).toBe(404);
    expect(noteBody.safeParse({ body: 'x', clientKey: 'k' }).success).toBe(false); // visibility must be decided
  });

  it('staff see every note with its visibility and author', async () => {
    mockStaffRead.mockResolvedValueOnce([issue()]).mockResolvedValueOnce([
      row({ id: 'n1', issue_id: 'i1', body: 'visible', client_visible: true, author_admin_id: 'karun', created_at: new Date() }),
      row({ id: 'n2', issue_id: 'i1', body: 'internal', client_visible: false, author_admin_id: 'karun', created_at: new Date() }),
    ]);
    const out = await listIssues(ORG);
    expect(out[0].notes.map((n) => [n.body, n.clientVisible, n.author])).toEqual([['visible', true, 'Karun'], ['internal', false, 'Karun']]);
    expect(mockStaffRead.mock.calls.every((c) => c[1] === ORG)).toBe(true);
  });
});
