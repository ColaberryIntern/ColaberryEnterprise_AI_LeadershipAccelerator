import { EventEmitter } from 'events';
import { createOfficeGateway, defaultGatewayDeps, officeGatewayHealth, parseVoiceState, restartOfficeGateway, startOfficeGateway, stopOfficeGateway, type GatewayDeps, type SocketLike } from '../officeGateway';
import { backoffMs, BREAKER_COOLDOWN_MS, evaluateBreaker, GATEWAY_URL, INTENTS } from '../officeGatewayPolicy';
import { memoryPresenceStore, type PresenceStore } from '../voicePresenceStore';
import type { BotRow } from '../officeBotConfig';

/** WC3.1 (CC-20261205-sch1): the read-only office gateway against a fake socket and fake timers. No network, no database. */
const TOKEN = 'fake-gateway-secret-for-tests_' + 'y'.repeat(30); // NOT token-shaped (secret scanners stay quiet)
const GUILD = '111111111111111111', OTHER = '999999999999999999';
const CH_A = '200000000000000001', CH_B = '200000000000000002';
const U1 = '300000000000000001', U2 = '300000000000000002', U3 = '300000000000000003';
const T0 = new Date('2026-12-08T15:00:00Z');

// `any` justification (test double): the fake records whatever the gateway sends and calls any listener shape it was given.
/* eslint-disable @typescript-eslint/no-explicit-any */
class FakeSocket implements SocketLike {
  sent: any[] = []; closes: number[] = []; private h: Record<string, Array<(...a: any[]) => void>> = {};
  constructor(readonly url: string) {}
  on(ev: string, fn: (...a: any[]) => void) { (this.h[ev] ??= []).push(fn); return this; }
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close(code = 1000) { this.closes.push(code); }
  emit(ev: string, ...a: unknown[]) { for (const f of this.h[ev] ?? []) f(...a); }
  recv(p: unknown) { this.emit('message', typeof p === 'string' ? p : JSON.stringify(p)); }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
const row = (o: Partial<BotRow> = {}): BotRow => ({ ciphertext: 'c', iv: 'i', auth_tag: 't', wrapped_data_key: 'w', key_id: 'k', encrypted_at: 'x', last4: 'yyyy', guildId: GUILD, savedAt: T0, savedBy: 'owner', ...o });

function harness(o: { saved?: BotRow | null; presence?: PresenceStore; proc?: EventEmitter; log?: GatewayDeps['log']; rooms?: GatewayDeps['rooms'] } = {}) {
  const sockets: FakeSocket[] = [], logs: Array<[string, string, Record<string, unknown>]> = [];
  const presence = o.presence ?? memoryPresenceStore();
  const proc = o.proc ?? new EventEmitter();
  const deps: GatewayDeps = {
    store: { get: async () => (o.saved === undefined ? row() : o.saved) },
    vault: { available: () => true, open: () => TOKEN },
    presence, proc, rand: () => 0.5, ...(o.rooms ? { rooms: o.rooms } : {}),
    socket: (url) => { const s = new FakeSocket(url); sockets.push(s); return s; },
    log: o.log ?? ((level, event, fields) => { logs.push([level, event, fields]); }),
  };
  const gw = createOfficeGateway(deps);
  const last = () => sockets[sockets.length - 1];
  return { gw, sockets, logs, presence, proc, last, deps };
}
const hello = (s: FakeSocket, every = 41_250) => s.recv({ op: 10, d: { heartbeat_interval: every } });
const ready = (s: FakeSocket, seq = 1) => s.recv({ op: 0, s: seq, t: 'READY', d: { session_id: 'sess-1', resume_gateway_url: 'wss://resume.example.test' } });
const failConnect = async (s: FakeSocket, code = 1006) => { s.emit('close', code); await Promise.resolve(); };

/** A recorded session: the snapshot, a move, a leave, a mute, another server's event, and noise. */
const SESSION: unknown[] = [
  { op: 0, s: 2, t: 'GUILD_CREATE', d: { id: GUILD, members: [{ user: { id: U1, username: 'ivy', global_name: 'Ivy Intern' } }, { user: { id: U2, username: 'kes' }, nick: 'Kes' }, { user: { id: U3, username: 'sam' } }],
    voice_states: [{ user_id: U1, channel_id: CH_A }, { user_id: U2, channel_id: CH_A, self_mute: true }, { user_id: U3, channel_id: CH_B }] } },
  { op: 0, s: 3, t: 'VOICE_STATE_UPDATE', d: { guild_id: GUILD, user_id: U1, channel_id: CH_B, member: { user: { id: U1, global_name: 'Ivy Intern' } } } },
  { op: 0, s: 4, t: 'VOICE_STATE_UPDATE', d: { guild_id: GUILD, user_id: U3, channel_id: null } },
  { op: 0, s: 5, t: 'VOICE_STATE_UPDATE', d: { guild_id: GUILD, user_id: U2, channel_id: CH_A, self_mute: true, mute: true, member: { nick: 'Kes' } } },
  { op: 0, s: 6, t: 'VOICE_STATE_UPDATE', d: { guild_id: OTHER, user_id: U3, channel_id: CH_A } },
  { op: 0, s: 7, t: 'TYPING_START', d: {} },
];

let exitSpy: jest.SpyInstance, killSpy: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  killSpy = jest.spyOn(process, 'kill').mockImplementation((() => true) as never);
});
afterEach(() => { stopOfficeGateway(); jest.useRealTimers(); exitSpy.mockRestore(); killSpy.mockRestore(); });

