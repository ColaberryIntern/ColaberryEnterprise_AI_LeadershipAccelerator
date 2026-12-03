jest.mock('../../../models/AgentDomainChangeRequest', () => ({ __esModule: true, default: { findOne: jest.fn(), create: jest.fn(), findByPk: jest.fn() } }));

import {
  REPORT_DEDUPE_MS, buildReportRequest, domainForReport, fileReportChangeRequest, mayDecideChangeRequest,
  type ProblemReport, type ReportDeps,
} from '../reportChangeRequest';
import { CHANGE_REQUEST_DESCRIPTION_MAX, CHANGE_REQUEST_TITLE_MAX } from '../../../schemas/agentChangeRequestSchema';

const NOW = new Date('2026-12-02T20:00:00.000Z');
const report = (over: Partial<ProblemReport> = {}): ProblemReport => ({
  surface: 'admissions_ops', reporterEmail: 'Kalkidankin@Gmail.com ', summary: 'Student 360 history filter does nothing',
  whatHappened: 'I clicked Gmail and the list did not change.', whatExpected: 'Only Gmail events.', stepsToReproduce: null,
  pageUrl: 'https://enterprise.colaberry.ai/admin/admissions-ops/students/sample-renee-okafor', routePath: '/admin/admissions-ops/students/:ref',
  reportId: 'r-1', hasScreenshot: true, ...over,
});
function deps(over: Partial<ReportDeps> = {}) {
  const d = {
    findRecent: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({ id: 'cr-1' }),
    now: () => NOW,
    log: jest.fn(),
    ...over,
  };
  return d;
}

describe('domainForReport', () => {
  it('maps each screen to the domain it belongs to', () => {
    expect(domainForReport('marketing')).toBe('marketing');
    expect(domainForReport('comms_hub')).toBe('communications');
    expect(domainForReport('admissions_ops')).toBe('admissions');
    expect(domainForReport('gov_studio')).toBe('platform');
  });
  it('uses an agent report\'s own domain only when it is a real key, else platform', () => {
    expect(domainForReport('agent', ' Curriculum ')).toBe('curriculum');
    expect(domainForReport('agent', 'Maya the admissions agent')).toBe('platform');
    expect(domainForReport('agent', null)).toBe('platform');
    // A fixed screen ignores a hint, so a crafted brandLabel cannot move a Marketing report.
    expect(domainForReport('marketing', 'executive')).toBe('marketing');
  });
});

describe('buildReportRequest', () => {
  it('names the reporter, page, what happened and the report id, and keeps both limits', () => {
    const r = buildReportRequest(report());
    expect(r.domainKey).toBe('admissions');
    expect(r.title).toBe('Problem report: Student 360 history filter does nothing');
    expect(r.description).toContain('Filed by Report a problem on Admissions and Ops.');
    expect(r.description).toContain('What happened: I clicked Gmail');
    expect(r.description).toContain('Screenshot: attached to the report email');
    expect(r.description).toContain('Report id: r-1');
    expect(r.description).not.toContain('Steps:');
    const long = buildReportRequest(report({ summary: 'x'.repeat(500), whatHappened: 'y'.repeat(9000) }));
    expect(long.title.length).toBe(CHANGE_REQUEST_TITLE_MAX);
    expect(long.description.length).toBe(CHANGE_REQUEST_DESCRIPTION_MAX);
  });
  it('always has a letter in the title, even for a summary of digits', () => {
    expect(buildReportRequest(report({ summary: '12345' })).title).toMatch(/\p{L}/u);
  });
});

describe('fileReportChangeRequest', () => {
  it('files a report-kind request as the real reporter, under the screen\'s domain', async () => {
    const d = deps();
    await expect(fileReportChangeRequest(report(), d)).resolves.toEqual({ filed: true, id: 'cr-1', domainKey: 'admissions' });
    expect(d.create).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'report', domain_key: 'admissions', status: 'submitted', requested_by_identity: 'kalkidankin@gmail.com',
    }));
  });

  it.each([undefined, null, '', 'unknown', 'someone'])('refuses an unknown reporter (%p) without writing', async (email) => {
    const d = deps();
    await expect(fileReportChangeRequest(report({ reporterEmail: email as string }), d)).resolves.toEqual({ filed: false, reason: 'reporter_unknown' });
    expect(d.create).not.toHaveBeenCalled();
  });

  it('does not file the same report twice inside five minutes', async () => {
    const d = deps({ findRecent: jest.fn().mockResolvedValue({ id: 'cr-0' }) });
    await expect(fileReportChangeRequest(report(), d)).resolves.toEqual({ filed: false, reason: 'duplicate', id: 'cr-0' });
    expect(d.create).not.toHaveBeenCalled();
    expect(d.findRecent).toHaveBeenCalledWith(expect.objectContaining({
      requested_by_identity: 'kalkidankin@gmail.com', domain_key: 'admissions', since: new Date(NOW.getTime() - REPORT_DEDUPE_MS),
    }));
  });

  it('never throws: a database failure is logged with its class and returned', async () => {
    const d = deps({ create: jest.fn().mockRejectedValue(new TypeError('db down')) });
    await expect(fileReportChangeRequest(report(), d)).resolves.toEqual({ filed: false, reason: 'failed' });
    expect(d.log).toHaveBeenCalledWith('error', 'report_change_request_failed', expect.objectContaining({ message: 'db down' }), 'TypeError');
  });
});

describe('mayDecideChangeRequest', () => {
  const approvers = () => ['ali@colaberry.com', 'kes@example.com'];
  it('leaves every other kind to its existing rules', async () => {
    await expect(mayDecideChangeRequest('id', 'intern@example.com', { kindOf: async () => 'change', approvers })).resolves.toEqual({ ok: true });
    await expect(mayDecideChangeRequest('id', 'intern@example.com', { kindOf: async () => 'tool', approvers })).resolves.toEqual({ ok: true });
    await expect(mayDecideChangeRequest('id', 'intern@example.com', { kindOf: async () => null, approvers })).resolves.toEqual({ ok: true });
  });
  it('lets an approver decide a report, in any letter case', async () => {
    await expect(mayDecideChangeRequest('id', ' ALI@colaberry.com', { kindOf: async () => 'report', approvers })).resolves.toEqual({ ok: true });
  });
  it('refuses anyone else on a report, including an empty identity', async () => {
    for (const who of ['admin@colaberry.com', '']) {
      await expect(mayDecideChangeRequest('id', who, { kindOf: async () => 'report', approvers })).resolves.toEqual({ ok: false, error: 'Only an approver decides a problem report.' });
    }
  });
});
