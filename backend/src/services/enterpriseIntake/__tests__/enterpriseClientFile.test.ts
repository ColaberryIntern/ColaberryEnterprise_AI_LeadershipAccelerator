/**
 * EI1.1: everything we hold on one Enterprise customer, for Ali's SYNAPSE E-Intake tab.
 * The file is complete, a failing part never sinks the rest, it never carries a signed link,
 * research is written out (not linked), and reading twice gives the same file.
 */
const mockDetail = jest.fn();
const mockEmails = jest.fn();
const mockQuery = jest.fn();
const mockStaffRead = jest.fn();
const mockPortal = jest.fn();
const mockTraining = jest.fn();
const mockPlan = jest.fn();

jest.mock('../enterpriseClientDetail', () => ({ clientDetail: (...a: any[]) => mockDetail(...a) }));
jest.mock('../enterpriseIntakeSync', () => ({ emailTouches: (...a: any[]) => mockEmails(...a) }));
jest.mock('../../../models/EnterpriseIntake', () => ({ __esModule: true, default: { sequelize: { query: (...a: any[]) => mockQuery(...a) } } }));
jest.mock('../clientPlan/clientPlanActions', () => ({ clientPlanReview: (...a: any[]) => mockPlan(...a) }));
jest.mock('../../clientPortal/clientPortalReads', () => ({ staffRead: (...a: any[]) => mockStaffRead(...a) }));
jest.mock('../../../models', () => {
  const m = (name: string) => ({ name });
  return {
    ClientPortal: { findByPk: (...a: any[]) => mockPortal(...a) },
    ClientTraining: { findByPk: (...a: any[]) => mockTraining(...a) },
    ClientMilestone: m('ClientMilestone'), ClientRequest: m('ClientRequest'), ClientFile: m('ClientFile'), ClientMeeting: m('ClientMeeting'),
    ClientDecision: m('ClientDecision'), ClientIssue: m('ClientIssue'), ClientProposal: m('ClientProposal'), ClientContract: m('ClientContract'),
    ClientInvoice: m('ClientInvoice'), ClientTrainingInvite: m('ClientTrainingInvite'),
  };
});

import { clientFileFor, buildStatusOf, isUnavailable } from '../enterpriseClientFile';
import { renderClientFileText, stripSignedLinks, TEXT_CAP } from '../enterpriseClientFileText';

const FRONT = 'https://enterprise.colaberry.ai';
const intake = (over: Record<string, any> = {}): any => ({
  id: 'i-1', company: 'Middlesex Glass', email: 'jamie@middlesexglass.net', org_id: 'org-1', lead_id: 7, website: 'middlesexglass.com',
  understanding_id: 'u-1', interviewed_at: new Date('2026-12-04T15:20:00Z'), createdAt: new Date('2026-12-04T15:10:00Z'),
  researched_at: new Date('2026-12-04T15:25:00Z'), demo_started_at: new Date('2026-12-04T15:26:00Z'), demo_reason: null, demo_attempts: 1, demo_failures: 0,
  client_research: { notes: 'Their own research: Textura portal rules' }, ...over,
});
const DETAIL = {
  id: 'i-1', company: 'Middlesex Glass', fullName: 'Jamie Morse', role: 'Controller', email: 'jamie@middlesexglass.net', stage: 'Interviewed',
  service: 'Build', startTiming: 'This quarter', peopleCount: 3, hoursPerWeek: 39, hoursPerYear: 2028, createdAt: new Date('2026-12-04T15:10:00Z'),
  interviewedAt: new Date('2026-12-04T15:20:00Z'), basecampUrl: 'https://3.basecamp.com/3945211/buckets/1/todolists/2', phone: null, website: 'middlesexglass.com',
  department: 'Finance', process: 'AIA G702/G703 pay applications for 65 jobs', requiredReturn: 'Hours back', otherDeciders: null, leadId: 7, callConsent: false,
  interviewedVia: 'chat', writeup: [{ dimension: 'systems', value: 'Excel, Sage, Textura, Procore' }], transcript: [{ role: 'user', text: 'We build pay apps by hand.' }],
  research: { summary: 'Commercial glazing contractor in Tewksbury MA', news: ['Won the Lowell courthouse glazing contract'], site: 'https://middlesexglass.com/' },
  pilotOptions: [{ title: 'Pay app drafting from the schedule of values' }],
  optionsEmail: { subject: null, body: null, sentAt: null }, proposal: { subject: null, body: null, draftedAt: null, sentAt: null },
  signedAt: null, lostAt: null, lostReason: null, projectUrl: null, pricePlaceholder: '[x]',
  plan: { interviewMode: 'now', interviewScheduledFor: null, meeting: null, files: [], aliBriefSentAt: null },
  businessAccount: { id: 'org-1', name: 'Middlesex Glass', status: 'active', members: 2 },
};
const PLAN = {
  running: false, attempts: 1, project: true, notes: { kickoff: 'Start with one branch', decisions: [{ question: 'Who signs?', answer: 'The branch manager' }] },
  plan: { status: 'ready', at: '2026-12-29T18:00:00Z', version: 2, sha: 'x', stories: 21, requirements: 18, releases: 1, flags: [{ code: 'open_questions', message: '1 question is open.', details: ['Which branch first?'] }], sources: [], error_class: null, error: null, approved_by: null },
  outline: { releases: [{ key: 'r0', name: 'First pay app', goal: 'g', stories: [{ id: 'STORY-001', title: 'Draft one pay app' }] }], requirements: [] },
  published: { version: 1, stories: 5 }, storiesOnBoard: 0, pages: { state: 'current', canRebuild: false, pages: [] },
};
const row = (plain: Record<string, unknown>) => ({ get: () => plain });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockDetail.mockResolvedValue(DETAIL);
  mockEmails.mockResolvedValue([{ at: new Date('2026-12-04T16:00:00Z'), who: 'from Jamie Morse', subject: 'December parallel run', text: 'Can we start the 8th?' }]);
  mockQuery.mockResolvedValue([{ created_at: new Date('2026-12-04T17:00:00Z'), direction: 'outbound', status: 'completed', transcript: 'Hi Jamie...' }]);
  mockPortal.mockResolvedValue({ get: (k: string) => ({ enabled: false, stage: 'discover' } as any)[k] });
  mockTraining.mockResolvedValue({ get: () => 5 });
  mockPlan.mockResolvedValue(PLAN);
  mockStaffRead.mockImplementation(async (model: { name: string }) =>
    model.name === 'ClientInvoice' ? [row({ number: 'INV-1', description: 'Pilot', amount_cents: 1250000, status: 'sent', sent_on: '2026-12-05', created_at: '2026-12-05' })]
      : model.name === 'ClientMilestone' ? [row({ title: 'Parallel run', status: 'planned', due_on: '2026-12-08', created_at: '2026-12-04' })] : []);
});

