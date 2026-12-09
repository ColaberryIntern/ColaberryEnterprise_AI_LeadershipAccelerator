import { isVaultAvailable, open } from '../security/credentialVault';
import { sqlBotReadOnlyStore, VAULT_CONTEXT, type BotStore, type Vault } from './officeBotConfig';
import { sqlPresenceStore, type PresenceStore, type VoiceState } from './voicePresenceStore';
import { guildMirror, syncRooms, type GuildSnapshot } from './roomSync';
import { BACKOFF_MAX_MS, BREAKER_COOLDOWN_MS, BREAKER_FAILS, FATAL_CLOSE, GATEWAY_URL, INTENTS, NON_RESUMABLE, backoffMs, evaluateBreaker, type BreakerState, type FatalState } from './officeGatewayPolicy';

/**
 * WC3.1 (CC-20261205-sch1): a READ-ONLY Discord gateway client for the Work Connect office: who is in which voice channel.
 *
 * Dormant until the owner saves a bot token AND a server id (WC2.0): no socket, nothing registered, one info line
 * `discord_gateway_dormant`. Started: IDENTIFY with intents 129, heartbeat at the hello interval, RESUME after op 7, op 9
 * (resumable) or a resumable close; GUILD_CREATE and VOICE_STATE_UPDATE feed voicePresenceStore, one at a time, in order.
 * WC3.3: GUILD_CREATE and CHANNEL_CREATE / UPDATE / DELETE also keep a picture of the server's channels and roles
 * (roomSync.guildMirror), and every change but a delete syncs the office rooms (roomSync.syncRooms) through the same queue.
 *
 * The token is opened from the vault here only, kept in this closure, and sent only inside IDENTIFY / RESUME frames. No log
 * line carries it: every line is an event, an error_class and at most a close code.
 *
 * Failure handling:
 *   - A connect that closes before READY/RESUMED is a failure: capped exponential backoff (1 s ... 60 s, ±20% jitter).
 *   - 5 consecutive failures open the breaker for 10 min; then one half-open try; another failure re-opens it.
 *   - A live session that drops reconnects (resuming) after ~1 s and is not a failure.
 *   - No heartbeat ACK before the next beat (a zombie socket): close 4000 and resume.
 *   - WC3.1b: a FATAL close (4004 refused token, 4010-4014; officeGatewayPolicy FATAL_CLOSE) STOPS the gateway: one error
 *     line with the code, health state failed_auth / failed_config (shown on the owner's bot form), and no further socket
 *     until restartOfficeGateway(), which a save or clear of the bot form triggers. 4007 and 4009 re-IDENTIFY as before.
 *   - A malformed frame or event is ignored with a warn line (MalformedEvent); a store error is logged and skipped (the next
 *     GUILD_CREATE snapshot repairs it).
 *   - SIGTERM: ONLY closes the socket (1000), clears the timers and stops reconnecting. It never calls process.exit or
 *     process.kill: the voice runtime's own SIGTERM drain decides when the process ends (sessionWorker.ts).
 * Not handled: sharding (one server, one shard) and anything that writes to Discord.
 */
export interface SocketLike {
  on(event: 'message', fn: (data: unknown) => void): unknown;
  on(event: 'close', fn: (code: number) => void): unknown;
  on(event: 'error', fn: (err: unknown) => void): unknown;
  send(data: string): void;
  close(code?: number): void;
}
type Level = 'info' | 'warn' | 'error';
export type GatewayLog = (level: Level, event: string, fields: { error_class?: string; code?: number }) => void;
export interface GatewayDeps {
  store: Pick<BotStore, 'get'>;
  vault: Pick<Vault, 'available' | 'open'>;
  presence: PresenceStore;
  /** WC3.3: keep the office rooms in step with the server (GUILD_CREATE, CHANNEL_CREATE / UPDATE). Absent → no room sync. */
  rooms?(guild: GuildSnapshot, internRoleId: string | null): Promise<unknown>;
  socket(url: string): SocketLike;
  log: GatewayLog;
  proc?: Pick<NodeJS.EventEmitter, 'once' | 'removeListener'>;
  now?(): number;
  rand?(): number;
}
export const GATEWAY_STATES = ['dormant', 'connecting', 'live', 'breaker_open', 'stopped', 'failed_auth', 'failed_config'] as const;
/** closeCode: the fatal close code behind failed_auth / failed_config, else null. */
export interface GatewayHealth { state: (typeof GATEWAY_STATES)[number]; breaker: BreakerState; failures: number; lastEventAt: string | null; closeCode: number | null }

