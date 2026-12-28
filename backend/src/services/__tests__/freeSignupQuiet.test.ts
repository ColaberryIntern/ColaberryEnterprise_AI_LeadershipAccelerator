/**
 * W46 (Ali, 2026-11-29: "skip the training emails for enterprise clients").
 * `quiet` skips the portal welcome email and the signup greetings (Reese's intro and its
 * "sent you a message" email). Without it, a new free account gets both, exactly as before.
 */
const sendPortalWelcome = jest.fn();
const runSignupWelcomes = jest.fn();

jest.mock('../../models', () => ({ Lead: { findOrCreate: jest.fn().mockResolvedValue([{ id: 1 }, true]) } }));
jest.mock('../../config/env', () => ({ env: { jwtSecret: 'test-secret', databaseUrl: 'postgres://u:p@localhost:5432/test' } }));
jest.mock('../participantService', () => ({ signParticipantJwt: () => 'jwt' }));
jest.mock('../freeAccountRegistration', () => ({
  normalizeIdentity: (i: { full_name: string; email: string }) => ({ full_name: i.full_name.trim(), email: i.email.trim().toLowerCase() }),
  resolveFreeAccount: async () => ({
    enrollment: { id: 'enr-1', full_name: 'Dana Reyes', email: 'dana@example.com', enrollment_type: 'standard', tier: 'guest', update: jest.fn() },
    disposition: 'created',
  }),
}));
jest.mock('../../modules/tenancy/tenantResolver', () => ({ resolveContextBySourceSlug: jest.fn().mockResolvedValue(null) }));
jest.mock('../../modules/tenancy/leadContextService', () => ({ ensureLeadTenantContext: jest.fn() }));
jest.mock('../consent/captureSignupConsent', () => ({ captureSignupConsent: jest.fn(), SIGNUP_CONSENT_TEXT: 'T' }));
jest.mock('../welcome/sendPortalWelcome', () => ({ sendPortalWelcome: (...a: unknown[]) => sendPortalWelcome(...a) }));
jest.mock('../signupWelcomes', () => ({ runSignupWelcomes: (...a: unknown[]) => runSignupWelcomes(...a) }));
jest.mock('../explorerGrowth/explorerProfileAtRegistration', () => ({ bridgeExplorerProfileAtRegistration: jest.fn() }));
jest.mock('../ghlService', () => ({ syncNewLeadToGhl: jest.fn(async () => undefined) }));

import { createFreeAccount } from '../freeSignupService';

const flush = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  sendPortalWelcome.mockReset();
  runSignupWelcomes.mockReset();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('createFreeAccount - quiet', () => {
  it('a normal new account gets the portal welcome and the signup greetings', async () => {
    await createFreeAccount({ full_name: 'Dana Reyes', email: 'dana@example.com', programme: 'standard' });
    await flush();
    expect(sendPortalWelcome).toHaveBeenCalledTimes(1);
    expect(runSignupWelcomes).toHaveBeenCalledWith('enr-1');
  });

  it('quiet (an Enterprise Client or their teammate) gets neither, and still gets the account', async () => {
    const out = await createFreeAccount({ full_name: 'Dana Reyes', email: 'dana@example.com', programme: 'standard', quiet: true });
    await flush();
    expect(sendPortalWelcome).not.toHaveBeenCalled();
    expect(runSignupWelcomes).not.toHaveBeenCalled();
    expect(out.enrollment.id).toBe('enr-1');
    expect(out.created).toBe(true);
  });
});

describe('createFreeAccount - crmSync (SC8.3)', () => {
  const ghl = (): jest.Mock => (jest.requireMock('../ghlService') as { syncNewLeadToGhl: jest.Mock }).syncNewLeadToGhl;
  beforeEach(() => ghl().mockClear());

  it('by default the lead is pushed to GHL with the Explorer sign-up tags, as before', async () => {
    await createFreeAccount({ full_name: 'Dana Reyes', email: 'dana@example.com', programme: 'standard' });
    await flush();
    expect(ghl()).toHaveBeenCalledTimes(1);
  });

  it('crmSync false (a card signup) skips the push and still creates the account and the lead', async () => {
    const out = await createFreeAccount({ full_name: 'Dana Reyes', email: 'dana@example.com', programme: 'standard', quiet: true, crmSync: false });
    await flush();
    expect(ghl()).not.toHaveBeenCalled();
    expect(out.enrollment.id).toBe('enr-1');
    const { Lead } = jest.requireMock('../../models') as { Lead: { findOrCreate: jest.Mock } };
    expect(Lead.findOrCreate).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'dana@example.com' } }));
  });
});
