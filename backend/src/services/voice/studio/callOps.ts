/**
 * AB2.3: the call-detail actions that touch people's words or live calls.
 *
 * Transcript: a call's transcript exists only where the post-call record stored it (communication_logs,
 * for calls tied to a lead). Test calls keep none (M1: no recording). Reading one writes an audit row
 * FIRST; if that row cannot be written the transcript is not shown (every view is logged, or there is no
 * view). The text is redacted (transcriptRedact.ts: any 7+ digit run in any shape, spelled or not; emails; URLs to host; key-like strings).
 *
 * Live calls and hang-up: any in-progress call on one of OUR engines (Engine A or B; a Synthflow call is
 * not ours to end) can be hung up through Twilio by a full admin. Ended, not-yet-dialed and legacy calls
 * are refused. One attempt, no retry: Twilio's "already gone" counts as ended (hangupThroughCarrier). A
 * successful hang-up writes an audit row; a failed one is logged with its class.
 */
import { redactTranscript } from './transcriptRedact';
import { TERMINAL_STATES } from '../contracts/schemas';

export const OUR_ENGINES: ReadonlySet<string> = new Set(['conversation_relay', 'openai_realtime']);

export interface LiveCallRow { id: string; engine: string; direction: string; state: string; purpose: string; test_mode: boolean; created_at: string; answered_at: string | null }

export interface CallOpsDeps {
  liveCalls: () => Promise<LiveCallRow[]>;
  lookup: (callId: string) => Promise<{ engine: string; state: string; provider_call_id: string | null } | null>;
  hangup: (providerCallId: string) => Promise<void>;
  transcriptRow: (callId: string) => Promise<{ logged: boolean; transcript: string | null } | null>;
  audit: (actor: string, action: string, callId: string, detail: object) => Promise<void>;
  log: (line: Record<string, unknown>) => void;
}

export type OpsResult = { status: number; body: Record<string, unknown> };

export async function readTranscript(callId: string, actor: string, d: CallOpsDeps): Promise<OpsResult> {
  const row = await d.transcriptRow(callId);
  if (!row) return { status: 404, body: { error: 'NotFound' } };
  if (!row.logged || !row.transcript || !row.transcript.trim()) {
    return { status: 200, body: { available: false, reason: row.logged ? 'no_transcript_stored' : 'test_or_unlogged_call' } };
  }
  await d.audit(actor, 'voice_transcript_viewed', callId, { chars: row.transcript.length }); // throws -> no view
  return { status: 200, body: { available: true, text: redactTranscript(row.transcript) } };
}

export async function hangUpCall(callId: string, actor: string, d: CallOpsDeps): Promise<OpsResult> {
  const c = await d.lookup(callId);
  if (!c) return { status: 404, body: { error: 'NotFound' } };
  if (!OUR_ENGINES.has(c.engine)) return { status: 409, body: { error: 'NotHangable', reason: 'not_our_engine' } };
  if (TERMINAL_STATES.has(c.state as never)) return { status: 409, body: { error: 'NotHangable', reason: 'already_ended' } };
  if (!c.provider_call_id) return { status: 409, body: { error: 'NotHangable', reason: 'not_dialed_yet' } };
  try {
    await d.hangup(c.provider_call_id);
  } catch (e) {
    const raw = (e as { errorClass?: string; name?: string })?.errorClass ?? (e as Error).name ?? 'UpstreamUnavailable';
    const errorClass = raw === 'AbortError' ? 'TimeoutError' : raw; // the carrier's 10 s abort is a timeout
    d.log({ level: 'error', service: 'voice-studio', event: 'voice_call_hangup_failed', outcome: 'failure', error_class: errorClass, call_id: callId });
    return { status: 502, body: { error: errorClass } };
  }
  await d.audit(actor, 'voice_call_hung_up', callId, { state: c.state, engine: c.engine });
  d.log({ level: 'info', service: 'voice-studio', event: 'voice_call_hung_up', outcome: 'success', call_id: callId });
  return { status: 200, body: { hungUp: true } };
}

export function productionCallOpsDeps(): CallOpsDeps {
  /* eslint-disable @typescript-eslint/no-var-requires -- lazy: the database and carrier load on first use */
  const { QueryTypes } = require('sequelize') as typeof import('sequelize');
  const db = () => (require('../../../config/database') as typeof import('../../../config/database')).sequelize;
  const active = [...TERMINAL_STATES].map((s) => `'${s}'`).join(','); // a fixed, code-owned list, not input
  return {
    liveCalls: () => db().query<LiveCallRow>(
      `SELECT id, engine, direction, state, purpose, test_mode, created_at, answered_at FROM voice_calls
        WHERE engine IN ('conversation_relay', 'openai_realtime') AND state NOT IN (${active}) AND created_at > NOW() - INTERVAL '3 hours'
        ORDER BY created_at DESC LIMIT 100`, { type: QueryTypes.SELECT }),
    lookup: async (callId) => (await db().query<{ engine: string; state: string; provider_call_id: string | null }>(
      'SELECT engine, state, provider_call_id FROM voice_calls WHERE id = :callId', { replacements: { callId }, type: QueryTypes.SELECT }))[0] ?? null,
    hangup: (sid) => (require('../gateway/directEngineProvider') as typeof import('../gateway/directEngineProvider')).hangupThroughCarrier(sid),
    transcriptRow: async (callId) => {
      const [r] = await db().query<{ logged: boolean; transcript: string | null }>(
        `SELECT (l.id IS NOT NULL) AS logged, l.provider_response->>'transcript' AS transcript
           FROM voice_calls c LEFT JOIN communication_logs l ON l.id = c.communication_log_id WHERE c.id = :callId`,
        { replacements: { callId }, type: QueryTypes.SELECT });
      return r ?? null;
    },
    audit: (actor, action, callId, detail) => (require('../ops/voiceAudit') as typeof import('../ops/voiceAudit')).voiceAudit({ actor, action, entity: 'voice_call', id: callId, newValues: detail }),
    log: (line) => (line.level === 'error' ? console.warn : console.log)(JSON.stringify(line)),
  };
}
