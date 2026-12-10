import type { SealedCredential, CredentialContext } from '../security/credentialVault';

/**
 * The Work Connect office's Discord bot settings (WC2.0, CC-20261205-sch1). Owner only (the route checks).
 *
 *   save(token, guildId, by)  seals the token (credentialVault, context discord-office / bot_token) and upserts the ONE row
 *                             (id = 1): the same token twice is still one row. Vault unavailable → OfficeBotError 503 and
 *                             nothing is stored.
 *   status()                  { saved, last4, savedAt, guildId }: never the token, never the sealed columns.
 *   clear()                   deletes the row (the R2 kill switch).
 *   test()                    one try, no retry (the owner presses again): GET /users/@me, then /guilds/<id>, each with
 *                             `Authorization: Bot <token>` and a 10 s abort. 401 → refused, 403/404 → not in that server, 429 → RateLimitError,
 *                             timeout → no answer in 10 s, anything else → Discord error with its status.
 * The token is opened only inside test() and is never logged: log lines carry an event, a status code and an error_class.
 */
export const DISCORD_API = 'https://discord.com/api/v10';
export const TEST_TIMEOUT_MS = 10_000;
export const VAULT_CONTEXT: CredentialContext = { accountId: 'discord-office', credentialType: 'bot_token' };

export class OfficeBotError extends Error {
  constructor(message: string, readonly status: number, readonly errorClass: string) { super(message); this.name = 'OfficeBotError'; }
}

export interface BotRow extends SealedCredential { last4: string; guildId: string; savedAt: Date; savedBy: string; internRoleId?: string | null }
export interface BotStore { get(): Promise<BotRow | null>; put(row: BotRow): Promise<void>; clear(): Promise<boolean> }
export interface Vault { available(): boolean; seal(plain: string, ctx: CredentialContext): SealedCredential; open(rec: SealedCredential, ctx: CredentialContext): string }
export interface BotDeps {
  store: BotStore;
  vault: Vault;
  fetch: typeof fetch;
  now?(): Date;
  timeoutMs?: number;
  log?(level: 'info' | 'warn' | 'error', event: string, fields: { status?: number; error_class?: string }): void;
}
export interface BotStatus { saved: boolean; last4: string | null; savedAt: string | null; guildId: string | null; internRoleId: string | null }
export interface BotTest { ok: true; botName: string; guildName: string }

/** WC3.3-a: internRoleId is optional; a save without it stores null (room audiences stay as seeded). */
export async function saveBot(token: string, guildId: string, by: string, deps: BotDeps, internRoleId: string | null = null): Promise<BotStatus> {
  if (!deps.vault.available()) throw new OfficeBotError('The credential vault is unavailable, so nothing was saved.', 503, 'VaultUnavailable');
  const sealed = deps.vault.seal(token, VAULT_CONTEXT);
  await deps.store.put({ ...sealed, last4: token.slice(-4), guildId, savedAt: (deps.now ?? (() => new Date()))(), savedBy: by, internRoleId });
  deps.log?.('info', 'discord_office_bot_saved', {});
  return botStatus(deps);
}

export async function botStatus(deps: Pick<BotDeps, 'store'>): Promise<BotStatus> {
  const row = await deps.store.get();
  return row ? { saved: true, last4: row.last4, savedAt: row.savedAt.toISOString(), guildId: row.guildId, internRoleId: row.internRoleId ?? null }
    : { saved: false, last4: null, savedAt: null, guildId: null, internRoleId: null };
}

export async function clearBot(deps: BotDeps): Promise<BotStatus> {
  await deps.store.clear();
  deps.log?.('info', 'discord_office_bot_cleared', {});
  return { saved: false, last4: null, savedAt: null, guildId: null, internRoleId: null };
}

async function discordGet<T>(path: string, token: string, deps: BotDeps): Promise<T> {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? TEST_TIMEOUT_MS);
  let r: Response;
  try {
    r = await deps.fetch(DISCORD_API + path, { headers: { Authorization: 'Bot ' + token }, signal: ctl.signal });
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === 'AbortError' || name === 'TimeoutError') { deps.log?.('warn', 'discord_office_bot_test_failed', { error_class: 'TimeoutError' }); throw new OfficeBotError('Discord did not answer in 10 seconds.', 504, 'TimeoutError'); }
    deps.log?.('warn', 'discord_office_bot_test_failed', { error_class: 'UpstreamUnavailable' });
    throw new OfficeBotError('Discord could not be reached.', 502, 'UpstreamUnavailable');
  } finally { clearTimeout(timer); }
  if (r.ok) return (await r.json()) as T;
  const cls = r.status === 401 ? 'AuthError' : r.status === 403 || r.status === 404 ? 'NotInServer' : r.status === 429 ? 'RateLimitError' : 'UpstreamError';
  deps.log?.('warn', 'discord_office_bot_test_failed', { status: r.status, error_class: cls });
  if (r.status === 401) throw new OfficeBotError('The bot token was refused.', 502, cls);
  if (r.status === 403 || r.status === 404) throw new OfficeBotError('The bot is not in that server.', 502, cls);
  // 429: no automatic retry here (the owner presses Test again); the message says to wait rather than to fix the token.
  if (r.status === 429) throw new OfficeBotError('Discord is limiting requests. Try again in a minute.', 502, cls);
  throw new OfficeBotError(`Discord answered ${r.status}.`, 502, cls);
}