describe('policy (pure)', () => {
  it('backoff: 1 s, 2 s, 4 s ... capped at 60 s, jitter ±20% and never past the cap', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 20].map((n) => backoffMs(n, () => 0.5))).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
    expect(backoffMs(2, () => 0)).toBe(3200);
    expect(backoffMs(2, () => 0.9999)).toBe(4800);
    expect(backoffMs(9, () => 0.9999)).toBe(60000);
    expect(backoffMs(9, () => 0)).toBe(48000);
  });
  it('breaker: closed below 5, open for 10 minutes, then half-open', () => {
    const t = T0.getTime();
    expect(evaluateBreaker(4, null, t)).toBe('CLOSED');
    expect(evaluateBreaker(5, null, t)).toBe('OPEN');
    expect(evaluateBreaker(5, t, t + BREAKER_COOLDOWN_MS - 1)).toBe('OPEN');
    expect(evaluateBreaker(5, t, t + BREAKER_COOLDOWN_MS)).toBe('HALF_OPEN');
  });
  it('INTENTS is Guilds + Guild Voice States, nothing else', () => expect(INTENTS).toBe(129));
});

describe('connection', () => {
  it('identifies with intents 129, heartbeats at the hello interval, and goes live on READY', async () => {
    const { gw, sockets, last } = harness();
    expect(await gw.start()).toBe('started');
    expect(sockets.map((s) => s.url)).toEqual([GATEWAY_URL]);
    hello(last());
    expect(last().sent[0]).toEqual({ op: 2, d: { token: TOKEN, intents: 129, properties: { os: 'linux', browser: 'colaberry-office', device: 'colaberry-office' } } });
    jest.advanceTimersByTime(41_249); expect(last().sent).toHaveLength(1);
    jest.advanceTimersByTime(1); expect(last().sent[1]).toEqual({ op: 1, d: null });
    ready(last()); last().recv({ op: 11 });
    jest.advanceTimersByTime(41_250); expect(last().sent[2]).toEqual({ op: 1, d: 1 });
    last().recv({ op: 1 }); expect(last().sent[3]).toEqual({ op: 1, d: 1 }); // Discord asked for a beat now
    expect(gw.health()).toMatchObject({ state: 'live', breaker: 'CLOSED', failures: 0 });
  });
  it('a beat with no ACK since the last one closes the zombie socket (4000) and resumes', async () => {
    const { gw, sockets, last } = harness();
    await gw.start(); hello(last(), 1000); ready(last());
    jest.advanceTimersByTime(1000); // beat 1, no ack
    jest.advanceTimersByTime(1000);
    expect(last().closes).toEqual([4000]);
    last().emit('close', 4000); jest.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    hello(last()); expect(last().sent[0]).toEqual({ op: 6, d: { token: TOKEN, session_id: 'sess-1', seq: 1 } });
  });
  it('op 7 resumes at the resume url; RESUMED is live; op 9 (not resumable) and a non-resumable close identify afresh', async () => {
    const { gw, sockets, last } = harness();
    await gw.start(); hello(last()); ready(last(), 4);
    last().recv({ op: 7 }); expect(last().closes).toEqual([4000]);
    last().emit('close', 4000);
    jest.advanceTimersByTime(999); expect(sockets).toHaveLength(1);
    jest.advanceTimersByTime(1); expect(last().url).toBe('wss://resume.example.test/?v=10&encoding=json');
    hello(last()); expect(last().sent[0]).toEqual({ op: 6, d: { token: TOKEN, session_id: 'sess-1', seq: 4 } });
    last().recv({ op: 0, s: 5, t: 'RESUMED', d: null }); expect(gw.health().state).toBe('live');
    last().recv({ op: 9, d: false }); last().emit('close', 4000); jest.advanceTimersByTime(1000);
    expect(last().url).toBe(GATEWAY_URL); hello(last()); expect(last().sent[0].op).toBe(2);
    ready(last(), 1); last().emit('close', 4009); jest.advanceTimersByTime(1000);
    hello(last()); expect(last().sent[0].op).toBe(2);
  });
  it('failed connects back off 1, 2, 4, 8 s; the 5th opens the breaker for 10 min; a failed half-open try re-opens it; READY closes it', async () => {
    const { gw, sockets, last, logs } = harness();
    await gw.start();
    for (const wait of [1000, 2000, 4000, 8000]) {
      await failConnect(last());
      jest.advanceTimersByTime(wait - 1); const n = sockets.length;
      jest.advanceTimersByTime(1); expect(sockets.length).toBe(n + 1);
    }
    await failConnect(last()); // the 5th
    expect(logs.filter(([, e]) => e === 'discord_gateway_breaker_open')).toHaveLength(1);
    expect(gw.health()).toMatchObject({ state: 'breaker_open', breaker: 'OPEN', failures: 5 });
    const n = sockets.length;
    jest.advanceTimersByTime(BREAKER_COOLDOWN_MS - 1); expect(sockets.length).toBe(n);
    jest.advanceTimersByTime(1); expect(sockets.length).toBe(n + 1); // one half-open try
    await failConnect(last());
    expect(logs.filter(([, e]) => e === 'discord_gateway_breaker_open')).toHaveLength(2);
    jest.advanceTimersByTime(BREAKER_COOLDOWN_MS - 1); expect(sockets.length).toBe(n + 1);
    jest.advanceTimersByTime(1); hello(last()); ready(last());
    expect(gw.health()).toMatchObject({ state: 'live', breaker: 'CLOSED', failures: 0 });
    last().emit('close', 1006); jest.advanceTimersByTime(1000); // a live session that drops is not a failure
    expect(gw.health().failures).toBe(0);
  });
});

