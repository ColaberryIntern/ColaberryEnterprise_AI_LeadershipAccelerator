/**
 * Voice runtime wiring (VS2.3): the production dependencies for the engines, built lazily so a
 * process with every voice flag off creates nothing (no worker, no Anthropic client, no timers).
 *
 *   - One SessionWorker per process, with SIGTERM drain (20 s deadline).
 *   - Tool runs are written to voice_tool_runs idempotently (ON CONFLICT on (call_id, idempotency_key)),
 *     with up to 3 attempts and backoff, so a committed action survives a brief database blip
 *     (carry from VS2.2). After that it is logged as voice_tool_record_lost for manual triage.
 *   - The answer TwiML for a call depends on its engine (voice_calls.engine): ConversationRelay for
 *     Engine A, a bidirectional Media Stream for Engine B (VS2.4).
 *   - Engine B's model connection: wss to OpenAI Realtime with the server-side OPENAI_API_KEY, a 10 s
 *     handshake timeout, and no retry (a reconnect mid-call would lose the conversation; the call ends).
 */
import type { Server } from 'http';
import WebSocket from 'ws';
import { performance } from 'perf_hooks';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { loadVoiceConfig } from '../voiceConfig';
import { installSigtermDrain, SessionWorker, type WorkerDeps } from '../session/sessionWorker';
import { mintToken } from '../twilio/correlationToken';
import { relayActionUrl } from './relayAction';
import { appendCallEvents, consumeToken, recomputeCall } from '../twilio/voiceCallStore';
import { CONTRACT_VERSION } from '../contracts/schemas';
import { createClaudeVoiceLlm } from './claudeVoiceLlm';
import { createOpenAiVoiceLlm } from './openaiVoiceLlm';
import { engineAModel } from '../voiceConfig';
import type { RelayDeps } from './conversationRelayEngine';
import { buildRelayTwiml } from './relayProtocol';
import { ToolBroker } from './toolBroker';
import { liveProfile, type VoiceProfile } from './voiceProfiles';
import { resolveSession, unpinSession } from '../rollout/callSessions';
import { tapVoiceLog, voiceOps } from '../ops/opsMetrics';
import { guardLlm, guardRealtime, realtimeAvailable } from '../ops/providerGuards';
import { runOpsSweep } from '../ops/opsSweep';
import { productionOptOutDeps, reconcileOptOuts, recordOptOut } from '../optout/optOut';
import { ACTION_TOKEN_TTL_SECONDS, CONNECT_ACTION_PATH } from '../transfer/humanTransfer';
import { completeDirectCall, reconcileDirectCompletions, rememberTranscript } from '../postcall/directCompletionRuntime';
import { attachVoiceWsServer, RELAY_PATH, STREAM_PATH } from './voiceWsServer';
import { registeredToolsFor, relayTools, slotTools } from './engineTools';
import type { ModelHandlers, RealtimeDeps, SocketLike } from './realtime/openaiRealtimeEngine';
import { buildStreamTwiml } from './realtime/streamProtocol';
import { meterSinkFor } from '../metering/meterStore';
import { onMockTranscript } from '../phoneMock/phoneMockCoach';
import { sweepPhoneMocks } from '../phoneMock/phoneMockStore';
import { sweepPackCalls } from '../../solutionPacks/packCall/packCallStore';
import { onJobRequestTranscript, retryJobRequestEmails } from '../postcall/jobRequestEmail';

