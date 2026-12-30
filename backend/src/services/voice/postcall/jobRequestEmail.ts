/**
 * Auto-shop phone demo: after an INBOUND call on a demo agent ends, email a plain-text "New job request"
 * summary to a fixed internal recipient. Post-call only: nothing here runs while the caller is on the line,
 * and the voice tool policy is untouched (consequential tools still never run on a call).
 *
 * Which calls: the call's pinned version (voice_calls.profile_version_id, recorded by inbound assignment)
 * resolves to an agent key; only keys in JOB_REQUEST_EMAIL_AGENTS send, and only on inbound calls. The
 * recipient is a code constant (a console edit cannot redirect it) and must be @colaberry.com, which is
 * also what makes the 'staff' purpose exempt from the kill switch (emailPurpose.ts, D13).
 *
 * Once per call: voice_job_request_emails, one row per call (unique call_id). Only the holder of a claim
 * sends; a claim is a 2-minute lease that counts an attempt. `claimed` + attempts < 3 + lease expired is
 * what the 5-minute voice sweep retries (retryJobRequestEmails).
 *
 * Failure modes handled:
 *   - extraction fails (no key, timeout, bad JSON): the email still goes, every field "(not captured)",
 *     plus a 1,500-character transcript excerpt with digit runs hidden (redactTranscript);
 *   - the send fails: the row stays claimed and the sweep retries while the transcript is still held
 *     (30 minutes, in memory); on the 3rd failure, or with the transcript gone, the row goes `dead` and
 *     `job_request_email_dead` is logged with the call id and error class;
 *   - any database error: logged with its class; this module never throws into the call path.
 * Not handled (documented): a backend restart between hang-up and the first send loses the transcript,
 * so no row is ever claimed and no email goes. The demo runbook says: no deploys during a demo.
 *
 * Logs carry only the call id, outcome and error class: never the transcript or the extracted details.
 */
import { z } from 'zod';
import type { LlmCall } from '../../careerPrep/careerPrepLlm';
import { redactTranscript } from '../studio/transcriptRedact';

/** agent_key -> recipient. Internal addresses only (a test enforces the domain). */
export const JOB_REQUEST_EMAIL_AGENTS: Readonly<Record<string, string>> = Object.freeze({
  'demo-auto-shop-front-desk': 'ali@colaberry.com',
});
export const MAX_SEND_ATTEMPTS = 3;
export const PROMPT_VERSION = 'voice-job-request-extract-v1';
export const MAX_TRANSCRIPT_CHARS = 12_000;
export const MAX_FIELD_CHARS = 200;
export const EXCERPT_CHARS = 1_500;
const NOT_CAPTURED = '(not captured)';

export interface JobRequestCall {
  id: string;
  tenant_id: string;
  direction: string | null;
  profile_version_id: string | null;
  agent_key: string | null;
}

export interface JobDetails {
  caller_name: string | null;
  callback_number_spoken: string | null;
  vehicle: string | null;
  problem: string | null;
  preferred_time: string | null;
  wants_human: string | null;
}

export interface JobRequestDeps {
  loadCall: (callId: string) => Promise<JobRequestCall | null>;
  /** INSERT ... ON CONFLICT (call_id) DO NOTHING: the once-per-call row. */
  ensureRow: (call: JobRequestCall) => Promise<void>;
  /** Take the lease and count an attempt; null when someone else holds it, it is done, or attempts are spent. */
  claim: (callId: string) => Promise<{ attempts: number } | null>;
  markSent: (callId: string) => Promise<void>;
  /** Keep the row claimed (the lease runs out and the sweep retries), remembering the error class. */
  recordFailure: (callId: string, errorClass: string) => Promise<void>;
  markDead: (callId: string, errorClass: string) => Promise<void>;
  /** Claimed rows whose lease has expired with attempts left, oldest first. */
  dueRetries: (limit: number) => Promise<string[]>;
  extract: LlmCall;
  send: (mail: { to: string; subject: string; text: string }) => Promise<void>;
  transcriptFor: (callId: string) => string;
  now: () => Date;
  log: (line: Record<string, unknown>) => void;
}