describe('clientFileFor', () => {
  it('happy: every part of the file is there', async () => {
    const f = await clientFileFor(intake(), FRONT);
    expect(f.base).toEqual(DETAIL);
    expect(f.clientResearch).toEqual({ notes: 'Their own research: Textura portal rules' });
    expect(f.build.state).toBe('started');
    expect(f.emails).toEqual([{ at: '2026-12-04T16:00:00.000Z', from: 'from Jamie Morse', subject: 'December parallel run', text: 'Can we start the 8th?' }]);
    expect(f.calls).toEqual([{ at: '2026-12-04T17:00:00.000Z', direction: 'outbound', status: 'completed', transcript: 'Hi Jamie...' }]);
    const portal = f.portal as any;
    expect(portal.enabled).toBe(false);
    expect(portal.trainingSeats).toBe(5);
    expect(Object.keys(portal.sections)).toEqual(['Milestones', 'Requests', 'Files', 'Meetings', 'Decisions', 'Issues', 'Proposals', 'Contracts', 'Invoices', 'Training invites']);
    expect(portal.sections.Invoices[0]).toEqual({ title: 'INV-1 Pilot $12,500.00', status: 'sent', date: '2026-12-05T00:00:00.000Z' });
    expect(mockStaffRead.mock.calls.every((c) => c[1] === 'org-1')).toBe(true);
    expect(f.urls).toEqual({ enterprise: `${FRONT}/admin/enterprise-clients/i-1`, basecampList: DETAIL.basecampUrl, basecampProject: null, website: 'middlesexglass.com' });
    expect(f.timeline.map((t) => t.what)).toEqual(expect.arrayContaining(['Booked the demo pilot', 'AI interview finished', 'Research finished', 'Email from Jamie Morse: December parallel run', 'Call (outbound)']));
    const ats = f.timeline.map((t) => t.at);
    expect([...ats].sort()).toEqual(ats);
  });

  it('the build plan is in the file: what waits, what to check, and what was decided', async () => {
    const text = renderClientFileText(await clientFileFor(intake(), FRONT));
    for (const want of ['## Build plan', 'WAITING FOR ALI', 'version 1, 5 stories', 'Plan version 2: 21 stories, 18 requirements', 'Which branch first?', 'Who signs?: The branch manager', 'Start with one branch', 'STORY-001 Draft one pay app']) expect(text).toContain(want);
  });

  it('a plan that cannot be read never sinks the file', async () => {
    mockPlan.mockRejectedValue(Object.assign(new Error('db down'), { name: 'ConnectionError' }));
    const f = await clientFileFor(intake(), FRONT);
    expect(f.buildPlan).toEqual({ unavailable: 'ConnectionError' });
    expect(renderClientFileText(f)).toContain('(could not be read: ConnectionError)');
  });

  it('failure: one part that cannot be read is marked, logged, and the rest still builds', async () => {
    mockEmails.mockRejectedValue(Object.assign(new Error('db down'), { name: 'ConnectionError' }));
    const f = await clientFileFor(intake(), FRONT);
    expect(f.emails).toEqual({ unavailable: 'ConnectionError' });
    expect(f.base).toEqual(DETAIL);
    expect(Array.isArray(f.calls)).toBe(true);
    expect(String((console.error as jest.Mock).mock.calls[0][0])).toContain('e_intake_section_failed');
  });

  it('failure: the main record failing still answers, with the Enterprise link', async () => {
    mockDetail.mockRejectedValue(new Error('x'));
    const f = await clientFileFor(intake(), FRONT);
    expect(isUnavailable(f.base)).toBe(true);
    expect(f.urls.enterprise).toBe(`${FRONT}/admin/enterprise-clients/i-1`);
    expect(renderClientFileText(f)).toContain('could not be read');
  });

  it('boundary: no business account, no lead, no research, no emails', async () => {
    mockEmails.mockResolvedValue([]);
    const f = await clientFileFor(intake({ org_id: null, lead_id: null, client_research: null }), FRONT);
    expect(f.portal).toBeNull();
    expect(f.calls).toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockStaffRead).not.toHaveBeenCalled();
    const text = renderClientFileText(f);
    expect(text).toContain('## Client portal\nno business account yet');
    expect(text).toContain('## Emails with them\nnone');
  });

  it('never holds a signed link, and never asks the build service', async () => {
    const f = await clientFileFor(intake(), FRONT);
    expect(JSON.stringify(f)).not.toMatch(/token=|commandCenterUrl|demoUrl/);
  });

  it('emails: asks for the latest 25 by received date, not the oldest (verifier finding, EI1.1)', async () => {
    await clientFileFor(intake(), FRONT);
    expect(mockEmails).toHaveBeenCalledWith(expect.objectContaining({ id: 'i-1' }), new Date(0), 25, true);
  });

  it('a meeting shows its recap summary (recap is JSON), and a file shows its size', async () => {
    mockStaffRead.mockImplementation(async (model: { name: string }) =>
      model.name === 'ClientMeeting' ? [row({ recap: { summary: 'Agreed the December parallel run', decisions: ['Start the 8th'], actions: [] }, starts_at: '2026-12-04' }), row({ recap: null, starts_at: '2026-12-11' })]
        : model.name === 'ClientFile' ? [row({ original_name: 'SOV.xlsx', size_bytes: 52_224, direction: 'from_client', created_at: '2026-12-04' })] : []);
    const f = await clientFileFor(intake(), FRONT);
    const text = renderClientFileText(f);
    expect(text).toContain('- Meeting: Agreed the December parallel run');
    expect(text).not.toContain('[object Object]');
    expect(text).toContain('- SOV.xlsx (51 KB) (from the client)');
    expect((f.portal as any).sections.Meetings[1].title).toBe('Meeting');
  });

  it('idempotent: reading twice gives the same file', async () => {
    expect(await clientFileFor(intake(), FRONT)).toEqual(await clientFileFor(intake(), FRONT));
  });
});