const HANGUP = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
const log = (line: Record<string, unknown>): void => {
  (line.level === 'error' || line.level === 'warn' ? console.warn : console.log)(JSON.stringify(tapVoiceLog(line)));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * What the Trust Center shows for a tool call: the broker REFUSED it (unknown or unpermitted tool,
 * invalid input) = denied; it was allowed but failed or timed out = failed; otherwise it ran.
 */
export function toolVerdict(rec: { committed: boolean; errorClass?: string }): { decision: 'allowed' | 'denied'; status: string } {
  if (rec.errorClass === 'UnknownTool' || rec.errorClass === 'ValidationError' || rec.errorClass === 'CallerNotVerified') return { decision: 'denied', status: 'refused' };
  if (rec.errorClass) return { decision: 'allowed', status: 'failed' };
  return { decision: 'allowed', status: rec.committed ? 'committed' : 'completed' };
}

/** Write that the AI session is up (the evidence silent-audio alerts and success rates rest on). Never throws. */
export async function recordSessionStarted(callId: string): Promise<void> {
  unpinSession(callId); // the live session holds its own copy now
  try {
    await appendCallEvents([{ contractVersion: CONTRACT_VERSION, eventKey: 'session:started', callId, source: 'session', state: 'session_active', occurredAt: new Date().toISOString() }]);
    await recomputeCall(callId);
  } catch (e) {
    log({ level: 'error', event: 'voice_session_event_failed', outcome: 'failure', error_class: (e as Error).name || 'DatabaseError', call_id: callId });
  }
}

/** Sweep while a direct engine is on, and for a day after its last call: turning the engine off must not stop the watching. */
async function watching(): Promise<boolean> {
  const c = loadVoiceConfig();
  if (c.valid && (c.VOICE_STUDIO_ENABLED || c.VOICE_TEST_ENABLED)) return true;
  const [r] = await sequelize.query<{ any: boolean }>("SELECT EXISTS (SELECT 1 FROM voice_calls WHERE engine IN ('conversation_relay','openai_realtime') AND created_at > NOW() - INTERVAL '24 hours') AS any", { type: QueryTypes.SELECT });
  return Boolean(r?.any);
}

/** Idempotent tool-run insert with bounded retry. Exported for tests. */
export async function persistToolRun(callId: string, rec: { toolCallId: string; name: string; turnId: number; committed: boolean; afterClose: boolean; errorClass?: string },
  exec: (sql: string, replacements: Record<string, unknown>) => Promise<unknown> = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.INSERT }),
  attempts = 3, backoffMs = 200): Promise<boolean> {
  const t0 = Date.now();
  for (let i = 1; i <= attempts; i++) {
    try {
      await exec(
        `INSERT INTO voice_tool_runs (tenant_id, call_id, turn_index, tool_name, idempotency_key, auth_decision, status, ended_at)
         SELECT c.tenant_id, c.id, :turn, :name, :key, :decision, :status, NOW() FROM voice_calls c WHERE c.id = :callId
         ON CONFLICT (call_id, idempotency_key) DO NOTHING`,
        { callId, turn: rec.turnId, name: rec.name, key: rec.toolCallId, ...toolVerdict(rec) },
      );
      voiceOps.operation('database.tool_run', 'success', Date.now() - t0, i - 1);
      return true;
    } catch (e) {
      if (i === attempts) {
        voiceOps.operation('database.tool_run', 'failure', Date.now() - t0, i - 1);
        log({ level: 'error', event: 'voice_tool_record_lost', outcome: 'failure', error_class: (e as { name?: string })?.name || 'DatabaseError', call_id: callId, tool_call_id: rec.toolCallId, committed: rec.committed, after_close: rec.afterClose });
        return false;
      }
      await sleep(backoffMs * 2 ** (i - 1));
    }
  }
  return false;
}

let worker: SessionWorker | null = null;
function getWorker(): SessionWorker {
  if (worker) return worker;
  const deps: WorkerDeps = {
    now: () => performance.now(),
    log,
    // Carrier-side reconcile (ask Twilio what happened) arrives with the Test Lab reconciler (VS2.5).
    reconcile: async (s) => { log({ level: 'warn', event: 'voice_reconcile_needed', outcome: 'partial', call_id: s.callId, state: s.state }); },
    recordTool: (callId, rec) => { void persistToolRun(callId, rec); },
  };
  worker = new SessionWorker(deps);
  installSigtermDrain(worker, process, 20_000);
  return worker;
}

async function callMatches(callId: string, callSid: string): Promise<boolean> {
  const rows = await sequelize.query<{ provider_call_id: string | null }>('SELECT provider_call_id FROM voice_calls WHERE id = :callId', { replacements: { callId }, type: QueryTypes.SELECT });
  return rows.length === 1 && (rows[0].provider_call_id === null || rows[0].provider_call_id === callSid);
}

export function relayDeps(): RelayDeps {
  const c = loadVoiceConfig();
  return {
    worker: getWorker(),
    llm: guardLlm(c.VOICE_ENGINE_A_PROVIDER === 'openai' ? createOpenAiVoiceLlm(engineAModel(c)) : createClaudeVoiceLlm(engineAModel(c)), c.VOICE_ENGINE_A_PROVIDER),
    broker: relayBroker,
    profile: liveProfile(),
    sessionFor: (callId) => sessionFor(callId, relayTools),
    onSessionStarted: (callId) => { void recordSessionStarted(callId); },
    onOptOut: (callId) => { void recordOptOut(callId, productionOptOutDeps()); }, // never throws
    accountSid: () => process.env.TWILIO_ACCOUNT_SID || undefined,
    consumeSessionRef: consumeToken,
    callMatches,
    now: () => Date.now(),
    log,
    // VS3.2: the session hands its transcript to post-call, which records the completion exactly once.
    onTranscript: (callId, transcript) => { rememberTranscript(callId, transcript); completeDirectCall(callId); void onMockTranscript(callId, transcript, undefined, log); void onJobRequestTranscript(callId, transcript); },
    meterSink: (callId) => meterSinkFor(callId, log),
    llmProvider: c.VOICE_ENGINE_A_PROVIDER,
  };
}