const errorClassOf = (e: unknown): string => (e as { name?: string })?.name || 'Error';

/** The recipient for a call, or null when it must not send. Pure. */
export function recipientFor(call: JobRequestCall | null): string | null {
  if (!call || call.direction !== 'inbound' || !call.profile_version_id || !call.agent_key) return null;
  return Object.prototype.hasOwnProperty.call(JOB_REQUEST_EMAIL_AGENTS, call.agent_key) ? JOB_REQUEST_EMAIL_AGENTS[call.agent_key] : null;
}

const Field = z.union([z.string(), z.boolean(), z.null()]).optional()
  .transform((v) => (v === undefined || v === null ? null : typeof v === 'boolean' ? (v ? 'yes' : 'no') : v.replace(/\s+/g, ' ').trim().slice(0, MAX_FIELD_CHARS) || null));
const DetailsSchema = z.object({
  caller_name: Field, callback_number_spoken: Field, vehicle: Field, problem: Field, preferred_time: Field, wants_human: Field,
});

/** Parse the model's reply into bounded fields; null when it is not usable JSON. Pure. */
export function parseJobDetails(raw: string | null): JobDetails | null {
  if (!raw) return null;
  try {
    const parsed = DetailsSchema.safeParse(JSON.parse(raw.replace(/^```(json)?|```$/g, '').trim()));
    return parsed.success ? (parsed.data as JobDetails) : null;
  } catch {
    return null; // not JSON: the caller falls back to "(not captured)" plus an excerpt
  }
}

export const EXTRACT_SYSTEM = `You read the transcript of a phone call to an auto-repair shop's front desk (Agent = the shop's AI assistant, Caller = the customer).
Extract what the CALLER said. Use only the caller's own words; never guess or invent. If something was not said, use null.
Reply with JSON only:
{"caller_name": string|null, "callback_number_spoken": string|null, "vehicle": string|null, "problem": string|null, "preferred_time": string|null, "wants_human": "yes"|"no"|null}
- callback_number_spoken: the number exactly as the caller said it (digits or words).
- vehicle: year, make and model as said.
- wants_human: "yes" only if the caller asked to speak with a person.`;

const fmtCentral = (d: Date): string =>
  `${d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })} CT`;

/** The plain-text email. Pure. */
export function renderJobRequestEmail(call: JobRequestCall, details: JobDetails | null, transcript: string, at: Date): { subject: string; text: string } {
  const v = (x: string | null | undefined) => (details && x ? x : NOT_CAPTURED);
  const subject = `New job request: ${details?.vehicle ? details.vehicle.slice(0, 80) : 'vehicle not captured'} (demo line)`;
  const lines = [
    'New job request from the demo phone line',
    '',
    `Caller name: ${v(details?.caller_name)}`,
    `Callback number (as spoken): ${v(details?.callback_number_spoken)}`,
    `Vehicle: ${v(details?.vehicle)}`,
    `Problem: ${v(details?.problem)}`,
    `Preferred time: ${v(details?.preferred_time)}`,
    `Asked for a person: ${v(details?.wants_human)}`,
    '',
    `Call ended: ${fmtCentral(at)}`,
    `Call id: ${call.id}`,
    `Agent version: ${call.profile_version_id ?? 'unknown'}`,
  ];
  if (!details) {
    const excerpt = redactTranscript(transcript.slice(0, EXCERPT_CHARS)).trim();
    lines.push('', 'The details could not be read automatically. Transcript excerpt (numbers hidden):', excerpt || '(empty)');
  }
  return { subject, text: lines.join('\n') };
}