describe('buildStatusOf (from stored columns only)', () => {
  it.each([
    [{ understanding_id: null, interviewed_at: null }, 'not_interviewed'],
    [{ demo_started_at: null, demo_reason: null }, 'waiting'],
    [{ demo_started_at: new Date() }, 'started'],
    [{ demo_started_at: null, demo_reason: 'daily_cap' }, 'refused'],
  ])('%j is %s', (over, state) => {
    expect(buildStatusOf(intake(over)).state).toBe(state);
  });
});

describe('renderClientFileText', () => {
  it('writes the research and pilot options out in full (rendered, not linked), in Central time', async () => {
    const text = renderClientFileText(await clientFileFor(intake(), FRONT));
    expect(text).toContain('# Middlesex Glass: Enterprise customer file');
    expect(text).toContain('Commercial glazing contractor in Tewksbury MA');
    expect(text).toContain('Won the Lowell courthouse glazing contract');
    expect(text).toContain('Pay app drafting from the schedule of values');
    expect(text).toContain('Their own research: Textura portal rules');
    expect(text).toContain('Dec 4, 2026, 9:10 AM CT');
    expect(text).toContain(`${FRONT}/admin/enterprise-clients/i-1`);
  });

  it('cuts any signed link that slipped into a field', () => {
    expect(stripSignedLinks('see https://x.test/cc?token=abc and https://ok.test/page')).toBe('see [link removed] and https://ok.test/page');
  });

  it('a signed link inside the research never reaches the Claude tab text', async () => {
    mockDetail.mockResolvedValue({ ...DETAIL, research: { summary: 'Demo at https://enterprise.colaberry.ai/cc/demo?token=SECRET123' } });
    const text = renderClientFileText(await clientFileFor(intake(), FRONT));
    expect(text).not.toContain('SECRET123');
    expect(text).toContain('[link removed]');
  });

  it('boundary: a 300 KB transcript is cut and the file stays under the cap, head first', async () => {
    mockDetail.mockResolvedValue({ ...DETAIL, transcript: 'x'.repeat(300_000) });
    const text = renderClientFileText(await clientFileFor(intake(), FRONT));
    expect(text.length).toBeLessThanOrEqual(TEXT_CAP + 80);
    expect(text).toContain('interview transcript cut at 40,000 characters');
    expect(text.startsWith('# Middlesex Glass')).toBe(true);
    expect(text).toContain('Pay app drafting from the schedule of values');
  });
});
