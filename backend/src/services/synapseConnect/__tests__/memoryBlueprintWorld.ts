/**
 * An in-memory Get my AI Blueprint world for SC4.4's unit and route tests: one answered-ready session, field source,
 * leads, and an email ledger fake that keeps sendOnce's rules (a sent key refuses; a failed key may be claimed again).
 * Not a jest suite (no .test suffix), so it is imported, never collected.
 */
import type { SendFirstContactAsAliInput, SendReplyAsAliOutcome } from '../../email/sendReplyAsAli';
import { answerSession, type AnswerDeps, type AnswerState } from '../connectAnswerService';
import { BLUEPRINT_DAYS, type BlueprintDeps, type BlueprintStore } from '../connectBlueprint';
import type { BridgeDeps } from '../connectLeadBridge';
import { matchAnswer } from '../expressMatcher';

export const SID = '5e550000-0000-4000-8000-000000000001';
export const SOURCE = { id: '0f1e0000-0000-4000-8000-0000000000a1', slug: 'ai-summit-dallas-2027-01-12', lead_source_id: 'reg-1' };
export const KEY = 'construction.faster_estimates';
export const CHECK = { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 };
export const NOW = new Date('2027-01-12T15:00:00Z');
export const BASE = 'https://enterprise.colaberry.ai';
export const BLUEPRINT_TEST_DAYS_MS = BLUEPRINT_DAYS * 86_400_000;

export type Ledger = Map<string, 'sent' | 'failed'>;

export function world(opts: { failFirstSends?: number; throwOnSend?: Error; skip?: string } = {}) {
  const rows = new Map<string, AnswerState & { selected_key: string | null; inputs: unknown; blueprint_token: string | null; blueprint_expires_at: Date | null; lead_id: number | null }>();
  rows.set(SID, { id: SID, answer_text: null, profile: null, opportunities: null, model_calls: 0, selected_key: null, inputs: null, blueprint_token: null, blueprint_expires_at: null, lead_id: null });
  const answers: AnswerDeps = {
    store: {
      find: async (id) => rows.get(id) ?? null,
      saveAnswer: async (id, v) => { Object.assign(rows.get(id)!, { answer_text: v.answer_text, profile: v.profile, opportunities: v.opportunities }); },
      saveSelection: async (id, v) => { Object.assign(rows.get(id)!, v); },
      claimModelCall: async () => false,
    },
    analyze: async (a) => ({ result: matchAnswer(a), analyzer: 'matcher', reason: null }),
  };
  const store: BlueprintStore = {
    claimToken: async (id, v) => {
      const r = rows.get(id)!;
      if (!r.blueprint_token || !r.blueprint_expires_at || r.blueprint_expires_at <= v.now) Object.assign(r, { blueprint_token: v.token, blueprint_expires_at: v.expiresAt });
      return { token: r.blueprint_token!, expiresAt: r.blueprint_expires_at! };
    },
    findByToken: async (t) => [...rows.values()].find((r) => r.blueprint_token === t) ?? null,
    linkLead: async (id, leadId) => { const r = rows.get(id)!; if (r.lead_id === null) r.lead_id = leadId; },
  };
  const leads: Array<{ id: number; email: string }> = [];
  const bridge = {
    findByEmail: jest.fn(async (email: string) => leads.find((l) => l.email === email) ?? null),
    findByPhone: jest.fn(async () => null),
    createLead: jest.fn(async (input: { email: string }) => { const lead = { id: 500 + leads.length + 1, email: input.email, update: async () => undefined }; leads.push(lead); return { lead, isDuplicate: false }; }),
    entryPointFor: jest.fn(async () => ({ sourceId: 'reg-1', entryPointId: 'ep-blueprint' })),
    logActivity: jest.fn(async () => undefined),
    activityExists: jest.fn(async () => false),
  };
  const ledger: Ledger = new Map();
  const delivered: SendFirstContactAsAliInput[] = [];
  let failures = opts.failFirstSends ?? 0;
  const send = jest.fn(async (input: SendFirstContactAsAliInput): Promise<SendReplyAsAliOutcome> => {
    if (opts.throwOnSend) throw opts.throwOnSend;
    if (opts.skip) return { outcome: 'skipped', reason: opts.skip };
    const key = `${input.recipient}|${input.subject}|${input.businessEventId}`;
    if (ledger.get(key) === 'sent') return { outcome: 'skipped', reason: 'already_sent', idempotencyKey: key };
    if (failures > 0) { failures -= 1; ledger.set(key, 'failed'); return { outcome: 'failed', idempotencyKey: key, errorClass: 'UpstreamUnavailable', error: 'relay down' }; }
    ledger.set(key, 'sent'); delivered.push(input);
    return { outcome: 'sent', idempotencyKey: key };
  });
  let clock = NOW;
  let n = 0;
  const deps: BlueprintDeps = {
    answers,
    sessions: { sessions: { insert: async () => { throw new Error('unused'); }, findById: async (id) => (rows.has(id) ? { id, field_lead_source_id: SOURCE.id, visitor_id: null, correlation_id: 'c', created_at: NOW, is_internal: false, is_scanner: false, visit_count: 1 } : null), resume: async () => { throw new Error('unused'); }, markScannerBurst: async () => { throw new Error('unused'); } }, sources: {} as never },
    sourceById: async (id) => (id === SOURCE.id ? SOURCE as never : null),
    store,
    bridge: bridge as unknown as BridgeDeps,
    send,
    now: () => clock,
    token: () => { n += 1; return `tok${String(n).padStart(29, '0')}`; },
    baseUrl: BASE,
  };
  return { rows, deps, bridge, send, delivered, leads, setNow: (d: Date) => { clock = d; } };
}

export const answered = async (w: ReturnType<typeof world>) => {
  const r = await answerSession(SID, 'We are a construction company in Plano. Our estimates take forever.', 'c', w.deps.answers);
  if (r.status !== 'ok' || !r.opportunities.some((o) => o.key === KEY)) throw new Error('fixture: the answer did not offer faster estimates');
};