async function extractDetails(transcript: string, d: JobRequestDeps, callId: string): Promise<JobDetails | null> {
  if (!transcript.trim()) return null;
  try {
    return parseJobDetails(await d.extract(PROMPT_VERSION, EXTRACT_SYSTEM, `TRANSCRIPT:\n${transcript.slice(0, MAX_TRANSCRIPT_CHARS)}`, 400, { timeoutMs: 20_000, maxRetries: 0 }));
  } catch (e) {
    d.log({ level: 'warn', event: 'job_request_extract_failed', outcome: 'partial', error_class: errorClassOf(e), call_id: callId });
    return null;
  }
}

export type SendOutcome = 'sent' | 'skipped' | 'not_claimed' | 'retry_later' | 'dead';

/**
 * Claim, extract, send, record. The claim is taken BEFORE the model call, so a second hand-off of the
 * same call never spends a model call or sends twice.
 */
export async function sendJobRequestEmail(callId: string, transcript: string, d: JobRequestDeps): Promise<SendOutcome> {
  const call = await d.loadCall(callId);
  const to = recipientFor(call);
  if (!call || !to) return 'skipped';
  await d.ensureRow(call);
  const claim = await d.claim(callId);
  if (!claim) return 'not_claimed';
  const details = await extractDetails(transcript, d, callId);
  const mail = renderJobRequestEmail(call, details, transcript, d.now());
  try {
    await d.send({ to, ...mail });
    await d.markSent(callId);
    d.log({ level: 'info', event: 'job_request_email_sent', outcome: details ? 'success' : 'partial', call_id: callId, attempts: claim.attempts });
    return 'sent';
  } catch (e) {
    const errorClass = errorClassOf(e);
    if (claim.attempts >= MAX_SEND_ATTEMPTS) {
      await d.markDead(callId, errorClass);
      d.log({ level: 'error', event: 'job_request_email_dead', outcome: 'failure', error_class: errorClass, call_id: callId, attempts: claim.attempts });
      return 'dead';
    }
    await d.recordFailure(callId, errorClass);
    d.log({ level: 'warn', event: 'job_request_email_failed', outcome: 'failure', error_class: errorClass, call_id: callId, attempts: claim.attempts });
    return 'retry_later';
  }
}

/** The relay's transcript hand-off. Not a demo inbound call = nothing happens. Never throws. */
export async function onJobRequestTranscript(callId: string, transcript: string, d: JobRequestDeps = productionJobRequestDeps()): Promise<void> {
  try {
    await sendJobRequestEmail(callId, transcript, d);
  } catch (e) {
    d.log({ level: 'error', event: 'job_request_email_error', outcome: 'failure', error_class: errorClassOf(e), call_id: callId });
  }
}

export const RETRY_LIMIT = 20;

/** Sweep step: retry claimed rows whose lease ran out. A row whose transcript is gone goes `dead`. Returns how many it tried. */
export async function retryJobRequestEmails(d: JobRequestDeps = productionJobRequestDeps(), limit = RETRY_LIMIT): Promise<number> {
  const ids = await d.dueRetries(limit);
  for (const id of ids) {
    try {
      const transcript = d.transcriptFor(id);
      if (!transcript) {
        await d.markDead(id, 'TranscriptGone');
        d.log({ level: 'error', event: 'job_request_email_dead', outcome: 'failure', error_class: 'TranscriptGone', call_id: id });
        continue;
      }
      await sendJobRequestEmail(id, transcript, d);
    } catch (e) {
      d.log({ level: 'error', event: 'job_request_email_error', outcome: 'failure', error_class: errorClassOf(e), call_id: id });
    }
  }
  return ids.length;
}

/* ------------------------------------------------------------------ */
/*  Production wiring (lazy requires, like the rest of the voice runtime) */
/* ------------------------------------------------------------------ */