describe('presence', () => {
  async function replay(presence: PresenceStore) {
    jest.setSystemTime(T0);
    const h = harness({ presence });
    await h.gw.start(); hello(h.last()); ready(h.last());
    for (const [i, f] of SESSION.entries()) { jest.setSystemTime(T0.getTime() + (i + 1) * 1000); h.last().recv(f); }
    await h.gw.settled();
    h.gw.stop();
    return h;
  }
  it('a replayed session gives occupants per channel: a move updates both channels; a leave removes; another server is ignored', async () => {
    const presence = memoryPresenceStore();
    await replay(presence);
    const occ = await presence.occupants(GUILD);
    expect(Object.keys(occ).sort()).toEqual([CH_A, CH_B]);
    expect(occ[CH_A].map((o) => [o.displayName, o.selfMute, o.serverMute])).toEqual([['Kes', true, true]]);
    expect(occ[CH_B].map((o) => [o.userId, o.displayName, o.firstSeenAt.toISOString()])).toEqual([[U1, 'Ivy Intern', new Date(T0.getTime() + 2000).toISOString()]]);
    expect(await presence.occupants(OTHER)).toEqual({});
  });
  it('replaying the same session twice gives the same store state', async () => {
    const presence = memoryPresenceStore();
    await replay(presence);
    const once = JSON.stringify([...presence.rows().entries()]);
    await replay(presence);
    expect(JSON.stringify([...presence.rows().entries()])).toBe(once);
  });
  it('a snapshot removes a ghost the gateway missed leaving (while it was down), and leaves another server alone', async () => {
    const presence = memoryPresenceStore();
    const ghost = '300000000000000009';
    await presence.apply({ guildId: GUILD, userId: ghost, channelId: CH_A, displayName: 'Gone', selfMute: false, serverMute: false }, T0);
    await presence.apply({ guildId: OTHER, userId: ghost, channelId: CH_A, displayName: 'Elsewhere', selfMute: false, serverMute: false }, T0);
    const { gw, last } = harness({ presence });
    await gw.start(); hello(last()); ready(last());
    last().recv(SESSION[0]); await gw.settled();
    const occ = await presence.occupants(GUILD);
    expect(Object.values(occ).flat().map((o) => o.userId).sort()).toEqual([U1, U2, U3]);
    expect((await presence.occupants(OTHER))[CH_A].map((o) => o.userId)).toEqual([ghost]);
  });
  it('a malformed frame or event is ignored with a warn MalformedEvent line, and the next good event still lands', async () => {
    const { gw, last, logs, presence } = harness();
    await gw.start(); hello(last()); ready(last());
    for (const bad of ['{not json', JSON.stringify({ d: 1 }), { op: 0, s: 8, t: 'VOICE_STATE_UPDATE', d: { user_id: U1, channel_id: CH_A } },
      { op: 0, s: 9, t: 'VOICE_STATE_UPDATE', d: { guild_id: GUILD, user_id: 'not-a-snowflake', channel_id: CH_A } },
      { op: 0, s: 10, t: 'VOICE_STATE_UPDATE', d: { guild_id: GUILD, user_id: U1, channel_id: { x: 1 } } },
      { op: 0, s: 11, t: 'GUILD_CREATE', d: { id: GUILD } }, { op: 10, d: { heartbeat_interval: -5 } }]) last().recv(bad);
    await gw.settled();
    const warns = logs.filter(([l]) => l === 'warn');
    expect(warns).toHaveLength(7);
    expect(warns.every(([, , f]) => f.error_class === 'MalformedEvent')).toBe(true);
    expect(await presence.occupants(GUILD)).toEqual({});
    last().recv({ op: 0, s: 12, t: 'VOICE_STATE_UPDATE', d: { guild_id: GUILD, user_id: U1, channel_id: CH_A } });
    await gw.settled();
    expect(Object.keys(await presence.occupants(GUILD))).toEqual([CH_A]);
  });
  it('a store failure is one warn line with its class; the gateway carries on', async () => {
    const mem = memoryPresenceStore();
    const presence: PresenceStore = { ...mem, apply: jest.fn().mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })).mockImplementation(mem.apply) };
    const { gw, last, logs } = harness({ presence });
    await gw.start(); hello(last()); ready(last());
    last().recv(SESSION[1]); last().recv(SESSION[3]); await gw.settled();
    expect(logs.filter(([, e]) => e === 'discord_gateway_store_failed').map(([, , f]) => f.error_class)).toEqual(['SequelizeConnectionError']);
    expect(Object.keys(await mem.occupants(GUILD))).toEqual([CH_A]);
  });
  it('parseVoiceState: names fall back nick → global name → username → the snapshot members; bad ids are null', () => {
    expect(parseVoiceState({ user_id: U1, channel_id: CH_A, member: { nick: 'N', user: { global_name: 'G', username: 'u' } } }, GUILD)?.displayName).toBe('N');
    expect(parseVoiceState({ user_id: U1, channel_id: CH_A }, GUILD, new Map([[U1, 'From members']]))?.displayName).toBe('From members');
    expect(parseVoiceState({ user_id: U1, channel_id: 'x' }, GUILD)).toBeNull();
    expect(parseVoiceState(null, GUILD)).toBeNull();
  });
});