// `any` justification: Discord frames are untrusted JSON of many shapes. Every field is type-checked where it is read
// (typeof / SNOWFLAKE / Array.isArray), so this alias only spares a cast per field; nothing unchecked reaches the store.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DiscordJson = any;
const SNOWFLAKE = /^\d{1,25}$/;
const errClass = (err: unknown) => { const n = (err as Error)?.name; return n && n !== 'Error' ? n : 'SocketError'; };

/** One voice state from Discord, or null when it is not one. names: user id → display name (GUILD_CREATE's members). */
export function parseVoiceState(raw: unknown, guildId: string, names: Map<string, string> = new Map()): VoiceState | null {
  const v = raw as Record<string, DiscordJson> | null;
  if (!v || typeof v !== 'object' || typeof v.user_id !== 'string' || !SNOWFLAKE.test(v.user_id)) return null;
  if (v.channel_id !== null && v.channel_id !== undefined && !(typeof v.channel_id === 'string' && SNOWFLAKE.test(v.channel_id))) return null;
  const m = v.member, name = m?.nick ?? m?.user?.global_name ?? m?.user?.username ?? names.get(v.user_id) ?? '';
  return { guildId, userId: v.user_id, channelId: v.channel_id ?? null, displayName: String(name).slice(0, 100), selfMute: v.self_mute === true, serverMute: v.mute === true };
}