export function productionJobRequestDeps(): JobRequestDeps {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const db = () => (require('../../../config/database') as typeof import('../../../config/database')).sequelize;
  const { QueryTypes } = require('sequelize') as typeof import('sequelize');
  const q = async <T extends object>(sql: string, replacements: Record<string, unknown>): Promise<T[]> =>
    db().query<T>(sql, { replacements, type: QueryTypes.SELECT });
  const exec = async (sql: string, replacements: Record<string, unknown>): Promise<void> => { await db().query(sql, { replacements }); };
  return {
    loadCall: async (callId) => (await q<JobRequestCall>(
      `SELECT c.id, c.tenant_id, c.direction, c.profile_version_id, p.agent_key
         FROM voice_calls c
         LEFT JOIN voice_agent_versions v ON v.id = c.profile_version_id
         LEFT JOIN voice_agent_profiles p ON p.id = v.profile_id
        WHERE c.id = :callId`, { callId }))[0] ?? null,
    ensureRow: (call) => exec(
      `INSERT INTO voice_job_request_emails (tenant_id, call_id) VALUES (:tenantId, :callId) ON CONFLICT (call_id) DO NOTHING`,
      { tenantId: call.tenant_id, callId: call.id }),
    claim: async (callId) => (await q<{ attempts: number }>(
      `UPDATE voice_job_request_emails SET claimed_at = NOW(), attempts = attempts + 1, updated_at = NOW()
        WHERE call_id = :callId AND state = 'claimed' AND attempts < :max
          AND (claimed_at IS NULL OR claimed_at < NOW() - INTERVAL '2 minutes')
        RETURNING attempts`, { callId, max: MAX_SEND_ATTEMPTS }))[0] ?? null,
    markSent: (callId) => exec(`UPDATE voice_job_request_emails SET state = 'sent', sent_at = NOW(), updated_at = NOW() WHERE call_id = :callId`, { callId }),
    recordFailure: (callId, errorClass) => exec(`UPDATE voice_job_request_emails SET last_error_class = :errorClass, updated_at = NOW() WHERE call_id = :callId`, { callId, errorClass: errorClass.slice(0, 80) }),
    markDead: (callId, errorClass) => exec(`UPDATE voice_job_request_emails SET state = 'dead', last_error_class = :errorClass, updated_at = NOW() WHERE call_id = :callId AND state <> 'sent'`, { callId, errorClass: errorClass.slice(0, 80) }),
    dueRetries: async (limit) => (await q<{ call_id: string }>(
      `SELECT call_id FROM voice_job_request_emails
        WHERE state = 'claimed' AND attempts >= 1 AND attempts < :max AND claimed_at < NOW() - INTERVAL '2 minutes'
        ORDER BY created_at LIMIT :limit`, { max: MAX_SEND_ATTEMPTS, limit })).map((r) => r.call_id),
    extract: (...args) => (require('../../careerPrep/careerPrepLlm') as typeof import('../../careerPrep/careerPrepLlm')).careerPrepChat(...args),
    send: async (mail) => {
      const { guardedSendMail } = require('../../emailService') as typeof import('../../emailService');
      const { env } = require('../../../config/env') as typeof import('../../../config/env');
      const info = await guardedSendMail({ from: `"Colaberry Voice Demo" <${env.emailFrom}>`, to: mail.to, subject: mail.subject, text: mail.text }, 'staff');
      if (typeof info?.response === 'string' && info.response.startsWith('blocked_by_kill_switch')) {
        throw Object.assign(new Error('blocked by the kill switch'), { name: 'KillSwitchBlocked' });
      }
    },
    transcriptFor: (callId) => (require('./directCompletionRuntime') as typeof import('./directCompletionRuntime')).transcriptFor(callId),
    now: () => new Date(),
    log: (line) => {
      const { tapVoiceLog } = require('../ops/opsMetrics') as typeof import('../ops/opsMetrics');
      const out = JSON.stringify(tapVoiceLog({ service: 'voice-postcall', ...line }));
      if (line.level === 'error' || line.level === 'warn') console.warn(out); else console.log(out);
    },
  };
  /* eslint-enable @typescript-eslint/no-var-requires */
}