export async function testBot(deps: BotDeps): Promise<BotTest> {
  const row = await deps.store.get();
  if (!row) throw new OfficeBotError('Save a bot first.', 409, 'NotSaved');
  if (!deps.vault.available()) throw new OfficeBotError('The credential vault is unavailable.', 503, 'VaultUnavailable');
  const token = deps.vault.open(row, VAULT_CONTEXT);
  const me = await discordGet<{ username?: string }>('/users/@me', token, deps);
  const guild = await discordGet<{ name?: string }>('/guilds/' + encodeURIComponent(row.guildId), token, deps);
  deps.log?.('info', 'discord_office_bot_test_ok', { status: 200 });
  return { ok: true, botName: String(me.username ?? ''), guildName: String(guild.name ?? '') };
}

let ready: Promise<void> | null = null;
async function model() {
  const { default: DiscordOfficeBot, DISCORD_OFFICE_BOT_DDL, DISCORD_OFFICE_BOT_ALTER } = await import('../../models/DiscordOfficeBot');
  if (!ready) ready = DiscordOfficeBot.sequelize!.query(DISCORD_OFFICE_BOT_DDL).then(() => DiscordOfficeBot.sequelize!.query(DISCORD_OFFICE_BOT_ALTER))
    .then(() => undefined).catch((err) => { ready = null; throw err; });
  await ready;
  return DiscordOfficeBot;
}

export const sqlBotStore: BotStore = {
  async get() {
    const r = await (await model()).findByPk(1);
    if (!r) return null;
    return { ciphertext: r.ciphertext, iv: r.iv, auth_tag: r.auth_tag, wrapped_data_key: r.wrapped_data_key, key_id: r.key_id,
      encrypted_at: r.saved_at.toISOString(), last4: r.last4, guildId: r.guild_id, savedAt: r.saved_at, savedBy: r.saved_by, internRoleId: r.intern_role_id ?? null };
  },
  async put(row) {
    await (await model()).upsert({ id: 1, ciphertext: row.ciphertext, iv: row.iv, auth_tag: row.auth_tag, wrapped_data_key: row.wrapped_data_key,
      key_id: row.key_id, last4: row.last4, guild_id: row.guildId, saved_at: row.savedAt, saved_by: row.savedBy, intern_role_id: row.internRoleId ?? null });
  },
  async clear() { return (await (await model()).destroy({ where: { id: 1 } })) > 0; },
};

/**
 * WC3.1b: the gateway's read at board boot. It never CREATES the table: no table means no bot was ever saved (dormant),
 * so a board boot leaves the schema exactly as it found it (libraryStartup.integration checks the table set). Once the
 * table exists (the owner opened or saved the form), this is the ordinary read.
 */
export const sqlBotReadOnlyStore: Pick<BotStore, 'get'> = {
  async get() {
    const { sequelize } = await import('../../config/database');
    const [rows] = await sequelize.query("SELECT to_regclass('public.discord_office_bot') IS NOT NULL AS present");
    return (rows as Array<{ present: boolean }>)[0]?.present ? sqlBotStore.get() : null;
  },
};

type GuildReadLog = (fields: { event: string; error_class: string }) => void;
/** Structured warn line on stdout (no token is ever in scope here: only the server id is read). */
const stdoutWarn: GuildReadLog = (fields) =>
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', outcome: 'failure', ...fields }));

/** A stable class for a store failure: the error's own name, or StoreReadFailed for a bare Error. */
const storeErrorClass = (err: unknown): string => {
  const name = (err as Error)?.name;
  return name && name !== 'Error' ? name : 'StoreReadFailed';
};

/**
 * The saved server id, or null (none saved, or the store unreadable). Used by the office's Join links. A store failure
 * degrades to null (Join links fall back to no server) but is logged, never swallowed.
 */
export async function savedGuildId(store: BotStore = sqlBotStore, log: GuildReadLog = stdoutWarn): Promise<string | null> {
  try { return (await store.get())?.guildId ?? null; } catch (err) {
    log({ event: 'discord_office_bot_guild_read_failed', error_class: storeErrorClass(err) });
    return null;
  }
}
