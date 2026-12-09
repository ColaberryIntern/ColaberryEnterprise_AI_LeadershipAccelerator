import { botStatus, clearBot, OfficeBotError, saveBot, savedGuildId, testBot, VAULT_CONTEXT, type BotDeps, type BotRow, type BotStore } from '../officeBotConfig';

/** WC2.0: the Discord office bot settings. Sealed token, one row, status without secrets, a 10 s one-try test. */
const TOKEN = 'fake-office-bot-secret-for-tests_' + 'x'.repeat(24) + '-wxyz'; // NOT token-shaped, so secret scanners stay quiet; matches the 50-100 char rule
const GUILD = '123456789012345678';

function memStore(): BotStore & { rows: BotRow[] } {
  const s = { rows: [] as BotRow[],
    async get() { return s.rows[0] ? { ...s.rows[0] } : null; },
    async put(r: BotRow) { s.rows = [r]; }, // the one row: id = 1 upsert
    async clear() { const had = s.rows.length > 0; s.rows = []; return had; } };
  return s;
}
const vault = (available = true) => ({
  available: () => available,
  seal: jest.fn((plain: string, ctx: typeof VAULT_CONTEXT) => ({ ciphertext: Buffer.from(plain).reverse().toString('base64'), iv: 'iv', auth_tag: 'tag',
    wrapped_data_key: 'wk', key_id: 'k1', encrypted_at: '2026-12-08T00:00:00.000Z', ...{ _ctx: ctx.accountId } })),
  open: jest.fn((rec: { ciphertext: string }) => Buffer.from(Buffer.from(rec.ciphertext, 'base64')).reverse().toString()),
});
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;
const deps = (o: Partial<BotDeps> = {}): BotDeps & { store: ReturnType<typeof memStore>; log: jest.Mock } => ({
  store: memStore(), vault: vault(), fetch: jest.fn(async (url: string) => json(200, String(url).includes('/users/@me') ? { username: 'OfficeBot' } : { name: 'Colaberry' })) as unknown as typeof fetch,
  now: () => new Date('2026-12-08T15:00:00Z'), log: jest.fn(), ...o,
} as BotDeps & { store: ReturnType<typeof memStore>; log: jest.Mock });

describe('save / status / clear', () => {
  it('WC3.3-a: saveBot with an intern role id stores it and status returns it; without one it is null; clear empties it', async () => {
    const d = deps(), ROLE = '345678901234567890';
    expect((await saveBot(TOKEN, GUILD, 'a', d, ROLE)).internRoleId).toBe(ROLE);
    expect(d.store.rows[0].internRoleId).toBe(ROLE);
    expect((await botStatus(d)).internRoleId).toBe(ROLE);
    expect((await saveBot(TOKEN, GUILD, 'a', d)).internRoleId).toBeNull();
    expect(d.store.rows).toHaveLength(1);
    await saveBot(TOKEN, GUILD, 'a', d, ROLE);
    expect((await clearBot(d)).internRoleId).toBeNull();
    expect((await botStatus(d)).internRoleId).toBeNull();
  });
  it('seals with the discord-office/bot_token context, stores no plaintext, and status shows only last 4, server and time', async () => {
    const d = deps();
    const st = await saveBot(TOKEN, GUILD, 'ali@colaberry.com', d);
    expect(st).toEqual({ saved: true, last4: 'wxyz', savedAt: '2026-12-08T15:00:00.000Z', guildId: GUILD, internRoleId: null });
    expect((d.vault.seal as jest.Mock).mock.calls[0][1]).toEqual({ accountId: 'discord-office', credentialType: 'bot_token' });
    expect(JSON.stringify(d.store.rows)).not.toContain(TOKEN);
    expect(JSON.stringify(await botStatus(d))).not.toContain(TOKEN);
  });
  it('saving the same token twice leaves one row', async () => {
    const d = deps(); await saveBot(TOKEN, GUILD, 'a', d); await saveBot(TOKEN, GUILD, 'a', d);
    expect(d.store.rows).toHaveLength(1);
  });
  it('vault unavailable → 503 VaultUnavailable and nothing stored', async () => {
    const d = deps({ vault: vault(false) });
    await expect(saveBot(TOKEN, GUILD, 'a', d)).rejects.toMatchObject({ status: 503, errorClass: 'VaultUnavailable' });
    expect(d.store.rows).toHaveLength(0);
  });
  it('nothing saved → saved:false; clear removes it', async () => {
    const d = deps();
    expect(await botStatus(d)).toEqual({ saved: false, last4: null, savedAt: null, guildId: null, internRoleId: null });
    await saveBot(TOKEN, GUILD, 'a', d);
    expect(await clearBot(d)).toEqual({ saved: false, last4: null, savedAt: null, guildId: null, internRoleId: null });
    expect(d.store.rows).toHaveLength(0);
  });
  it('savedGuildId: the saved server, null when none, null when the store fails', async () => {
    const d = deps(); expect(await savedGuildId(d.store)).toBeNull();
    await saveBot(TOKEN, GUILD, 'a', d); expect(await savedGuildId(d.store)).toBe(GUILD);
    const log = jest.fn();
    expect(await savedGuildId({ ...d.store, get: async () => { throw new Error('db'); } }, log)).toBeNull();
    expect(log).toHaveBeenCalledWith({ event: 'discord_office_bot_guild_read_failed', error_class: 'StoreReadFailed' });
    class SequelizeConnectionError extends Error { name = 'SequelizeConnectionError'; }
    expect(await savedGuildId({ ...d.store, get: async () => { throw new SequelizeConnectionError('down'); } }, log)).toBeNull();
    expect(log).toHaveBeenLastCalledWith({ event: 'discord_office_bot_guild_read_failed', error_class: 'SequelizeConnectionError' });
    expect(log).toHaveBeenCalledTimes(2);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(await savedGuildId({ ...d.store, get: async () => { throw new Error('db'); } })).toBeNull();
      const line = JSON.parse(warn.mock.calls[0][0] as string);
      expect(line).toMatchObject({ level: 'warn', service: 'backend', event: 'discord_office_bot_guild_read_failed', error_class: 'StoreReadFailed', outcome: 'failure' });
      expect(typeof line.timestamp).toBe('string');
    } finally { warn.mockRestore(); }
  });
});

