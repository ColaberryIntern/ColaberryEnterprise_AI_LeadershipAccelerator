/**
 * SC8.3: requestMagicLink's new options (fresh, ttlMs, orgName) and ensurePortalToken's (fresh, ttlMs). All default off,
 * so every existing caller is unchanged; participantMagicLink.test.ts keeps pinning the default reuse rule.
 */
jest.spyOn(process.stdout, 'write').mockImplementation(() => true as never);

jest.mock('../../config/env', () => require('../testSupport/configMocks')
  .envModuleMock({ jwtSecret: 'test-secret', frontendUrl: 'https://enterprise.colaberry.ai' }));

jest.mock('../../models', () => ({
  __esModule: true,
  Enrollment: { findAll: jest.fn(), findOne: jest.fn() },
  Cohort: { findByPk: jest.fn().mockResolvedValue({ name: 'Test Cohort' }) },
  CommunityMember: {}, LiveSession: {}, AttendanceRecord: {}, AssignmentSubmission: {}, CommunityRoom: {},
}));
jest.mock('../../services/enterpriseIntake/enterpriseClientMembership', () => ({ enterpriseClientCompanyOf: async () => null }));

const mockSendPortalMagicLink = jest.fn();
jest.mock('../../services/emailService', () => ({ sendPortalMagicLink: (...a: unknown[]) => mockSendPortalMagicLink(...a) }));

import { Enrollment } from '../../models';
import { requestMagicLink } from '../../services/participantService';
import { ensurePortalToken, PORTAL_TOKEN_TTL_MS } from '../../services/portalToken';

const findAll = Enrollment.findAll as jest.Mock;
const HOUR = 60 * 60 * 1000;
const MIN15 = 15 * 60 * 1000;

const enrollment = (token: string | null, expiresInMs: number | null, tier = 'guest') => ({
  id: 'e-1', email: 'dana@example.com', full_name: 'Dana Reyes', cohort_id: 'c1', tier,
  portal_token: token,
  portal_token_expires_at: expiresInMs === null ? null : new Date(Date.now() + expiresInMs),
  update: jest.fn().mockResolvedValue(undefined),
});

beforeEach(() => { findAll.mockReset(); mockSendPortalMagicLink.mockReset(); });
afterAll(() => jest.restoreAllMocks());

describe('ensurePortalToken options', () => {
  it('default: a token with hours left is reused and nothing is written', async () => {
    const e = enrollment('11111111-1111-4111-8111-111111111111', 20 * HOUR);
    expect(await ensurePortalToken(e)).toEqual({ token: '11111111-1111-4111-8111-111111111111', reused: true });
    expect(e.update).not.toHaveBeenCalled();
  });

  it('fresh: mints a new token even when the old one still works, with the given lifetime', async () => {
    const e = enrollment('11111111-1111-4111-8111-111111111111', 20 * HOUR);
    const before = Date.now();
    const out = await ensurePortalToken(e, { fresh: true, ttlMs: MIN15 });
    expect(out.reused).toBe(false);
    expect(out.token).not.toBe('11111111-1111-4111-8111-111111111111');
    const written = e.update.mock.calls[0][0];
    expect(written.portal_token).toBe(out.token);
    const life = written.portal_token_expires_at.getTime() - before;
    expect(life).toBeGreaterThanOrEqual(MIN15 - 50);
    expect(life).toBeLessThanOrEqual(MIN15 + 1000);
  });

  it('a mint without ttlMs (or a nonsense ttlMs) keeps the 24 h default', async () => {
    for (const opts of [{}, { ttlMs: 0 }, { ttlMs: -5 }]) {
      const e = enrollment(null, null);
      const before = Date.now();
      await ensurePortalToken(e, opts);
      const life = e.update.mock.calls[0][0].portal_token_expires_at.getTime() - before;
      expect(Math.abs(life - PORTAL_TOKEN_TTL_MS)).toBeLessThan(1000);
    }
  });
});

describe('requestMagicLink options', () => {
  it('fresh + 15 minutes + orgName: a new 15-minute token, the enterprise email naming the business, the lifetime passed on', async () => {
    const e = enrollment('11111111-1111-4111-8111-111111111111', 20 * HOUR);
    findAll.mockResolvedValue([e]);
    const res = await requestMagicLink('dana@example.com', '/portal/client/card/5e550000-0000-4000-8000-000000000001', { fresh: true, ttlMs: MIN15, orgName: 'Reyes Builders' });
    expect(res.success).toBe(true);
    expect(mockSendPortalMagicLink).toHaveBeenCalledTimes(1);
    const sent = mockSendPortalMagicLink.mock.calls[0][0];
    expect(sent.token).not.toBe('11111111-1111-4111-8111-111111111111');
    expect(sent.token).toBe(e.update.mock.calls[0][0].portal_token);
    expect(sent.enterpriseOrgName).toBe('Reyes Builders');
    expect(sent.linkLifetimeMs).toBe(MIN15);
    expect(sent.next).toBe('/portal/client/card/5e550000-0000-4000-8000-000000000001');
  });

  it('without options nothing changes: reused token, no enterprise name, no lifetime', async () => {
    const e = enrollment('11111111-1111-4111-8111-111111111111', 20 * HOUR);
    findAll.mockResolvedValue([e]);
    await requestMagicLink('dana@example.com');
    const sent = mockSendPortalMagicLink.mock.calls[0][0];
    expect(sent.token).toBe('11111111-1111-4111-8111-111111111111');
    expect(sent.enterpriseOrgName).toBeNull();
    expect(sent).not.toHaveProperty('linkLifetimeMs');
    expect(e.update).not.toHaveBeenCalled();
  });

  it('a paying member keeps the training email even when orgName is given', async () => {
    findAll.mockResolvedValue([enrollment(null, null, 'member')]);
    await requestMagicLink('dana@example.com', undefined, { orgName: 'Reyes Builders' });
    expect(mockSendPortalMagicLink.mock.calls[0][0].enterpriseOrgName).toBeNull();
  });
});