describe('dormant', () => {
  it('no saved bot (or no server id): no socket, nothing registered, exactly one info line and nothing at warn or error', async () => {
    for (const saved of [null, row({ guildId: '' })]) {
      const proc = new EventEmitter();
      const { gw, sockets, logs } = harness({ saved, proc });
      expect(await gw.start()).toBe('dormant');
      expect(sockets).toHaveLength(0);
      expect(logs).toEqual([['info', 'discord_gateway_dormant', {}]]);
      expect(proc.listenerCount('SIGTERM')).toBe(0);
      expect(gw.health().state).toBe('dormant');
      expect(jest.getTimerCount()).toBe(0);
    }
  });
  it('through the process singleton and the real stdout logger: one console.log line, no warn, no error', async () => {
    const out = jest.spyOn(console, 'log').mockImplementation(() => undefined), warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined), err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const socket = jest.fn();
      expect(await startOfficeGateway({ ...defaultGatewayDeps(), store: { get: async () => null }, socket })).toBe('dormant');
      expect(socket).not.toHaveBeenCalled();
      expect(out.mock.calls.map((c) => JSON.parse(String(c[0])).event)).toEqual(['discord_gateway_dormant']);
      expect(JSON.parse(String(out.mock.calls[0][0]))).toMatchObject({ level: 'info', service: 'backend' });
      expect(warn).not.toHaveBeenCalled(); expect(err).not.toHaveBeenCalled();
    } finally { out.mockRestore(); warn.mockRestore(); err.mockRestore(); }
  });
});

