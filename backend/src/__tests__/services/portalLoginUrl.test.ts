/**
 * getPortalLoginUrl: the admin's one-click "sign in as this person" link.
 * SC8.3a (R5_DESIGN_NOTE.md D2): sign-in links work once, so this no longer reads or writes the student's portal_token
 * (reusing it meant the admin's click spent the student's own pending link). It carries a 1-hour participant session
 * in the URL hash, as the read-only "View as" link does, for /portal/sign-in-as to store.
 */
jest.mock('../../config/env', () => ({ env: { frontendUrl: 'https://enterprise.colaberry.ai', jwtSecret: 'test-secret-not-real', databaseUrl: 'postgres://u:p@localhost:5432/never-connected' } }));
jest.mock('../../models', () => ({
  __esModule: true,
  Cohort: {}, Enrollment: { findByPk: jest.fn() }, LiveSession: {}, AttendanceRecord: {},
  AssignmentSubmission: {}, Lead: {}, CampaignLead: {}, ScheduledEmail: {},
}));

import jwt from 'jsonwebtoken';
import { Enrollment } from '../../models';
import { getPortalLoginUrl } from '../../services/acceleratorService';

const findByPk = Enrollment.findByPk as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe('getPortalLoginUrl', () => {
  it('leaves the student\'s pending link untouched and signs the admin in with a 1-hour session in the hash', async () => {
    const update = jest.fn();
    const row = { id: 'enr-1', email: 'dana@example.com', cohort_id: 'c1', portal_token: '356ae2f5-0000-4000-8000-000000000001', portal_token_expires_at: new Date(Date.now() + 86400000), update };
    findByPk.mockResolvedValue(row);

    const url = await getPortalLoginUrl('enr-1');

    expect(update).not.toHaveBeenCalled();
    expect(row.portal_token).toBe('356ae2f5-0000-4000-8000-000000000001');
    const m = /^https:\/\/enterprise\.colaberry\.ai\/portal\/sign-in-as#t=(.+)$/.exec(url ?? '');
    expect(m).not.toBeNull();
    expect(url).not.toContain('?');
    const claims = jwt.verify(m![1], 'test-secret-not-real') as { sub: string; email: string; role: string; read_only?: boolean; iat: number; exp: number };
    expect(claims).toMatchObject({ sub: 'enr-1', email: 'dana@example.com', role: 'participant' });
    expect(claims.read_only).toBeUndefined();
    expect(claims.exp - claims.iat).toBe(3600);
  });

  it('a student with no pending link: still nothing written', async () => {
    const update = jest.fn();
    findByPk.mockResolvedValue({ id: 'enr-2', email: 'x@example.com', cohort_id: null, portal_token: null, portal_token_expires_at: null, update });
    expect(await getPortalLoginUrl('enr-2')).toMatch(/\/portal\/sign-in-as#t=/);
    expect(update).not.toHaveBeenCalled();
  });

  it('returns null when the enrollment does not exist', async () => {
    findByPk.mockResolvedValue(null);
    expect(await getPortalLoginUrl('missing')).toBeNull();
  });
});