// The per-engine tool lists live in engineTools.ts (shared with the Test Lab without a circular import).
export const slotTool = () => new ToolBroker(slotTools());
export const relayBroker = () => new ToolBroker(relayTools());
export { registeredToolsFor };

/** VS4.5: a test call speaks the frozen test profile; a real call speaks what was pinned when it was dialed, or nothing. */
async function sessionFor(callId: string, testTools: () => ReturnType<typeof relayTools>): Promise<{ profile: VoiceProfile; broker: ToolBroker } | null> {
  const s = resolveSession(await callMode(callId), testTools);
  if (!s) {
    log({ level: 'error', event: 'voice_session_profile_missing', outcome: 'failure', error_class: 'SessionProfileMissing', call_id: callId });
    return null;
  }
  const broker = s.held.length ? new ToolBroker([...s.tools], undefined, { agentName: s.agentKey, surface: 'voice_call', held: s.held }) : new ToolBroker([...s.tools]);
  if (s.profile.maxToolCalls !== undefined) broker.limitCalls(s.profile.maxToolCalls); // AB2: the agent's own per-call limit
  return { profile: s.profile, broker };
}

async function callMode(callId: string): Promise<{ id: string; testMode: boolean } | null> {
  const [r] = await sequelize.query<{ test_mode: boolean }>('SELECT test_mode FROM voice_calls WHERE id = :callId', { replacements: { callId }, type: QueryTypes.SELECT });
  return r ? { id: callId, testMode: r.test_mode } : null;
}