describe('SIGTERM and stop', () => {
  it('closes the socket (1000), clears every timer, schedules no reconnect, lets the voice drain run, never exits', async () => {
    const proc = new EventEmitter(), voiceDrain = jest.fn();
    proc.on('SIGTERM', voiceDrain); // stands in for sessionWorker's drain (voiceRuntime installs it)
    const { gw, sockets, last } = harness({ proc });
    await gw.start(); hello(last()); ready(last());
    expect(jest.getTimerCount()).toBe(1); // the heartbeat
    proc.emit('SIGTERM');
    expect(last().closes).toEqual([1000]);
    expect(voiceDrain).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
    last().emit('close', 1000); jest.advanceTimersByTime(10 * 60_000);
    expect(sockets).toHaveLength(1);
    expect(exitSpy).not.toHaveBeenCalled(); expect(killSpy).not.toHaveBeenCalled();
    expect(proc.listenerCount('SIGTERM')).toBe(1); // only the voice drain is left
    gw.stop(); expect(last().closes).toEqual([1000]); // idempotent
    expect(gw.health().state).toBe('stopped');
  });
  it('stop() (a restart, not a SIGTERM) removes its own SIGTERM listener; start-stop cycles never pile listeners up', async () => {
    const proc = new EventEmitter(), voiceDrain = jest.fn();
    proc.on('SIGTERM', voiceDrain);
    for (let i = 0; i < 3; i++) {
      const { gw } = harness({ proc });
      await gw.start();
      expect(proc.listenerCount('SIGTERM')).toBe(2);
      gw.stop();
      expect(proc.listenerCount('SIGTERM')).toBe(1);
    }
    proc.emit('SIGTERM');
    expect(voiceDrain).toHaveBeenCalledTimes(1);
  });
  it('a SIGTERM while a reconnect is waiting cancels it', async () => {
    const proc = new EventEmitter();
    const { gw, sockets, last } = harness({ proc });
    await gw.start(); await failConnect(last());
    expect(jest.getTimerCount()).toBe(1);
    proc.emit('SIGTERM');
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(60_000); expect(sockets).toHaveLength(1);
    expect(exitSpy).not.toHaveBeenCalled();
  });
  it('two quick restarts leave exactly one open socket (one gateway per process)', async () => {
    const { deps, sockets } = harness();
    const a = restartOfficeGateway(deps), b = restartOfficeGateway(deps);
    expect(await a).toBe('started'); expect(await b).toBe('started');
    expect(sockets).toHaveLength(2);
    expect(sockets[0].closes).toEqual([1000]); expect(sockets[1].closes).toEqual([]);
    expect(await startOfficeGateway(deps)).toBe('already');
  });
});

describe('the token never reaches a log line', () => {
  it('a full simulated session through the real stdout logger: identify, beats, resume, failures, the breaker, malformed input, SIGTERM', async () => {
    const lines: string[] = [];
    const spies = (['log', 'warn', 'error', 'info'] as const).map((k) => jest.spyOn(console, k).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(' ')); }));
    try {
      const proc = new EventEmitter();
      const { gw, last } = harness({ proc, log: defaultGatewayDeps().log });
      await gw.start(); hello(last(), 1000); ready(last());
      for (const f of SESSION) last().recv(f);
      last().recv('{bad'); jest.advanceTimersByTime(2000); // zombie close
      last().emit('close', 4000); jest.advanceTimersByTime(1000); hello(last());
      for (let i = 0; i < 6; i++) { await failConnect(last()); jest.advanceTimersByTime(BREAKER_COOLDOWN_MS); }
      await gw.settled(); proc.emit('SIGTERM');
      expect(lines.length).toBeGreaterThan(10);
      for (const l of lines) expect(l).not.toContain(TOKEN);
      expect(JSON.stringify(gw.health())).not.toContain(TOKEN);
    } finally { spies.forEach((s) => s.mockRestore()); }
  });
});

