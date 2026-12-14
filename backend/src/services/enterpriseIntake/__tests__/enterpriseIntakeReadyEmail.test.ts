/**
 * W50.2: the client is told once, by email, when their demo is ready.
 * The email carries a sign-in link to their account, never the 12-hour Command Center or demo link.
 */
const mockUpdate = jest.fn();
const mockFindAll = jest.fn();
const mockView = jest.fn();
const mockSend = jest.fn();
const mockOrg = jest.fn();
const mockEnr = jest.fn();

jest.mock('../../../config/env', () => ({ env: { frontendUrl: 'https://enterprise.colaberry.ai' } }));
jest.mock('../../../models/EnterpriseIntake', () => ({
  __esModule: true,
  default: { update: (...a: any[]) => mockUpdate(...a), findAll: (...a: any[]) => mockFindAll(...a) },
}));
jest.mock('../../../models/Organization', () => ({ __esModule: true, default: { findByPk: (id: string) => mockOrg(id) } }));
jest.mock('../../../models/Enrollment', () => ({ __esModule: true, default: { findByPk: (id: string) => mockEnr(id) } }));
jest.mock('../enterpriseIntakeDemo', () => ({ clientDemoView: (i: any) => mockView(i) }));
jest.mock('../enterpriseIntakeEmails', () => ({ sendDemoReady: (d: any) => mockSend(d) }));
jest.mock('../../automatedSendStop', () =>
  require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { MAX_READY_ATTEMPTS, TOKEN_TTL_MS, notifyReadyOne, signInLinkFor, syncDemoReadyEmails } from '../enterpriseIntakeReadyEmail';
import { AutomatedSendBlockedErrorDouble, ON, UNREADABLE, stopDouble } from '../../__tests__/helpers/automatedSendStopDouble';

const NOW = new Date('2026-12-09T18:00:00Z');
const ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const READY = { state: 'ready', commandCenterUrl: 'https://cc/x?sig=1', demoUrl: 'https://demo/x?sig=1', linkExpiresAt: 'x' };

function intake(over: Record<string, any> = {}): any {
  return {
    id: ID, email: 'pat@acme.com', full_name: 'Pat Doe', company: 'Acme', org_id: 'org-1',
    demo_started_at: new Date('2026-12-09T17:30:00Z'), demo_ready_email_sent_at: null, demo_ready_email_attempts: 0, lost_at: null, ...over,
  };
}

let enrollment: any;

beforeEach(() => {
  jest.clearAllMocks();
  mockUpdate.mockResolvedValue([1]);
  mockSend.mockResolvedValue(undefined);
  mockView.mockResolvedValue(READY);
  mockOrg.mockResolvedValue({ owner_enrollment_id: 'enr-1' });
  enrollment = { portal_token: null, portal_token_expires_at: null, update: jest.fn().mockResolvedValue(undefined) };
  mockEnr.mockResolvedValue(enrollment);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('notifyReadyOne', () => {
  it('ready: claims, then emails a sign-in link (never the Command Center or demo link), once', async () => {
    expect(await notifyReadyOne(intake(), NOW)).toBe('sent');
    expect(mockUpdate).toHaveBeenCalledWith(
      { demo_ready_email_sent_at: NOW, demo_ready_email_attempts: 1 },
      { where: { id: ID, demo_ready_email_sent_at: null, demo_ready_email_attempts: 0 } },
    );
    const sent = mockSend.mock.calls[0][0];
    expect(sent).toMatchObject({ to: 'pat@acme.com', fullName: 'Pat Doe', company: 'Acme' });
    expect(sent).not.toHaveProperty('hasDemo');
    expect(sent.signInLink).toMatch(/^https:\/\/enterprise\.colaberry\.ai\/portal\/verify\?token=[0-9a-f-]{36}&next=%2Fportal%2Fclient$/);
    expect(JSON.stringify(sent)).not.toContain('sig=1');
  });

  it('not ready yet: nothing claimed, nothing sent, so the next sweep looks again', async () => {
    for (const state of ['building', 'planning', 'waiting', 'failed', 'unknown']) {
      mockView.mockResolvedValueOnce({ state });
      expect(await notifyReadyOne(intake(), NOW)).toBe('not_ready');
    }
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('not due: already sent, no business account, lost, no build, too old, or out of attempts', async () => {
    const cases = [
      { demo_ready_email_sent_at: NOW }, { org_id: null }, { lost_at: NOW }, { demo_started_at: null },
      { demo_started_at: new Date('2026-12-01T17:00:00Z') }, { demo_ready_email_attempts: MAX_READY_ATTEMPTS },
    ];
    for (const c of cases) expect(await notifyReadyOne(intake(c), NOW)).toBe('not_due');
    expect(mockView).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('a claim lost to another sweep sends nothing', async () => {
    mockUpdate.mockResolvedValueOnce([0]);
    expect(await notifyReadyOne(intake(), NOW)).toBe('claimed_elsewhere');
    expect(mockSend).not.toHaveBeenCalled();
  });

  // The email is about the demo only (Ali, 2026-12-10): no demo yet means no email, and no claim.
  it('built but no demo yet: waits, claims nothing, sends nothing', async () => {
    mockView.mockResolvedValueOnce({ ...READY, demoUrl: null });
    expect(await notifyReadyOne(intake(), NOW)).toBe('not_ready');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('a failed send releases the claim (the attempt stays counted) and dead-letters on the last attempt', async () => {
    mockSend.mockRejectedValueOnce(Object.assign(new Error('kill switch'), { error_class: 'UpstreamUnavailable' }));
    expect(await notifyReadyOne(intake(), NOW)).toBe('failed');
    expect(mockUpdate).toHaveBeenLastCalledWith({ demo_ready_email_sent_at: null }, { where: { id: ID } });

    mockSend.mockRejectedValueOnce(new Error('smtp down'));
    await notifyReadyOne(intake({ demo_ready_email_attempts: MAX_READY_ATTEMPTS - 1 }), NOW);
    const lines = (console.error as jest.Mock).mock.calls.map((c) => JSON.parse(c[0]));
    expect(lines.at(-1)).toMatchObject({ event: 'enterprise_intake_dead_letter', context: { step: 'demo_ready_email' } });
  });

  it('no owner enrollment: claimed and dead-lettered, never sent', async () => {
    mockOrg.mockResolvedValueOnce({ owner_enrollment_id: null });
    expect(await notifyReadyOne(intake(), NOW)).toBe('no_sign_in');
    expect(mockSend).not.toHaveBeenCalled();
  });
});

describe('stop guard (kill switch)', () => {
  beforeEach(() => stopDouble.reset());
  afterEach(() => stopDouble.reset());

  it.each([['flag on', ON], ['unreadable', UNREADABLE]])('stop A, %s: held before the claim, so no attempt is spent and nothing is sent', async (_l, v) => {
    stopDouble.always(v);
    expect(await notifyReadyOne(intake(), NOW)).toBe('held');
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
    expect(stopDouble.calls).toEqual(['enterprise_demo_ready']);
  });

  it('stop B after the claim: releases the claim AND gives the attempt back (a stop is never a failure or a dead letter)', async () => {
    mockSend.mockRejectedValueOnce(new AutomatedSendBlockedErrorDouble('enterprise_demo_ready', 'flag_on'));
    expect(await notifyReadyOne(intake({ demo_ready_email_attempts: MAX_READY_ATTEMPTS - 1 }), NOW)).toBe('held');
    expect(mockUpdate).toHaveBeenLastCalledWith(
      { demo_ready_email_sent_at: null, demo_ready_email_attempts: MAX_READY_ATTEMPTS - 1 },
      { where: { id: ID } },
    );
    const logged = (console.error as jest.Mock).mock.calls.map((c) => String(c[0]));
    expect(logged.some((l) => l.includes('enterprise_intake_dead_letter'))).toBe(false);
  });
});

describe('signInLinkFor', () => {
  it('reuses a live token with at least 7 days left, so the welcome link keeps working', async () => {
    enrollment.portal_token = '11111111-2222-3333-4444-555555555555';
    enrollment.portal_token_expires_at = new Date(NOW.getTime() + TOKEN_TTL_MS + 60_000);
    expect(await signInLinkFor('org-1', NOW)).toContain('token=11111111-2222-3333-4444-555555555555');
    expect(enrollment.update).not.toHaveBeenCalled();
  });

  it('mints a fresh 7-day token when the old one is short-lived or missing', async () => {
    enrollment.portal_token = 'old';
    enrollment.portal_token_expires_at = new Date(NOW.getTime() + 60 * 60 * 1000);
    const link = await signInLinkFor('org-1', NOW);
    expect(link).not.toContain('token=old');
    expect(enrollment.update).toHaveBeenCalledWith({ portal_token: expect.any(String), portal_token_expires_at: new Date(NOW.getTime() + TOKEN_TTL_MS) });
  });
});

describe('syncDemoReadyEmails', () => {
  it('sends the ready ones, waits on the rest, and a lookup error never stops the sweep', async () => {
    mockFindAll.mockResolvedValueOnce([intake({ id: 'a' }), intake({ id: 'b' }), intake({ id: 'c' })]);
    mockView.mockResolvedValueOnce({ state: 'building' }).mockRejectedValueOnce(new Error('architect down')).mockResolvedValueOnce(READY);
    expect(await syncDemoReadyEmails(10, NOW)).toEqual({ sent: 1, failed: 1, waiting: 1 });
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('asks only for recent builds with a business account, never emailed, attempts left, not lost', async () => {
    mockFindAll.mockResolvedValueOnce([]);
    await syncDemoReadyEmails(10, NOW);
    const where = mockFindAll.mock.calls[0][0].where;
    expect(where).toMatchObject({ demo_ready_email_sent_at: null, lost_at: null });
    expect(Object.keys(where).sort()).toEqual(['demo_ready_email_attempts', 'demo_ready_email_sent_at', 'demo_started_at', 'lost_at', 'org_id']);
  });
});
