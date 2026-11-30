// AO10.3b Zendesk OAuth: the read-scope access token is renewed before it expires, one renewal at a time, every
// rotated refresh token is stored before it is used, the vault beats the env seed, OAuth wins over an API token, and
// every failure is a named SourceError. Nothing secret reaches a log line.
const mockQuery = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

import { makeZendeskOAuth, vaultStore, type RefreshTokenStore } from '../zendeskOAuth';
import { zendeskConfig, zendeskGet } from '../zendeskClient';

const res = (body: unknown, status = 200) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as unknown as Response;
const memStore = (initial?: string) => {
  const s = { value: initial, saves: [] as string[] };
  const store: RefreshTokenStore = { load: async () => s.value, save: async (t) => { s.saves.push(t); s.value = t; } };
  return { s, store };
};
const grant = (n: number, expires_in = 1800) => res({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in, token_type: 'bearer', scope: 'read' });

beforeEach(() => mockQuery.mockReset());

describe('AO10.3b renewal', () => {
  it('renews with the stored refresh token and read scope, saves the rotated one, then reuses the access token until a minute before expiry', async () => {
    let clock = 1_000_000;
    const { s, store } = memStore('refresh-0');
    const bodies: Record<string, unknown>[] = [];
    let n = 0;
    const f = jest.fn(async (url: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); expect(url).toBe('https://acme.zendesk.com/oauth/tokens'); return grant(++n); }) as unknown as typeof fetch;
    const o = makeZendeskOAuth('acme', 'client', 'shh', store, () => clock);
    expect(await o.accessToken(f)).toBe('access-1');
    expect(bodies[0]).toEqual({ grant_type: 'refresh_token', refresh_token: 'refresh-0', client_id: 'client', client_secret: 'shh', scope: 'read' });
    expect(s.saves).toEqual(['refresh-1']);
    clock += 1800_000 - 61_000;
    expect(await o.accessToken(f)).toBe('access-1');
    clock += 2_000;
    expect(await o.accessToken(f)).toBe('access-2');
    expect(bodies[1].refresh_token).toBe('refresh-1');
    expect(s.saves).toEqual(['refresh-1', 'refresh-2']);
  });

  it('concurrent reads share ONE renewal, so the same refresh token is never spent twice', async () => {
    const { store } = memStore('refresh-0');
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const f = jest.fn(async () => { await gate; return grant(1); }) as unknown as typeof fetch;
    const o = makeZendeskOAuth('acme', 'client', 'shh', store);
    const all = Promise.all([o.accessToken(f), o.accessToken(f), o.accessToken(f)]);
    release();
    expect(await all).toEqual(['access-1', 'access-1', 'access-1']);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('invalidate (after a 401) forces the next read to renew', async () => {
    const { store } = memStore('refresh-0');
    let n = 0;
    const f = jest.fn(async () => grant(++n)) as unknown as typeof fetch;
    const o = makeZendeskOAuth('acme', 'client', 'shh', store);
    await o.accessToken(f);
    o.invalidate();
    expect(await o.accessToken(f)).toBe('access-2');
  });

  it('failures are named: no token, refused (re-approve), rate limit, not JSON, no access token, timeout; a failed renewal is not cached', async () => {
    const o = (store: RefreshTokenStore) => makeZendeskOAuth('acme', 'client', 'shh', store);
    await expect(o(memStore().store).accessToken(jest.fn() as unknown as typeof fetch)).rejects.toMatchObject({ error_class: 'AuthError' });
    for (const [status, cls] of [[400, 'AuthError'], [401, 'AuthError'], [429, 'UpstreamUnavailable'], [503, 'UpstreamUnavailable'], [302, 'ContractViolation']] as const) {
      await expect(o(memStore('r').store).accessToken(jest.fn(async () => res({ error: 'invalid_grant' }, status)) as unknown as typeof fetch)).rejects.toMatchObject({ error_class: cls });
    }
    await expect(o(memStore('r').store).accessToken(jest.fn(async () => res({ refresh_token: 'x' })) as unknown as typeof fetch)).rejects.toMatchObject({ error_class: 'ContractViolation' });
    const notJson = { status: 200, ok: true, json: async () => { throw new SyntaxError('x'); } } as unknown as Response;
    await expect(o(memStore('r').store).accessToken(jest.fn(async () => notJson) as unknown as typeof fetch)).rejects.toMatchObject({ error_class: 'ContractViolation' });
    const hang = jest.fn(async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }) as unknown as typeof fetch;
    const flaky = o(memStore('r').store);
    await expect(flaky.accessToken(hang)).rejects.toMatchObject({ error_class: 'TimeoutError' });
    expect(await flaky.accessToken(jest.fn(async () => grant(7)) as unknown as typeof fetch)).toBe('access-7');
  });

  it('a failed vault write is logged without the token and the read still succeeds', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const store: RefreshTokenStore = { load: async () => 'refresh-0', save: async () => { throw new Error('db down'); } };
    const o = makeZendeskOAuth('acme', 'client', 'shh', store);
    expect(await o.accessToken(jest.fn(async () => grant(1)) as unknown as typeof fetch)).toBe('access-1');
    const line = String(err.mock.calls[0][0]);
    expect(JSON.parse(line)).toMatchObject({ event: 'admissions_ops_zendesk_vault_write_failed' });
    expect(line).not.toContain('refresh-1');
    expect(line).not.toContain('shh');
    err.mockRestore();
  });

  it('an unchanged refresh token is not re-saved; a missing expires_in falls back to 30 minutes', async () => {
    let clock = 0;
    const { s, store } = memStore('same');
    const f = jest.fn(async () => res({ access_token: 'a', refresh_token: 'same' })) as unknown as typeof fetch;
    const o = makeZendeskOAuth('acme', 'client', 'shh', store, () => clock);
    await o.accessToken(f);
    expect(s.saves).toEqual([]);
    clock = 1800_000 - 61_000;
    await o.accessToken(f);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('AO10.3b vault', () => {
  it('the vault beats the env seed; an empty vault or a failed read falls back to the seed', async () => {
    mockQuery.mockResolvedValueOnce([{ refresh_token: 'from-vault' }]);
    expect(await vaultStore('seed').load()).toBe('from-vault');
    mockQuery.mockResolvedValueOnce([]);
    expect(await vaultStore('seed').load()).toBe('seed');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockQuery.mockRejectedValueOnce(new Error('db down'));
    expect(await vaultStore('seed').load()).toBe('seed');
    warn.mockRestore();
  });
  it('save upserts the zendesk row (idempotent) with the token as a bound value, never in the SQL text', async () => {
    mockQuery.mockResolvedValue([]);
    await vaultStore().save('tok-1');
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toContain('ON CONFLICT (provider) DO UPDATE');
    expect(sql).not.toContain('tok-1');
    expect(opts.replacements).toEqual({ provider: 'zendesk', token: 'tok-1' });
  });
});

describe('AO10.3b configuration and the client', () => {
  const env = { ZENDESK_SUBDOMAIN: 'acme', ZENDESK_CLIENT_ID: 'client', ZENDESK_CLIENT_SECRET: 'shh', ZENDESK_REFRESH_TOKEN: ' seed ', ZENDESK_EMAIL: 'a@example.test', ZENDESK_API_TOKEN: 't' };
  it('OAuth wins when both sign-ins are set; the seed is passed trimmed; half an OAuth pair falls back to the token; neither is not connected', () => {
    const factory = jest.fn(() => ({ accessToken: async () => 'x', invalidate: () => undefined }));
    const c = zendeskConfig(env, factory);
    expect(c && 'oauth' in c && c.oauth).toBeTruthy();
    expect(factory).toHaveBeenCalledWith('acme', 'client', 'shh', 'seed');
    expect(zendeskConfig({ ...env, ZENDESK_CLIENT_SECRET: '' }, factory)).toEqual({ subdomain: 'acme', email: 'a@example.test', token: 't' });
    expect(zendeskConfig({ ZENDESK_SUBDOMAIN: 'acme', ZENDESK_CLIENT_ID: 'client' }, factory)).toBeNull();
    expect(zendeskConfig({ ...env, ZENDESK_SUBDOMAIN: 'evil.com/x?' }, factory)).toBeNull();
  });
  it('sends the access token as a Bearer header (never in the URL), and a 401 drops it so the next read renews', async () => {
    const invalidate = jest.fn();
    const cfg = { subdomain: 'acme', oauth: { accessToken: async () => 'access-9', invalidate } };
    const calls: Array<{ url: string; auth: string; method: string }> = [];
    const f = jest.fn(async (url: string, init: RequestInit) => { calls.push({ url, auth: String((init.headers as Record<string, string>).Authorization), method: String(init.method) }); return res({ ok: 1 }); }) as unknown as typeof fetch;
    await zendeskGet(cfg, '/api/v2/users/me.json', f);
    expect(calls[0]).toEqual({ url: 'https://acme.zendesk.com/api/v2/users/me.json', auth: 'Bearer access-9', method: 'GET' });
    await expect(zendeskGet(cfg, '/api/v2/users/me.json', jest.fn(async () => res({}, 401)) as unknown as typeof fetch)).rejects.toMatchObject({ error_class: 'AuthError' });
    expect(invalidate).toHaveBeenCalledTimes(1);
    await expect(zendeskGet(cfg, '/api/v2/users/me.json', jest.fn(async () => res({}, 403)) as unknown as typeof fetch)).rejects.toMatchObject({ error_class: 'AuthError' });
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
  it('a renewal failure surfaces as its own class before any GET is sent', async () => {
    const cfg = { subdomain: 'acme', oauth: { accessToken: async () => { throw Object.assign(new Error('x'), { error_class: 'AuthError' }); }, invalidate: () => undefined } };
    const f = jest.fn() as unknown as typeof fetch;
    await expect(zendeskGet(cfg, '/api/v2/users/me.json', f)).rejects.toMatchObject({ error_class: 'AuthError' });
    expect(f).not.toHaveBeenCalled();
  });
});