describe('fatal close codes (WC3.1b): Discord says do not reconnect', () => {
  const errors = (logs: Array<[string, string, Record<string, unknown>]>) => logs.filter(([l]) => l === 'error');

  it('a 4004 (token refused) stops: one error line with the code, failed_auth, and no second socket over many breaker windows', async () => {
    const { gw, sockets, logs, last, proc } = harness();
    await gw.start(); hello(last());
    expect(proc.listenerCount('SIGTERM')).toBe(1);
    await failConnect(last(), 4004);
    jest.advanceTimersByTime(10 * BREAKER_COOLDOWN_MS + 60 * 60_000);
    expect(sockets).toHaveLength(1);
    expect(errors(logs)).toEqual([['error', 'discord_gateway_fatal_close', { code: 4004, error_class: 'AuthError' }]]);
    expect(logs.filter(([, e]) => e === 'discord_gateway_connect_failed' || e === 'discord_gateway_reconnecting')).toEqual([]);
    expect(gw.health()).toMatchObject({ state: 'failed_auth', closeCode: 4004 });
    expect(proc.listenerCount('SIGTERM')).toBe(0); // nothing left registered
    expect(JSON.stringify(gw.health())).not.toContain(TOKEN);
  });
  it('a 4004 after READY (a token revoked mid-session) stops the same way', async () => {
    const { gw, sockets, logs, last } = harness();
    await gw.start(); hello(last()); ready(last());
    last().emit('close', 4004);
    jest.advanceTimersByTime(60 * 60_000);
    expect(sockets).toHaveLength(1);
    expect(errors(logs)).toHaveLength(1);
    expect(gw.health()).toMatchObject({ state: 'failed_auth', closeCode: 4004 });
  });
  it.each([[4010, 'failed_auth'], [4011, 'failed_auth'], [4012, 'failed_auth'], [4013, 'failed_config'], [4014, 'failed_config']])(
    'close %i stops as %s with one error line', async (code, state) => {
      const { gw, sockets, logs, last } = harness();
      await gw.start(); hello(last());
      await failConnect(last(), code);
      jest.advanceTimersByTime(30 * 60_000);
      expect(sockets).toHaveLength(1);
      expect(errors(logs)).toEqual([['error', 'discord_gateway_fatal_close', { code, error_class: state === 'failed_auth' ? 'AuthError' : 'ConfigError' }]]);
      expect(gw.health()).toMatchObject({ state, closeCode: code });
    });
  it('4007 and 4009 are not fatal: both re-identify (fresh session), before and after READY', async () => {
    const { gw, sockets, logs, last } = harness();
    await gw.start(); hello(last()); ready(last(), 3);
    last().emit('close', 4007); jest.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2); expect(last().url).toBe(GATEWAY_URL);
    hello(last()); expect(last().sent[0].op).toBe(2);
    await failConnect(last(), 4009); jest.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(3); hello(last()); expect(last().sent[0].op).toBe(2);
    expect(errors(logs)).toEqual([]);
    expect(gw.health()).toMatchObject({ state: 'connecting', closeCode: null });
  });
  it('an ordinary stop() still writes exactly one discord_gateway_stopped line; a second stop() writes none', async () => {
    const { gw, logs, last } = harness();
    await gw.start(); hello(last()); ready(last());
    gw.stop(); gw.stop();
    expect(logs.filter(([, e]) => e === 'discord_gateway_stopped')).toEqual([['info', 'discord_gateway_stopped', {}]]);
    expect(gw.health()).toMatchObject({ state: 'stopped', closeCode: null });
  });
  it('stop() after a fatal close is a no-op and keeps the failed state for the owner to see', async () => {
    const { gw, logs, last } = harness();
    await gw.start(); hello(last());
    await failConnect(last(), 4004);
    gw.stop();
    expect(logs.filter(([, e]) => e === 'discord_gateway_stopped')).toEqual([]);
    expect(gw.health().state).toBe('failed_auth');
  });
  it('through the process singleton: failed_auth shows in officeGatewayHealth(); startOfficeGateway does not retry; a save (restart) connects cleanly', async () => {
    const { deps, sockets } = harness();
    expect(await startOfficeGateway(deps)).toBe('started');
    hello(sockets[0]); await failConnect(sockets[0], 4004);
    expect(officeGatewayHealth()).toMatchObject({ state: 'failed_auth', closeCode: 4004 });
    expect(await startOfficeGateway(deps)).toBe('already');
    jest.advanceTimersByTime(60 * 60_000);
    expect(sockets).toHaveLength(1);
    expect(await restartOfficeGateway(deps)).toBe('started'); // what a WC2.0 save or clear calls
    expect(sockets).toHaveLength(2);
    hello(sockets[1]); expect(sockets[1].sent[0].op).toBe(2); ready(sockets[1]);
    expect(officeGatewayHealth()).toMatchObject({ state: 'live', closeCode: null, failures: 0 });
  });
  it('the real stdout logger writes the fatal line to console.error, with the code and no token', async () => {
    const spies = [jest.spyOn(console, 'log').mockImplementation(() => undefined), jest.spyOn(console, 'warn').mockImplementation(() => undefined),
      jest.spyOn(console, 'error').mockImplementation(() => undefined)];
    try {
      const { deps, sockets } = harness();
      const real = defaultGatewayDeps().log;
      const gw = createOfficeGateway({ ...deps, log: real });
      await gw.start(); hello(sockets[0]); await failConnect(sockets[0], 4004);
      const errLines = spies[2].mock.calls.map((c) => String(c[0]));
      expect(errLines).toHaveLength(1);
      expect(JSON.parse(errLines[0])).toMatchObject({ level: 'error', event: 'discord_gateway_fatal_close', error_class: 'AuthError', context: { code: 4004 } });
      expect(errLines[0]).not.toContain(TOKEN);
    } finally { spies.forEach((s) => s.mockRestore()); }
  });
});