/** Open the OpenAI Realtime WebSocket. The key never leaves the server and is never logged. */
export function connectOpenAiRealtime(model: string, h: ModelHandlers): SocketLike {
  const ws = new WebSocket(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, {
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY ?? ''}` },
    handshakeTimeout: 10_000,
    maxPayload: 4 * 1024 * 1024,
  });
  const pending: string[] = [];
  ws.on('open', () => { for (const m of pending.splice(0)) ws.send(m); });
  ws.on('message', (data: Buffer) => h.onMessage(data));
  ws.on('close', (code: number) => h.onClose(`code_${code}`));
  ws.on('error', (e: Error) => { log({ level: 'warn', event: 'voice_realtime_socket_error', outcome: 'failure', error_class: e.name || 'SocketError' }); });
  return {
    send: (t) => { if (ws.readyState === ws.OPEN) ws.send(t); else if (ws.readyState === ws.CONNECTING && pending.length < 200) pending.push(t); },
    close: (code) => { if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(code ?? 1000); },
  };
}

export function realtimeDeps(): RealtimeDeps {
  const c = loadVoiceConfig();
  return {
    worker: getWorker(),
    broker: slotTool,
    profile: liveProfile(),
    sessionFor: (callId) => sessionFor(callId, slotTools),
    voice: c.VOICE_REALTIME_VOICE,
    accountSid: () => process.env.TWILIO_ACCOUNT_SID || undefined,
    consumeSessionRef: consumeToken,
    callMatches,
    connectModel: guardRealtime((h) => connectOpenAiRealtime(c.VOICE_ENGINE_B_MODEL, h)),
    modelAvailable: () => realtimeAvailable(),
    onSessionStarted: (callId) => { void recordSessionStarted(callId); },
    meterSink: (callId) => meterSinkFor(callId, log),
    now: () => Date.now(),
    log,
  };
}

/** The answer TwiML for a connected call, by its engine. Unknown or unsupported engine: hang up. */
export async function connectTwimlFor(callId: string): Promise<string> {
  const c = loadVoiceConfig();
  const rows = await sequelize.query<{ engine: string; test_mode: boolean; purpose: string | null }>('SELECT engine, test_mode, purpose FROM voice_calls WHERE id = :callId', { replacements: { callId }, type: QueryTypes.SELECT });
  const session = rows[0] ? resolveSession({ id: callId, testMode: rows[0].test_mode }, () => []) : null;
  if (rows[0] && !session) {
    log({ level: 'error', event: 'voice_session_profile_missing', outcome: 'failure', error_class: 'SessionProfileMissing', call_id: callId });
    return HANGUP;
  }
  if (session && rows[0]?.engine === 'conversation_relay' && c.VOICE_WS_BASE_URL) {
    return buildRelayTwiml({
      wsUrl: new URL(RELAY_PATH, c.VOICE_WS_BASE_URL).toString(),
      sessionRef: mintToken(callId, 'session', 120),
      welcomeGreeting: session.profile.greeting,
      language: session.profile.language,
      voice: session.profile.voice ?? c.VOICE_RELAY_VOICE, // AB1.2: the agent's own voice, else the server default
      // AB3.4: a browser test call gets no action (no hand-off; the action route needs a phone number we own).
      actionUrl: relayActionUrl(rows[0].purpose, c.VOICE_PUBLIC_BASE_URL, CONNECT_ACTION_PATH, () => mintToken(callId, 'status', ACTION_TOKEN_TTL_SECONDS)),
    });
  }
  if (rows[0]?.engine === 'openai_realtime' && c.VOICE_WS_BASE_URL) {
    return buildStreamTwiml(new URL(STREAM_PATH, c.VOICE_WS_BASE_URL).toString(), mintToken(callId, 'session', 120));
  }
  log({ level: 'warn', event: 'voice_connect_unsupported_engine', outcome: 'skipped', error_class: 'UnsupportedEngine', call_id: callId, engine: rows[0]?.engine ?? null });
  return HANGUP;
}

/** VS3.2: how often the post-call sweep looks for ended calls whose completion never got recorded. */
export const POSTCALL_SWEEP_MS = 5 * 60 * 1000;

/** Called once at boot with the HTTP server. Cheap when voice is off: the upgrade handler only reads config per request. */

export function installVoiceRuntime(server: Server): void {
  attachVoiceWsServer(server, { relay: relayDeps, stream: realtimeDeps }, log);
  // Reconcile, do not trust delivery: Twilio does not redeliver status callbacks. The sweep is a
  // no-op unless a direct engine is switched on, checked on every tick so a flag flip needs no restart.
  const sweep = setInterval(() => {
    void sweepOnce();
  }, POSTCALL_SWEEP_MS);
  sweep.unref();
}

/** One pass of everything the sweep does. Never throws. Exported for tests. */
export async function sweepOnce(): Promise<boolean> {
  try {
    // Always, even with voice off: a stale phone mock's number is cleared and 30-day-old transcripts removed.
    await sweepPhoneMocks().then((r) => { if (r.stale || r.purged) log({ level: 'info', event: 'voice_phone_mock_sweep', outcome: 'success', stale: r.stale, purged: r.purged }); },
      (e: Error) => log({ level: 'error', event: 'voice_phone_mock_sweep_failed', outcome: 'failure', error_class: e.name || 'DatabaseError' }));
    // Solution Pack "Call me now" (SP1.10): expire stale codes, end stale dials, and clear their numbers. Always, like the mock sweep.
    await sweepPackCalls().then((n) => { if (n) log({ level: 'info', event: 'solution_pack_call_sweep', outcome: 'success', changed: n }); },
      (e: Error) => log({ level: 'error', event: 'solution_pack_call_sweep_failed', outcome: 'failure', error_class: e.name || 'DatabaseError' }));
    if (!(await watching())) return false;
    await runOpsSweep(); // before the reconcilers, so it sees what they have not fixed yet; never throws
    await reconcileOptOuts().catch((e: Error) => log({ level: 'error', event: 'voice_opt_out_sweep_failed', outcome: 'failure', error_class: e.name || 'Error' }));
    await reconcileDirectCompletions().catch((e: Error) => log({ level: 'error', event: 'voice_postcall_sweep_failed', outcome: 'failure', error_class: e.name || 'Error' }));
    // Auto-shop demo: retry a job-request email whose send failed, while the transcript is still held (3 tries, then dead).
    await retryJobRequestEmails().catch((e: Error) => log({ level: 'error', event: 'job_request_email_sweep_failed', outcome: 'failure', error_class: e.name || 'Error' }));
    // AB3.3: post-call webhooks (enqueue once per hook and call, send due deliveries, dead-letter after 5 tries).
    await import('../webhooks/postCallHookStore').then((m) => m.runProductionPostCallHooks(log))
      .catch((e: Error) => log({ level: 'error', event: 'voice_post_call_hooks_failed', outcome: 'failure', error_class: e.name || 'Error' }));
    return true;
  } catch (e) {
    log({ level: 'error', event: 'voice_sweep_failed', outcome: 'failure', error_class: (e as Error).name || 'DatabaseError' });
    return false;
  }
}