describe('test connection', () => {
  it('ok: both calls carry "Bot <token>" and a signal; the names come back', async () => {
    const d = deps(); await saveBot(TOKEN, GUILD, 'a', d);
    expect(await testBot(d)).toEqual({ ok: true, botName: 'OfficeBot', guildName: 'Colaberry' });
    const calls = (d.fetch as jest.Mock).mock.calls;
    expect(calls.map((c) => c[0])).toEqual(['https://discord.com/api/v10/users/@me', `https://discord.com/api/v10/guilds/${GUILD}`]);
    for (const c of calls) { expect(c[1].headers.Authorization).toBe('Bot ' + TOKEN); expect(c[1].signal).toBeDefined(); }
  });
  it.each([[401, 'The bot token was refused.', 'AuthError'], [403, 'The bot is not in that server.', 'NotInServer'], [404, 'The bot is not in that server.', 'NotInServer'], [429, 'Discord is limiting requests. Try again in a minute.', 'RateLimitError'], [500, 'Discord answered 500.', 'UpstreamError']])(
    'Discord %i → %s, one try, logged with status and class only', async (status, msg, cls) => {
      const d = deps({ fetch: jest.fn(async () => json(status as number, {})) as unknown as typeof fetch }); await saveBot(TOKEN, GUILD, 'a', d);
      await expect(testBot(d)).rejects.toMatchObject({ message: msg, errorClass: cls, status: 502 });
      expect((d.fetch as jest.Mock).mock.calls).toHaveLength(1);
      expect(d.log).toHaveBeenCalledWith('warn', 'discord_office_bot_test_failed', { status, error_class: cls });
    });
  it('timeout: aborted at 10 s → "Discord did not answer in 10 seconds." (504), no retry', async () => {
    jest.useFakeTimers();
    try {
      const hang = jest.fn((_u: string, init: { signal: AbortSignal }) => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))));
      const d = deps({ fetch: hang as unknown as typeof fetch }); await saveBot(TOKEN, GUILD, 'a', d);
      const p = testBot(d); const caught = p.catch((e) => e);
      await jest.advanceTimersByTimeAsync(9_999); expect(hang).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      const e = await caught;
      expect(e).toBeInstanceOf(OfficeBotError); expect(e).toMatchObject({ status: 504, errorClass: 'TimeoutError', message: 'Discord did not answer in 10 seconds.' });
      expect(hang).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });
  it('network failure → 502 UpstreamUnavailable; nothing saved → 409', async () => {
    const d = deps({ fetch: jest.fn(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch });
    await expect(testBot(d)).rejects.toMatchObject({ status: 409, errorClass: 'NotSaved' });
    await saveBot(TOKEN, GUILD, 'a', d);
    await expect(testBot(d)).rejects.toMatchObject({ status: 502, errorClass: 'UpstreamUnavailable' });
  });
  it('the token never reaches a log line', async () => {
    const d = deps({ fetch: jest.fn(async () => json(401, { message: 'bad ' + TOKEN })) as unknown as typeof fetch }); await saveBot(TOKEN, GUILD, 'a', d);
    await testBot(d).catch(() => undefined);
    expect(JSON.stringify(d.log.mock.calls)).not.toContain(TOKEN);
  });
});
