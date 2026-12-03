jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret', emailFrom: 'Colaberry <info@colaberry.com>' }));
const mockSend = jest.fn();
const mockOutcome = jest.fn();
const mockRecord = jest.fn();
const mockDelivered = jest.fn();
const mockFailed = jest.fn();
const mockSetting = jest.fn();
jest.mock('../../../services/emailService', () => ({ guardedSendMail: (...a: unknown[]) => mockSend(...a) }));
jest.mock('../../../services/email/sendOutcome', () => ({ readSendOutcome: (...a: unknown[]) => mockOutcome(...a) }));
jest.mock('../../../services/settingsService', () => ({ getSetting: (...a: unknown[]) => mockSetting(...a) }));
jest.mock('../../../services/marketing/bugReportStore', () => ({
  recordBugReportDetailed: (...a: unknown[]) => mockRecord(...a),
  recordBugReport: jest.fn(),
  markBugReportDelivered: (...a: unknown[]) => mockDelivered(...a),
  markBugReportFailed: (...a: unknown[]) => mockFailed(...a),
}));

// AO11.4: the change request filing is its own module with its own tests; here only the call is checked.
const mockFileReport = jest.fn();
jest.mock('../../../services/agentDomain/reportChangeRequest', () => ({ fileReportChangeRequest: (...a: unknown[]) => mockFileReport(...a) }));

import jwt from 'jsonwebtoken';
import router from '../admissionsOpsBugReportRoutes';

/**
 * Report a problem on the Admissions & Ops screens. What matters: Taiwo (lead_intake plus the admissions_ops grant)
 * and the owner reach it while staff without the section cannot; the agent never files one; a report is stored
 * before the send and tagged [Admissions Ops bug]; every failure is said plainly; a double submit is emailed once.
 */
const verify = jwt.verify as unknown as jest.Mock;
const PATH = '/api/admin/admissions-ops/bug-report';
const TAIWO = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents', 'admissions_ops'], sub: 'u-taiwo', email: 'taiwo@colaberry.com' };
const OWNER = { role: 'admin', mgmt_role: 'owner', sub: 'u-ali', email: 'ali@colaberry.com' };
const REPORT = {
  summary: 'Payments check spins',
  whatHappened: 'Opened Payments, the reconciliation table never finished loading.',
  whatExpected: 'The five checks with both sides.',
  pageUrl: 'https://enterprise.colaberry.ai/admin/admissions-ops/payments',
  routePath: '/admin/admissions-ops/payments',
  brandLabel: 'Admissions & Ops',
  reportedAtCentral: 'Nov 29, 2026, 8:40:00 PM CST',
  browser: 'Chrome 141',
  viewport: '1440x900 @ 1x',
};

async function call(o: { body?: unknown; who?: Record<string, unknown> | null; agent?: boolean } = {}) {
  const layer = (router as any).stack.find((l: any) => l.route?.path === PATH && l.route.methods.post);
  const headers: Record<string, string> = o.who === null ? {} : { authorization: 'Bearer t' };
  if (o.agent) headers['x-ops-actor'] = 'agent';
  const req: any = { method: 'POST', headers, header: (n: string) => headers[n.toLowerCase()], body: o.body ?? REPORT, params: {}, query: {} };
  const res: any = { statusCode: 200, body: undefined, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } };
  verify.mockReturnValue(o.who === undefined ? TAIWO : o.who);
  for (const s of layer.route.stack) { let go = false; await s.handle(req, res, () => { go = true; }); if (!go) break; }
  return res;
}

let logSpy: jest.SpyInstance; let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockSetting.mockImplementation(async (k: string) => (k === 'admin_notification_emails' ? 'ali@colaberry.com' : null));
  mockRecord.mockResolvedValue({ id: 'report-1', duplicate: false });
  mockSend.mockResolvedValue({ accepted: ['ali@colaberry.com'] });
  mockOutcome.mockReturnValue({ delivered: true });
});
afterEach(() => { logSpy.mockRestore(); errSpy.mockRestore(); });