export function createOfficeGateway(deps: GatewayDeps) {
  const now = deps.now ?? Date.now, rand = deps.rand ?? Math.random, proc = deps.proc ?? process;
  let ws: SocketLike | null = null, token = '', guildId = '', started = false, stopping = false, live = false;
  let hb: ReturnType<typeof setInterval> | null = null, retry: ReturnType<typeof setTimeout> | null = null, acked = true;
  let seq: number | null = null, sessionId: string | null = null, resumeUrl: string | null = null;
  let failures = 0, openedAt: number | null = null, attempt = 0, lastEventAt: number | null = null;
  let writes: Promise<void> = Promise.resolve();
  let failed: FatalState | null = null, failedCode: number | null = null;
  let botUserId: string | null = null, internRoleId: string | null = null, mirror = guildMirror('');
  const syncRoomsNow = () => { if (!deps.rooms) return; const snap = mirror.snapshot(); write(async () => { await deps.rooms!(snap, internRoleId); }); };
  const malformed = (what: string) => deps.log('warn', 'discord_gateway_malformed_' + what, { error_class: 'MalformedEvent' });
  const send = (s: SocketLike, p: unknown) => { try { s.send(JSON.stringify(p)); } catch (err) { deps.log('warn', 'discord_gateway_send_failed', { error_class: errClass(err) }); } };
  const clearHeartbeat = () => { if (hb) clearInterval(hb); hb = null; };
  const forgetSession = () => { sessionId = null; seq = null; resumeUrl = null; };
  const write = (fn: () => Promise<void>) => {
    writes = writes.then(fn).catch((err) => deps.log('warn', 'discord_gateway_store_failed', { error_class: errClass(err) }));
  };

  function schedule(ms: number) {
    if (stopping) return;
    retry = setTimeout(connect, Math.max(0, Math.min(ms, BREAKER_COOLDOWN_MS)));
  }

  function closed(code: number, ready: boolean) {
    const fatal = FATAL_CLOSE.get(code);
    if (fatal) {
      failed = fatal; failedCode = code;
      deps.log('error', 'discord_gateway_fatal_close', { code, error_class: fatal === 'failed_auth' ? 'AuthError' : 'ConfigError' });
      return shutdown();
    }
    if (NON_RESUMABLE.has(code)) forgetSession();
    if (ready) { attempt = 0; deps.log('info', 'discord_gateway_reconnecting', { code }); return schedule(backoffMs(0, rand)); }
    failures++;
    const t = now();
    deps.log('warn', 'discord_gateway_connect_failed', { code, error_class: 'UpstreamUnavailable' });
    if (failures >= BREAKER_FAILS && (openedAt === null || t - openedAt >= BREAKER_COOLDOWN_MS)) {
      openedAt = t;
      deps.log('warn', 'discord_gateway_breaker_open', { error_class: 'CircuitOpen' });
    }
    if (evaluateBreaker(failures, openedAt, t) === 'OPEN') return schedule(openedAt! + BREAKER_COOLDOWN_MS - t);
    schedule(backoffMs(attempt++, rand));
  }

  function dispatch(t: unknown, d: DiscordJson, ready: () => void) {
    if (t === 'READY') {
      if (typeof d?.session_id !== 'string') return malformed('ready');
      sessionId = d.session_id;
      botUserId = typeof d.user?.id === 'string' && SNOWFLAKE.test(d.user.id) ? d.user.id : null;
      resumeUrl = typeof d.resume_gateway_url === 'string' && /^wss:\/\/[^\s?#]+$/.test(d.resume_gateway_url) ? d.resume_gateway_url + '/?v=10&encoding=json' : null;
      return ready();
    }
    if (t === 'RESUMED') return ready();
    if (t === 'GUILD_CREATE') {
      if (d?.id !== guildId) return;
      if (!Array.isArray(d.voice_states)) return malformed('guild_create');
      const names = new Map<string, string>();
      for (const m of Array.isArray(d.members) ? d.members : []) {
        const id = m?.user?.id;
        if (typeof id === 'string') names.set(id, String(m.nick ?? m.user.global_name ?? m.user.username ?? ''));
      }
      const states: VoiceState[] = [];
      for (const raw of d.voice_states) { const s = parseVoiceState(raw, guildId, names); if (s) states.push(s); else malformed('voice_state'); }
      const at = new Date(now());
      write(() => deps.presence.replaceGuild(guildId, states, at));
      if (mirror.guildCreate(d, botUserId)) syncRoomsNow();
      return;
    }
    if (t === 'CHANNEL_CREATE' || t === 'CHANNEL_UPDATE' || t === 'CHANNEL_DELETE') {
      if (d && typeof d === 'object' && mirror.channelEvent(t, d)) syncRoomsNow(); // a delete only updates the picture: nothing is removed
      return;
    }
    if (t === 'VOICE_STATE_UPDATE') {
      if (typeof d?.guild_id !== 'string') return malformed('voice_state_update');
      if (d.guild_id !== guildId) return;
      const s = parseVoiceState(d, guildId);
      if (!s) return malformed('voice_state_update');
      const at = new Date(now());
      return write(() => deps.presence.apply(s, at));
    }
  }

  function connect() {
    retry = null;
    if (stopping) return;
    let ready = false;
    const markReady = () => {
      ready = true; live = true; failures = 0; openedAt = null; attempt = 0;
      deps.log('info', 'discord_gateway_live', {});
    };
    let sock: SocketLike;
    try { sock = deps.socket(sessionId && resumeUrl ? resumeUrl : GATEWAY_URL); } catch (err) {
      deps.log('warn', 'discord_gateway_socket_failed', { error_class: errClass(err) });
      return closed(1006, false);
    }
    ws = sock;
    sock.on('error', (err) => deps.log('warn', 'discord_gateway_socket_error', { error_class: errClass(err) }));
    sock.on('close', (code) => {
      if (ws !== sock) return; // a socket this gateway already let go of (stop, or replaced)
      ws = null; live = false; clearHeartbeat();
      if (!stopping) closed(Number(code), ready);
    });
    sock.on('message', (data) => {
      if (ws !== sock) return;
      let p: DiscordJson;
      try { p = JSON.parse(String(data)); } catch { return malformed('frame'); }
      if (!p || typeof p.op !== 'number') return malformed('frame');
      lastEventAt = now();
      if (typeof p.s === 'number') seq = p.s;
      if (p.op === 10) {
        const every = Number(p.d?.heartbeat_interval);
        if (!(every > 0 && every <= BACKOFF_MAX_MS * 10)) return malformed('hello');
        clearHeartbeat(); acked = true;
        hb = setInterval(() => {
          if (!acked) { deps.log('warn', 'discord_gateway_zombie', { error_class: 'HeartbeatTimeout' }); sock.close(4000); return; }
          acked = false; send(sock, { op: 1, d: seq });
        }, every);
        if (sessionId && seq !== null) send(sock, { op: 6, d: { token, session_id: sessionId, seq } });
        else send(sock, { op: 2, d: { token, intents: INTENTS, properties: { os: 'linux', browser: 'colaberry-office', device: 'colaberry-office' } } });
        return;
      }
      if (p.op === 11) { acked = true; return; }
      if (p.op === 1) { send(sock, { op: 1, d: seq }); return; }
      if (p.op === 7) { sock.close(4000); return; } // Discord asks for a reconnect: resume
      if (p.op === 9) { if (p.d !== true) forgetSession(); sock.close(4000); return; }
      if (p.op === 0) dispatch(p.t, p.d, markReady);
    });
  }

  const onTerm = () => stop();

  async function start(): Promise<'dormant' | 'started' | 'already'> {
    if (started) return 'already';
    const row = await deps.store.get();
    if (!row || !row.guildId) { deps.log('info', 'discord_gateway_dormant', {}); return 'dormant'; }
    if (!deps.vault.available()) { deps.log('warn', 'discord_gateway_vault_unavailable', { error_class: 'VaultUnavailable' }); return 'dormant'; }
    token = deps.vault.open(row, VAULT_CONTEXT);
    internRoleId = row.internRoleId ?? null; mirror = guildMirror(row.guildId);
    guildId = row.guildId; started = true; stopping = false;
    proc.once('SIGTERM', onTerm); // only once started: the dormant gateway registers nothing
    deps.log('info', 'discord_gateway_starting', {});
    connect();
    return 'started';
  }

  /** Idempotent. Closes the socket (1000), clears every timer, never reconnects, never ends the process. */
  function stop() {
    if (!started) return;
    shutdown();
    deps.log('info', 'discord_gateway_stopped', {});
  }

  /** stop() without its log line: also the end of a fatal close (which logs its own one error line). */
  function shutdown() {
    started = false; stopping = true; live = false; token = '';
    forgetSession();
    clearHeartbeat();
    if (retry) clearTimeout(retry);
    retry = null;
    proc.removeListener('SIGTERM', onTerm);
    const s = ws; ws = null;
    if (s) { try { s.close(1000); } catch (err) { deps.log('warn', 'discord_gateway_close_failed', { error_class: errClass(err) }); } }
  }

  function health(): GatewayHealth {
    const breaker = evaluateBreaker(failures, openedAt, now());
    const state = failed ?? (!started ? (stopping ? 'stopped' : 'dormant') : live ? 'live' : breaker === 'OPEN' ? 'breaker_open' : 'connecting');
    return { state, breaker, failures, lastEventAt: lastEventAt === null ? null : new Date(lastEventAt).toISOString(), closeCode: failedCode };
  }

  /** Writes still queued (tests and the presence route wait on this). */
  const settled = () => writes;
  return { start, stop, health, settled };
}

const stdoutLog: GatewayLog = (level, event, fields) => {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, outcome: level === 'info' ? 'success' : 'failure',
    ...(fields.error_class ? { error_class: fields.error_class } : {}), ...(fields.code !== undefined ? { context: { code: fields.code } } : {}) });
  (level === 'info' ? console.log : level === 'error' ? console.error : console.warn)(line);
};

