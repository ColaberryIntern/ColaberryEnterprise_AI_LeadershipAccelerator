/**
 * The claim under test is the one the ticket turns on: a scan WRITES last_health_check_at.
 * Every row in production had it NULL since September because nothing ever wrote it, so a test
 * that only checked the verdict would have passed against the broken code too.
 */

const findAllAccounts = jest.fn();
const findAllCredentials = jest.fn();
const getAccessToken = jest.fn();

jest.mock('../../../models', () => ({
  ChannelAccount: { findAll: (...a: unknown[]) => findAllAccounts(...a) },
  ConnectorCredential: { findAll: (...a: unknown[]) => findAllCredentials(...a) },
}));
jest.mock('../channelAccountService', () => ({
  getAccessToken: (...a: unknown[]) => getAccessToken(...a),
}));
jest.mock('../linkedInOAuth', () => ({
  LINKEDIN_USERINFO_URL: 'https://api.linkedin.com/v2/userinfo',
}));
jest.mock('../../security/secretRedaction', () => ({
  redactedJson: (o: unknown) => JSON.stringify(o),
}));

import { runChannelHealthScan, type HealthHttp } from '../channelHealthService';

const NOW = new Date('2026-12-05T18:00:00Z');

interface FakeAccount {
  id: string;
  provider: string;
  status: string;
  revoked_at: Date | null;
  update: jest.Mock;
  written: Record<string, unknown>;
}

function fakeAccount(over: Partial<Omit<FakeAccount, 'update' | 'written'>> = {}): FakeAccount {
  const a = {
    id: 'acc-linkedin',
    provider: 'linkedin_member',
    status: 'connected',
    revoked_at: null,
    written: {} as Record<string, unknown>,
    update: jest.fn(),
    ...over,
  } as FakeAccount;
  a.update = jest.fn(async (values: Record<string, unknown>) => { Object.assign(a.written, values); });
  return a;
}

const neverCalled: HealthHttp = async () => {
  throw new Error('the provider must not be asked when the stored expiry already settles it');
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => { jest.restoreAllMocks(); });

describe('the scan writes down what it found', () => {
  it('records the check on an expired token and marks it for reconnection', async () => {
    const acc = fakeAccount();
    findAllAccounts.mockResolvedValue([acc]);
    findAllCredentials.mockResolvedValue([
      { credential_type: 'access_token', token_expires_at: new Date('2026-11-16T01:50:34.228Z') },
    ]);

    const summary = await runChannelHealthScan({ now: NOW, http: neverCalled });

    expect(acc.written.last_health_check_at).toEqual(NOW);
    expect(acc.written.last_health_ok).toBe(false);
    expect(acc.written.last_health_error_class).toBe('TokenExpired');
    expect(acc.written.status).toBe('needs_reconnect');
    expect(summary).toEqual(expect.objectContaining({ checked: 1, unhealthy: 1, statusChanges: 1 }));
  });

  it('records a PASSING check too, so "nobody has looked" is distinguishable from "fine"', async () => {
    const acc = fakeAccount();
    findAllAccounts.mockResolvedValue([acc]);
    findAllCredentials.mockResolvedValue([
      { credential_type: 'access_token', token_expires_at: new Date('2027-03-01T00:00:00Z') },
    ]);
    getAccessToken.mockResolvedValue('token-value');
    const http: HealthHttp = async () => ({ status: 200 });

    const summary = await runChannelHealthScan({ now: NOW, http });

    expect(acc.written.last_health_check_at).toEqual(NOW);
    expect(acc.written.last_health_ok).toBe(true);
    expect(acc.written.last_health_error_class).toBeNull();
    expect(acc.written.status).toBeUndefined();
    expect(summary.healthy).toBe(1);
  });

  it('asks the provider with a bearer token and a timeout, and reads a 401 as the account', async () => {
    const acc = fakeAccount();
    findAllAccounts.mockResolvedValue([acc]);
    findAllCredentials.mockResolvedValue([
      { credential_type: 'access_token', token_expires_at: new Date('2027-03-01T00:00:00Z') },
    ]);
    getAccessToken.mockResolvedValue('token-value');
    const seen: Array<{ url: string; headers: Record<string, string>; timeoutMs: number }> = [];
    const http: HealthHttp = async (input) => { seen.push(input); return { status: 401 }; };

    await runChannelHealthScan({ now: NOW, http });

    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe('https://api.linkedin.com/v2/userinfo');
    expect(seen[0].headers.Authorization).toBe('Bearer token-value');
    expect(seen[0].timeoutMs).toBeGreaterThan(0);
    expect(acc.written.status).toBe('needs_reconnect');
  });
});

describe('a bad minute at the provider is not a dead account', () => {
  it('a 429 is recorded but changes no status', async () => {
    const acc = fakeAccount();
    findAllAccounts.mockResolvedValue([acc]);
    findAllCredentials.mockResolvedValue([
      { credential_type: 'access_token', token_expires_at: new Date('2027-03-01T00:00:00Z') },
    ]);
    getAccessToken.mockResolvedValue('token-value');

    await runChannelHealthScan({ now: NOW, http: async () => ({ status: 429 }) });

    expect(acc.written.last_health_error_class).toBe('RateLimitError');
    expect(acc.written.status).toBeUndefined();
  });

  it('a timeout is recorded as a timeout and changes no status', async () => {
    const acc = fakeAccount();
    findAllAccounts.mockResolvedValue([acc]);
    findAllCredentials.mockResolvedValue([
      { credential_type: 'access_token', token_expires_at: new Date('2027-03-01T00:00:00Z') },
    ]);
    getAccessToken.mockResolvedValue('token-value');
    const http: HealthHttp = async () => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      throw e;
    };

    await runChannelHealthScan({ now: NOW, http });

    expect(acc.written.last_health_error_class).toBe('TimeoutError');
    expect(acc.written.status).toBeUndefined();
  });
});

describe('one broken account does not end the scan', () => {
  it('carries on to the next account after a write failure', async () => {
    const bad = fakeAccount({ id: 'acc-bad' });
    bad.update = jest.fn(async () => { throw new Error('database said no'); });
    const good = fakeAccount({ id: 'acc-good' });
    findAllAccounts.mockResolvedValue([bad, good]);
    findAllCredentials.mockResolvedValue([
      { credential_type: 'access_token', token_expires_at: new Date('2026-11-16T01:50:34.228Z') },
    ]);

    const summary = await runChannelHealthScan({ now: NOW, http: neverCalled });

    expect(summary.checked).toBe(1);
    expect(good.written.last_health_check_at).toEqual(NOW);
  });
});

describe('running it twice leaves what running it once leaves', () => {
  it('is idempotent on an expired account', async () => {
    const acc = fakeAccount();
    findAllAccounts.mockResolvedValue([acc]);
    findAllCredentials.mockResolvedValue([
      { credential_type: 'access_token', token_expires_at: new Date('2026-11-16T01:50:34.228Z') },
    ]);

    await runChannelHealthScan({ now: NOW, http: neverCalled });
    const afterFirst = { ...acc.written };
    acc.status = afterFirst.status as string;

    await runChannelHealthScan({ now: NOW, http: neverCalled });

    expect(acc.written.last_health_check_at).toEqual(afterFirst.last_health_check_at);
    expect(acc.written.last_health_ok).toBe(false);
    expect(acc.written.last_health_error_class).toBe('TokenExpired');
    expect(acc.written.status).toBe('needs_reconnect');
  });
});