describe('who can report', () => {
  it('Taiwo (lead_intake + the admissions_ops grant) and the owner reach it', async () => {
    expect((await call({ who: TAIWO })).statusCode).toBe(201);
    expect((await call({ who: OWNER })).statusCode).toBe(201);
  });
  it.each([
    ['no token', null, 401],
    ['support', { role: 'admin', mgmt_role: 'support' }, 403],
    ['lead_intake without the grant', { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents', 'comms_hub'] }, 403],
  ])('%s is refused and nothing is stored or sent', async (_n, who, code) => {
    expect((await call({ who: who as Record<string, unknown> | null })).statusCode).toBe(code);
    expect(mockRecord).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });
  it('the agent never files a report, even on a session that may', async () => {
    const res = await call({ agent: true });
    expect(res.statusCode).toBe(403);
    expect(res.body.error_class).toBe('AgentRefused');
    expect(mockRecord).not.toHaveBeenCalled();
  });
});

describe('a report', () => {
  it('is stored before the send, tagged [Admissions Ops bug], from the configured sender', async () => {
    const res = await call();
    expect(res.statusCode).toBe(201);
    expect(res.body).toEqual({ sent: true, recipients: 1, screenshotAttached: false });
    expect(mockRecord.mock.invocationCallOrder[0]).toBeLessThan(mockSend.mock.invocationCallOrder[0]);
    expect(mockRecord.mock.calls[0][0]).toMatchObject({ summary: REPORT.summary, brandLabel: 'admissions-ops', reporterEmail: 'taiwo@colaberry.com', recipients: ['ali@colaberry.com'] });
    const mail = mockSend.mock.calls[0][0];
    expect(mail.subject).toBe('[Admissions Ops bug] Payments check spins — /admin/admissions-ops/payments');
    expect(mail.from).toBe('Colaberry <info@colaberry.com>');
    expect(mockDelivered).toHaveBeenCalledWith('report-1');
    expect(mockFileReport).toHaveBeenCalledWith(expect.objectContaining({ surface: 'admissions_ops', reporterEmail: 'taiwo@colaberry.com', reportId: 'report-1', summary: REPORT.summary }));
  });
  it('is emailed ONCE when sent twice inside the store window', async () => {
    expect((await call()).statusCode).toBe(201);
    mockRecord.mockResolvedValueOnce({ id: 'report-1', duplicate: true });
    const again = await call();
    expect([again.statusCode, again.body]).toEqual([200, { sent: false, duplicate: true }]);
    expect(mockFileReport).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
});

describe('failures are said plainly', () => {
  it('no recipients configured: 503 and nothing stored or sent', async () => {
    mockSetting.mockResolvedValue(null);
    const res = await call();
    expect([res.statusCode, res.body.error_class]).toEqual([503, 'NoRecipient']);
    expect(mockSend).not.toHaveBeenCalled();
  });
  it('the mail did not leave: 502, the row is marked failed', async () => {
    mockOutcome.mockReturnValue({ delivered: false, reason: 'nothing_accepted' });
    const res = await call();
    expect([res.statusCode, res.body.error_class]).toEqual([502, 'BugReportNotDelivered']);
    expect(mockFailed).toHaveBeenCalledWith('report-1', 'nothing_accepted', null);
  });
  it('the send threw: 500, the row is settled failed', async () => {
    mockSend.mockRejectedValue(new Error('ECONNRESET'));
    const res = await call();
    expect([res.statusCode, res.body.error_class]).toEqual([500, 'BugReportSendFailed']);
    expect(mockFailed).toHaveBeenCalledWith('report-1', 'ECONNRESET', null);
  });
  it('a too-short report is a 400 and nothing is stored', async () => {
    const res = await call({ body: { ...REPORT, summary: 'Hmm.' } });
    expect(res.statusCode).toBe(400);
    expect(mockRecord).not.toHaveBeenCalled();
  });
});