/**
 * The `ws` client (a runtime dependency in package.json), loaded only when a socket is actually opened: a dormant gateway
 * never loads it, and this module has no compile-time dependency on its type package. The shape used is SocketLike.
 */
type WsCtor = new (url: string, opts: { handshakeTimeout: number }) => SocketLike;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const wsClass = (): WsCtor => require('ws') as WsCtor;

export function defaultGatewayDeps(): GatewayDeps {
  return { store: sqlBotReadOnlyStore, vault: { available: isVaultAvailable, open }, presence: sqlPresenceStore, rooms: (g, role) => syncRooms(g, role), log: stdoutLog,
    socket: (url) => new (wsClass())(url, { handshakeTimeout: 15_000 }) };
}

// One gateway per process. start/restart are serialised so two quick saves can never leave two sockets open.
let current: ReturnType<typeof createOfficeGateway> | null = null;
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = chain.then(fn); chain = p.catch(() => undefined); return p; };

export function startOfficeGateway(deps: GatewayDeps = defaultGatewayDeps()) {
  return serial(async () => {
    if (current) return 'already' as const;
    current = createOfficeGateway(deps);
    return current.start();
  });
}
/** WC2.0's save and clear: stop whatever runs, then start from the saved settings (dormant again after a clear). */
export function restartOfficeGateway(deps: GatewayDeps = defaultGatewayDeps()) {
  return serial(async () => {
    current?.stop();
    current = createOfficeGateway(deps);
    return current.start();
  });
}
export function stopOfficeGateway() { current?.stop(); current = null; }
export function officeGatewayHealth(): GatewayHealth {
  return current ? current.health() : { state: 'dormant', breaker: 'CLOSED', failures: 0, lastEventAt: null, closeCode: null };
}