describe('room sync wiring (WC3.3)', () => {
  const ROLE = '333333333333333332', BOTU = '222222222222222222', C_TEAMS = '400000000000000001';
  const vch = (id: string, name: string) => ({ id, type: 2, name, parent_id: C_TEAMS, position: 0, permission_overwrites: [] });
  const GC = (o: Record<string, unknown> = {}) => ({ op: 0, s: 2, t: 'GUILD_CREATE', d: { id: GUILD, voice_states: [], roles: [{ id: GUILD, permissions: '1024' }],
    members: [{ user: { id: BOTU }, roles: ['333333333333333333'] }], channels: [{ id: C_TEAMS, type: 4, name: 'Teams', parent_id: null, position: 0 }, vch('500000000000000001', 'Rainmakers')], ...o } });
  const readyAs = (s: FakeSocket) => s.recv({ op: 0, s: 1, t: 'READY', d: { session_id: 'sess-1', resume_gateway_url: 'wss://resume.example.test', user: { id: BOTU } } });

  it('GUILD_CREATE syncs once with the bot user, its roles and the saved intern role; CHANNEL_CREATE / UPDATE sync again; a delete and another server do not', async () => {
    const rooms = jest.fn(async () => undefined);
    const { gw, last } = harness({ rooms, saved: row({ internRoleId: ROLE }) });
    await gw.start(); hello(last()); readyAs(last());
    last().recv(GC()); await gw.settled();
    expect(rooms).toHaveBeenCalledTimes(1);
    const [snap, role] = rooms.mock.calls[0] as unknown as [import('../roomSync').GuildSnapshot, string | null];
    expect(role).toBe(ROLE);
    expect(snap.bot).toEqual({ userId: BOTU, roleIds: ['333333333333333333'] });
    expect(snap.channels.map((c) => c.name)).toEqual(['Teams', 'Rainmakers']);
    last().recv({ op: 0, s: 3, t: 'CHANNEL_CREATE', d: { ...vch('500000000000000002', 'New Pod'), guild_id: GUILD } });
    last().recv({ op: 0, s: 4, t: 'CHANNEL_UPDATE', d: { ...vch('500000000000000001', 'Rainmakers 2'), guild_id: GUILD } });
    await gw.settled();
    expect(rooms).toHaveBeenCalledTimes(3);
    expect((rooms.mock.calls[2] as unknown as [import('../roomSync').GuildSnapshot])[0].channels.map((c) => c.name)).toEqual(['Teams', 'Rainmakers 2', 'New Pod']);
    last().recv({ op: 0, s: 5, t: 'CHANNEL_DELETE', d: { ...vch('500000000000000002', 'New Pod'), guild_id: GUILD } });
    last().recv({ op: 0, s: 6, t: 'CHANNEL_CREATE', d: { ...vch('500000000000000003', 'x'), guild_id: OTHER } });
    last().recv({ op: 0, s: 7, t: 'CHANNEL_UPDATE', d: null });
    last().recv(GC({ id: OTHER }));
    await gw.settled();
    expect(rooms).toHaveBeenCalledTimes(3);
  });
  it('no intern role saved: the sync gets null; no rooms dep: GUILD_CREATE still feeds presence and nothing throws', async () => {
    const rooms = jest.fn(async () => undefined);
    const a = harness({ rooms });
    await a.gw.start(); hello(a.last()); readyAs(a.last()); a.last().recv(GC()); await a.gw.settled();
    expect((rooms.mock.calls[0] as unknown as [unknown, string | null])[1]).toBeNull();
    const b = harness();
    await b.gw.start(); hello(b.last()); readyAs(b.last());
    b.last().recv(GC({ voice_states: [{ user_id: U1, channel_id: CH_A }] })); await b.gw.settled();
    expect(Object.keys(await b.presence.occupants(GUILD))).toEqual([CH_A]);
  });
  it('a room sync failure is one warn line with its class; presence and the next sync carry on', async () => {
    const rooms = jest.fn().mockRejectedValueOnce(Object.assign(new Error('down'), { name: 'SequelizeConnectionError' })).mockResolvedValue(undefined);
    const { gw, logs, last, presence } = harness({ rooms });
    await gw.start(); hello(last()); readyAs(last());
    last().recv(GC({ voice_states: [{ user_id: U1, channel_id: CH_A }] }));
    last().recv({ op: 0, s: 3, t: 'CHANNEL_CREATE', d: { ...vch('500000000000000002', 'New Pod'), guild_id: GUILD } });
    await gw.settled();
    expect(logs.filter(([l]) => l === 'warn')).toEqual([['warn', 'discord_gateway_store_failed', { error_class: 'SequelizeConnectionError' }]]);
    expect(rooms).toHaveBeenCalledTimes(2);
    expect(Object.keys(await presence.occupants(GUILD))).toEqual([CH_A]);
  });
  it('without a bot user in READY, the snapshot has no bot (visibility not judged)', async () => {
    const rooms = jest.fn(async () => undefined);
    const { gw, last } = harness({ rooms });
    await gw.start(); hello(last()); ready(last()); last().recv(GC()); await gw.settled();
    expect((rooms.mock.calls[0] as unknown as [import('../roomSync').GuildSnapshot])[0].bot).toBeNull();
  });
});

describe('heartbeat ACKs keep the live view fresh (WC3.4 fold-in of the WC3.5 grader note)', () => {
  it('start, hello, ready, then ~95 s of nothing but op 11 frames: still live (the last event was an ACK, not READY)', async () => {
    const { liveInputsFromHealth, liveState } = await import('../../board/officeRooms');
    const { gw, last } = harness();
    expect(await gw.start()).toBe('started');
    hello(last()); ready(last());
    jest.advanceTimersByTime(41_250); last().recv({ op: 11 }); // beat 1 answered at ~41 s
    jest.advanceTimersByTime(41_250); last().recv({ op: 11 }); // beat 2 answered at ~82.5 s
    jest.advanceTimersByTime(12_500); // ~95 s since READY: past the 90 s window if only dispatches counted
    expect(last().sent.filter((p) => p.op === 1)).toHaveLength(2);
    expect(liveState(liveInputsFromHealth(gw.health()), Date.now())).toBe(true);
    expect(Date.now() - Date.parse(gw.health().lastEventAt!)).toBe(12_500);
  });
});
