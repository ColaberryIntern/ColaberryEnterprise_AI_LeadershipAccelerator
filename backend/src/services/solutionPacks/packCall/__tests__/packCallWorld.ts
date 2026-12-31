import { loadVoiceConfig } from '../../../voice/voiceConfig';
import type { DemoRecord } from '../../packDemoStore';
import {
  CALLS_PER_IP_DAY, CALLS_PER_NUMBER_24H, CALLS_PER_SESSION, CODES_PER_IP_HOUR, CODES_PER_NUMBER_HOUR, CODES_PER_SESSION_HOUR, type PackCallConfig,
} from '../packCallConfig';
import type { PackCallDeps } from '../packCallService';
import type { CallRow, PackCallStatus, PackCallStore } from '../packCallStore';

/**
 * In-memory fakes for the "Call me now" tests (SP1.10). The store keeps the SQL store's rules (the same limit
 * constants, one live row per session, a wrong-code counter that refuses at the max) so the service can be tested as
 * scenarios; the SQL itself is pinned separately in packCallParts.test.ts. Synthetic data only (555-01xx numbers).
 */
export const VOICE_ON = loadVoiceConfig({ VOICE_STUDIO_ENABLED: 'true', VOICE_PUBLIC_BASE_URL: 'https://x.test', VOICE_WS_BASE_URL: 'wss://x.test', VOICE_ENGINE_DEFAULT: 'conversation_relay' });
export const SID = `VA${'a'.repeat(32)}`;
export const CONFIG_ON: PackCallConfig = { enabled: true, dailyCap: 20, verifyServiceSid: SID, voice: VOICE_ON };
export const CALL_ID = '9b1c2d3e-4f50-4617-8899-aabbccddeeff';
export const AUTH = { outcome: 'authorized' as const, dispatch: { callId: CALL_ID }, reservationId: 'r', replay: false };

interface MemRow extends CallRow { sessionId: string; ipHash: string | null; phoneHash: string }

export function memoryCallStore(): PackCallStore & { rows: MemRow[] } {
  const rows: MemRow[] = [];
  const dialed = (r: MemRow) => r.status === 'dialing' || r.status === 'ended';
  const store = {
    rows,
    async admitCode(r: { sessionId: string; packSlug: string; phone: string; phoneHash: string; ipHash: string | null }) {
      if (rows.filter((x) => x.sessionId === r.sessionId && dialed(x)).length >= CALLS_PER_SESSION) return { ok: false as const, reason: 'AlreadyCalled' as const };
      if (rows.filter((x) => x.sessionId === r.sessionId).length >= CODES_PER_SESSION_HOUR) return { ok: false as const, reason: 'SessionLimit' as const };
      if (rows.filter((x) => x.ipHash === r.ipHash).length >= CODES_PER_IP_HOUR) return { ok: false as const, reason: 'IpLimit' as const };
      if (rows.filter((x) => x.phoneHash === r.phoneHash).length >= CODES_PER_NUMBER_HOUR) return { ok: false as const, reason: 'NumberLimit' as const };
      for (const x of rows) if (x.sessionId === r.sessionId && (x.status === 'code_sent' || x.status === 'verified')) { x.status = 'expired'; x.phone = null; }
      const id = `row-${rows.length + 1}`;
      rows.push({ id, refNo: String(rows.length + 1), status: 'code_sent', phone: r.phone, verifyAttempts: 0, callId: null, sessionId: r.sessionId, ipHash: r.ipHash, phoneHash: r.phoneHash });
      return { ok: true as const, id };
    },
    async current(sessionId: string) {
      const r = [...rows].reverse().find((x) => x.sessionId === sessionId && ['code_sent', 'verified', 'dialing'].includes(x.status));
      return r ? { id: r.id, refNo: r.refNo, status: r.status, phone: r.phone, verifyAttempts: r.verifyAttempts, callId: r.callId } : null;
    },
    async wrongCode(id: string, max: number) {
      const r = rows.find((x) => x.id === id)!;
      r.verifyAttempts += 1;
      if (r.verifyAttempts >= max) { r.status = 'refused'; r.phone = null; }
      return { attempts: r.verifyAttempts, refused: r.status === 'refused' };
    },
    async markVerified(id: string) {
      const r = rows.find((x) => x.id === id && x.status === 'code_sent');
      if (r) r.status = 'verified';
      return Boolean(r);
    },
    async claimDial(c: { id: string; sessionId: string; ipHash: string | null; dailyCap: number }) {
      const r = rows.find((x) => x.id === c.id)!;
      if (r.status === 'dialing') return { ok: false as const, reason: 'CallInProgress' as const };
      if (r.status !== 'verified') return { ok: false as const, reason: 'NotVerified' as const };
      const others = rows.filter((x) => x.id !== r.id && dialed(x));
      if (others.filter((x) => x.sessionId === c.sessionId).length >= CALLS_PER_SESSION) return { ok: false as const, reason: 'AlreadyCalled' as const };
      if (others.filter((x) => x.phoneHash === r.phoneHash).length >= CALLS_PER_NUMBER_24H) return { ok: false as const, reason: 'NumberLimit' as const };
      if (others.filter((x) => x.ipHash === c.ipHash).length >= CALLS_PER_IP_DAY) return { ok: false as const, reason: 'IpLimit' as const };
      if (others.length >= c.dailyCap) return { ok: false as const, reason: 'DailyLimit' as const };
      r.status = 'dialing';
      r.ipHash = c.ipHash ?? r.ipHash;
      return { ok: true as const };
    },
    async markDialed(id: string, callId: string) { rows.find((x) => x.id === id)!.callId = callId; },
    async markEnded(id: string, status: PackCallStatus, _ec: string | null) {
      const r = rows.find((x) => x.id === id)!;
      if (['code_sent', 'verified', 'dialing'].includes(r.status)) r.status = status;
      r.phone = null;
    },
    async clearPhone(id: string) { rows.find((x) => x.id === id)!.phone = null; },
  };
  return store;
}

