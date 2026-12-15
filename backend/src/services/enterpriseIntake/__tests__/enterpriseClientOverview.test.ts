/** W45: the Enterprise Client's dashboard - their details, steps, meeting, Command Center and demo. */
const mockFindOne = jest.fn();
const mockView = jest.fn();
jest.mock('../../../models/EnterpriseIntake', () => ({ __esModule: true, default: { findOne: (...a: any[]) => mockFindOne(...a) } }));
jest.mock('../enterpriseIntakeDemo', () => ({ clientDemoView: (...a: any[]) => mockView(...a) }));

import fs from 'fs';
import path from 'path';
import { clientOverviewForOrg, stepsFor } from '../enterpriseClientOverview';

const NOW = new Date('2026-11-30T15:00:00Z');
const intake = (over: Record<string, any> = {}): any => ({
  id: 'i-1', company: 'Brightline Freight', full_name: 'Dana Reyes', role: 'COO', process: 'Dispatchers re-key orders.',
  people_count: 4, hours_per_week: '20.0', start_timing: 'This quarter', createdAt: new Date('2026-11-29T23:53:00Z'),
  interviewed_at: null, meeting_start: null, meeting_link: null, options_email_sent_at: null, proposal_sent_at: null, signed_at: null,
  research: { summary: 'INTERNAL research' }, pilot_options: [{ title: 'INTERNAL draft option' }], demo_reason: 'off', ...over,
});
const view = (state: string, over: Record<string, any> = {}) =>
  ({ state, message: 'admin words', commandCenterUrl: null, demoUrl: null, linkExpiresAt: null, ...over });
const ready = { state: 'ready' as const, message: '', commandCenterUrl: 'https://x/cc/', demoUrl: 'https://x/cc/demo/', videoUrl: null, linkExpiresAt: null };
const notReady = { state: 'building' as const, message: '', commandCenterUrl: null, demoUrl: null, videoUrl: null, linkExpiresAt: null };
const states = (s: ReturnType<typeof stepsFor>) => Object.fromEntries(s.map((x) => [x.key, x.state]));

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('stepsFor', () => {
  it('just booked: the interview is what to do now, everything after waits', () => {
    expect(states(stepsFor(intake(), { ...notReady, state: 'waiting' } as any, NOW))).toEqual({
      booked: 'done', interview: 'current', build: 'next', meeting: 'next', options: 'next', proposal: 'next',
    });
  });

  it('interviewed: the build is current', () => {
    expect(states(stepsFor(intake({ interviewed_at: NOW }), notReady, NOW)).build).toBe('current');
  });

  it('a meeting booked for later is not current while the build is still going', () => {
    const s = stepsFor(intake({ interviewed_at: NOW, meeting_start: new Date('2026-12-02T16:00:00Z') }), notReady, NOW);
    expect(states(s)).toMatchObject({ build: 'current', meeting: 'next' });
    expect(s.find((x) => x.key === 'meeting')!.at).toBe('2026-12-02T16:00:00.000Z');
  });

  it('demo ready and meeting ahead: the meeting is current', () => {
    expect(states(stepsFor(intake({ interviewed_at: NOW, meeting_start: new Date('2026-12-02T16:00:00Z') }), ready, NOW)).meeting).toBe('current');
  });

  it('a meeting in the past is done; options and proposal follow their sent dates; signed reads as signed', () => {
    const s = stepsFor(intake({ interviewed_at: NOW, meeting_start: new Date('2026-11-30T14:00:00Z'), options_email_sent_at: NOW, signed_at: NOW }), ready, NOW);
    expect(states(s)).toEqual({ booked: 'done', interview: 'done', build: 'done', meeting: 'done', options: 'done', proposal: 'done' });
    expect(s.find((x) => x.key === 'proposal')!.label).toBe('Pilot signed');
  });
});

describe('clientOverviewForOrg', () => {
  it('reads only the newest intake linked to this org', async () => {
    mockFindOne.mockResolvedValue(null);
    expect(await clientOverviewForOrg('org-A', NOW)).toBeNull();
    expect(mockFindOne).toHaveBeenCalledWith({ where: { org_id: 'org-A' }, order: [['created_at', 'DESC']] });
  });

  it('their details, the yearly hours, and the demo link when ready (never the Command Center)', async () => {
    mockFindOne.mockResolvedValue(intake({ interviewed_at: NOW }));
    mockView.mockResolvedValue(view('ready', { commandCenterUrl: 'https://x/cc/', demoUrl: 'https://x/cc/demo/' }));
    const o = (await clientOverviewForOrg('org-A', NOW))!;
    expect(o.client).toEqual({ company: 'Brightline Freight', name: 'Dana Reyes', role: 'COO', process: 'Dispatchers re-key orders.', people: 4, hoursPerWeek: 20, hoursPerYear: 1040, startTiming: 'This quarter' });
    expect(o.demo).toMatchObject({ state: 'ready', commandCenterUrl: null, demoUrl: 'https://x/cc/demo/' });
    expect(o.meeting).toBeNull();
  });

  it('never carries internal research, draft options or refusal reasons', async () => {
    mockFindOne.mockResolvedValue(intake({ interviewed_at: NOW }));
    mockView.mockResolvedValue(view('refused'));
    const text = JSON.stringify(await clientOverviewForOrg('org-A', NOW));
    for (const leak of ['INTERNAL', 'admin words', 'demo_reason', '"off"']) expect(text).not.toContain(leak);
  });

  it('their own meeting, with its link', async () => {
    mockFindOne.mockResolvedValue(intake({ meeting_start: new Date('2026-12-02T16:00:00Z'), meeting_link: 'https://meet.example/abc' }));
    mockView.mockResolvedValue(view('no_interview'));
    expect((await clientOverviewForOrg('org-A', NOW))!.meeting).toEqual({ start: '2026-12-02T16:00:00.000Z', link: 'https://meet.example/abc' });
  });

  it('a failure answers null and logs its class, never throws', async () => {
    mockFindOne.mockRejectedValue(Object.assign(new Error('db'), { name: 'ConnectionError' }));
    expect(await clientOverviewForOrg('org-A', NOW)).toBeNull();
    expect(String((console.error as jest.Mock).mock.calls[0][0])).toContain('ConnectionError');
  });

  it('the route is behind the session and org-manager guards', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../routes/participantRoutes.ts'), 'utf8');
    expect(src).toContain("router.get('/api/portal/org/client-overview', requireParticipant, requireOrgManager, handleOrgClientOverview);");
  });
});
