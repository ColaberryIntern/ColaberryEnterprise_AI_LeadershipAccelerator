/**
 * SC8.3a (R5_DESIGN_NOTE.md D2, Ali M5 Q4 A): a sign-in link works ONCE. verifyMagicLink spends the token with one
 * conditional update and signs in only when exactly one row changed. The models are mocked here; the real UPDATE
 * against Postgres (first use, second use, two at once, expiry edges) is participantSingleUse.integration.test.ts.
 */
const mockFindOne = jest.fn();
const mockUpdate = jest.fn();
jest.mock('../../models', () => ({
  Enrollment: { findOne: (...a: unknown[]) => mockFindOne(...a), update: (...a: unknown[]) => mockUpdate(...a) },
  Cohort: {}, LiveSession: {}, AttendanceRecord: {}, AssignmentSubmission: {}, CommunityRoom: {}, CommunityMember: {},
}));
jest.mock('../emailService', () => ({ sendPortalMagicLink: jest.fn() }));
jest.mock('../reese/reeseWelcomeService', () => ({ maybeSendWelcomes: jest.fn().mockResolvedValue(undefined) }));

import jwt from 'jsonwebtoken';
import { Op } from 'sequelize';
import { env } from '../../config/env';
import { signParticipantJwt, verifyMagicLink } from '../participantService';

const TOKEN = '356ae2f5-0000-4000-8000-000000000001';
const ROW = { id: 'e1', email: 'dana@example.com', cohort_id: null, full_name: 'Dana Reyes', company: 'Reyes Builders', title: 'Owner' };

beforeEach(() => {
  mockFindOne.mockReset().mockResolvedValue(ROW);
  mockUpdate.mockReset().mockResolvedValue([1]);
});

describe('verifyMagicLink spends the link', () => {
  it('first use: clears the token and its expiry with a conditional update, then signs in', async () => {
    const out = await verifyMagicLink(TOKEN);
    expect(out?.enrollment).toMatchObject({ id: 'e1', email: 'dana@example.com' });
    expect((jwt.verify(out!.jwt, env.jwtSecret) as { sub: string }).sub).toBe('e1');
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    const [values, opts] = mockUpdate.mock.calls[0];
    expect(values).toEqual({ portal_token: null, portal_token_expires_at: null });
    expect(opts.where).toMatchObject({ id: 'e1', portal_token: TOKEN });
    expect(opts.where.portal_token_expires_at[Op.gt]).toBeInstanceOf(Date);
  });

  it('the update changed no row (a second use won the race, or it was just spent): no session', async () => {
    mockUpdate.mockResolvedValue([0]);
    await expect(verifyMagicLink(TOKEN)).resolves.toBeNull();
  });

  it('a used or expired link finds no row: no session, nothing written', async () => {
    mockFindOne.mockResolvedValue(null);
    await expect(verifyMagicLink(TOKEN)).resolves.toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('the lookup still requires an active enrollment and an unexpired token', async () => {
    await verifyMagicLink(TOKEN);
    const where = mockFindOne.mock.calls[0][0].where;
    expect(where).toMatchObject({ portal_token: TOKEN, status: 'active' });
    expect(where.portal_token_expires_at[Op.gt]).toBeInstanceOf(Date);
  });
});

describe('signParticipantJwt lifetime', () => {
  const life = (t: string) => { const d = jwt.decode(t) as { iat: number; exp: number }; return d.exp - d.iat; };
  it('7 days by default (every existing caller), 1 hour when asked (the admin one-click)', () => {
    expect(life(signParticipantJwt(ROW))).toBe(7 * 24 * 3600);
    expect(life(signParticipantJwt(ROW, { expiresIn: '1h' }))).toBe(3600);
  });
});