export const settings = (over: Record<string, unknown> = {}) => ({
  agency: 'Sample Agency', agent_first_name: 'Sam', website: null, city: 'Sampletown', office_hours: null, office_hours_source: null,
  lines: ['auto'], persona: 'alex', summary_email: null, ...over,
});

export function demoRecord(sessionId: string, slug = 'insurance', persona = 'alex'): DemoRecord {
  return { session_id: sessionId, pack_slug: slug, settings: settings({ persona }), site_key: null, site_text: null, site_status: 'none', created_at: new Date() };
}

export interface CallWorld { d: PackCallDeps; store: ReturnType<typeof memoryCallStore>; logs: Record<string, unknown>[]; demos: Map<string, DemoRecord> }

export function callWorld(over: Partial<PackCallDeps> = {}, config: PackCallConfig = CONFIG_ON): CallWorld {
  const store = memoryCallStore();
  const logs: Record<string, unknown>[] = [];
  const demos = new Map<string, DemoRecord>();
  const d: PackCallDeps = {
    config: () => config, store,
    findDemo: async (id) => demos.get(id) ?? null,
    hash: (e164) => `h:${e164}`,
    optedOut: async () => false,
    verify: { start: jest.fn(async () => ({ ok: true as const })), check: jest.fn(async (_p: string, code: string) => (code === '123456' ? { ok: true as const } : { ok: false as const, errorClass: 'VerifyRejected' as const })) },
    provider: () => ({ engine: 'conversation_relay' } as never),
    gatewayDeps: () => ({} as never),
    authorize: jest.fn(async () => AUTH) as never,
    dispatch: jest.fn(async () => ({ outcome: 'accepted' })) as never,
    insertCall: jest.fn(async () => undefined),
    setCallState: jest.fn(async () => undefined),
    pin: jest.fn(), unpin: jest.fn(),
    log: (l) => { logs.push(l); },
    now: () => new Date('2027-01-11T16:00:00Z'),
    ...over,
  };
  return { d, store, logs, demos };
}
