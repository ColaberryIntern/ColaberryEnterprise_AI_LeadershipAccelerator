/**
 * AB3.4: the two Twilio webhooks behind a console browser test call, set as the Voice URL and Status Callback of
 * our one TwiML App (VOICE_BROWSER_CALL_APP_SID).
 *
 * A browser call has no phone number on our side, so the phone routes' "number we own" check cannot apply.
 * These routes check instead, in order, and write nothing before all pass:
 *   1. feature gate: voice on AND the TwiML App configured, else the route does not exist
 *   2. X-Twilio-Signature against our public URL (403)
 *   3. body shape; AccountSid is ours; ApplicationSid is OUR app (answer); the caller is a console identity
 *      ("client:vsadmin_" + 16 hex, minted by browserAccessToken.ts) (403)
 *   4. answer: our single-use signed reference (the same check and the same consume as the phone answer
 *      reference), the call row is a browser test waiting to connect, and its pinned version is still held
 *   5. status: the CallSid is one recorded on a browser test row by step 4
 * Answer always returns TwiML (a 4xx would make Twilio speak an application error into the admin's headset):
 * anything refused after the signature check hangs up. The time limit is enforced here: when the call connects,
 * a hang-up is scheduled for the version's limit (capped by VOICE_TEST_MAX_DURATION_SECONDS); the console also
 * ends the call at the limit, so a server restart mid-call still ends it.
 */
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { tapVoiceLog } from '../services/voice/ops/opsMetrics';
import { loadVoiceConfig, type VoiceConfig } from '../services/voice/voiceConfig';
import { canonicalWebhookUrl, isValidTwilioSignature, type TwilioParams } from '../services/voice/twilio/twilioSignature';
import { twilioAuthToken } from '../services/voice/twilio/twilioCredentials';
import { verifyToken, type TokenClaims } from '../services/voice/twilio/correlationToken';
import { twilioStatusToEvents } from '../services/voice/twilio/twilioStatusMap';
import type { AppendResult, ConsumeResult } from '../services/voice/twilio/voiceCallStore';
import { HANGUP_TWIML } from './voiceTwilioWebhookController';

export const BROWSER_ANSWER_PATH = '/api/webhook/voice/twilio/browser';
export const BROWSER_STATUS_PATH = '/api/webhook/voice/twilio/browser-status';
const CLIENT_CALLER = /^client:vsadmin_[0-9a-f]{16}$/;

export const BrowserWebhookBodySchema = z.object({
  AccountSid: z.string().regex(/^AC[0-9a-f]{32}$/i),
  CallSid: z.string().regex(/^CA[0-9a-f]{32}$/i),
  ApplicationSid: z.string().regex(/^AP[0-9a-f]{32}$/i).optional(),
  From: z.string().max(80).optional(),
}).passthrough();

export interface BrowserWaiting { engine: string; maxSeconds: number }

export interface BrowserWebhookDeps {
  config: () => VoiceConfig;
  authToken: () => string | undefined;
  accountSid: () => string | undefined;
  consumeToken: (claims: TokenClaims) => Promise<ConsumeResult>;
  /** The call row is a browser test (purpose test:browser, test_mode) still waiting to connect; its time limit. */
  browserWaiting: (callId: string) => Promise<BrowserWaiting | null>;
  hasPinnedSession: (callId: string) => boolean;
  /** Bind the Twilio CallSid to the row (only if none is bound yet). False = it is bound to another call. */
  bindCallSid: (callId: string, callSid: string) => Promise<boolean>;
  connectTwiml: (callId: string) => Promise<string>;
  scheduleHangup: (callSid: string, seconds: number, callId: string) => void;
  /** Status route: the browser test row a CallSid was bound to, else null. */
  browserCallForSid: (callSid: string) => Promise<string | null>;
  appendCallEvents: (events: ReturnType<typeof twilioStatusToEvents>) => Promise<AppendResult>;
  recomputeCall: (callId: string) => Promise<unknown>;
  onCallEnded?: (callId: string) => void;
  now: () => number;
  log: (line: Record<string, unknown>) => void;
}

function xml(res: Response, body: string): void { res.status(200).type('text/xml').send(body); }

export function makeBrowserWebhookHandlers(deps: BrowserWebhookDeps) {
  function deny(req: Request, res: Response, errorClass: string, status = 403): void {
    deps.log({ level: 'warn', event: 'voice_browser_webhook_refused', outcome: 'failure', error_class: errorClass, route: req.path });
    res.status(status).json({ error: 'Forbidden' });
  }

  /** (1) Off, or no TwiML App configured: the routes do not exist. */
  function gate(_req: Request, _res: Response, next: NextFunction): void {
    const c = deps.config();
    if (!c.valid || !(c.VOICE_STUDIO_ENABLED || c.VOICE_TEST_ENABLED) || !c.VOICE_BROWSER_CALL_APP_SID) return next('router');
    next();
  }

  /** (2)-(3) Signature, shape, account, app (answer only) and the console caller identity (answer only). */
  function verify(route: 'answer' | 'status') {
    return (req: Request, res: Response, next: NextFunction): void => {
      const c = deps.config();
      const token = deps.authToken();
      const account = deps.accountSid();
      if (!c.VOICE_PUBLIC_BASE_URL || !token || !account) return deny(req, res, 'ConfigMissing');
      const params = (req.body && typeof req.body === 'object' ? req.body : {}) as TwilioParams;
      if (!isValidTwilioSignature(token, canonicalWebhookUrl(c.VOICE_PUBLIC_BASE_URL, req.originalUrl), params, req.get('X-Twilio-Signature'))) return deny(req, res, 'TwilioSignatureInvalid');
      const b = BrowserWebhookBodySchema.safeParse(params);
      if (!b.success) return deny(req, res, 'ValidationError', 400);
      if (b.data.AccountSid !== account) return deny(req, res, 'TwilioAccountMismatch');
      if (route === 'answer') {
        if (b.data.ApplicationSid !== c.VOICE_BROWSER_CALL_APP_SID) return deny(req, res, 'TwilioApplicationMismatch');
        if (!CLIENT_CALLER.test(b.data.From ?? '')) return deny(req, res, 'BrowserCallerInvalid');
      }
      next();
    };
  }

  /** (4) The TwiML App's Voice URL: the browser connected; speak the pinned version, or hang up. */
  async function answer(req: Request, res: Response): Promise<void> {
    const body = req.body as Record<string, string>;
    const v = verifyToken(body.ref, 'twiml', deps.now());
    const refuse = (errorClass: string, callId?: string): void => {
      deps.log({ level: 'warn', event: 'voice_browser_answer_refused', outcome: 'failure', error_class: errorClass, call_id: callId ?? null });
      xml(res, HANGUP_TWIML);
    };
    if (!v.ok) return refuse('CorrelationTokenInvalid');
    const callId = v.claims.callId;
    try {
      const waiting = await deps.browserWaiting(callId);
      if (!waiting) return refuse('NotABrowserTest', callId);
      if (!deps.hasPinnedSession(callId)) return refuse('SessionExpired', callId); // never fall back to another agent
      const used = await deps.consumeToken(v.claims);
      if (used !== 'consumed') return refuse(used === 'replay' ? 'ReplayRejected' : 'UnknownCall', callId);
      if (!(await deps.bindCallSid(callId, body.CallSid))) return refuse('CallSidConflict', callId);
      const twiml = await deps.connectTwiml(callId);
      deps.scheduleHangup(body.CallSid, waiting.maxSeconds, callId);
      deps.log({ level: 'info', event: 'voice_browser_answered', outcome: 'success', call_id: callId, engine: waiting.engine, max_seconds: waiting.maxSeconds });
      xml(res, twiml);
    } catch (e) {
      deps.log({ level: 'error', event: 'voice_browser_answer_failed', outcome: 'failure', error_class: (e as { name?: string })?.name || 'DatabaseError', call_id: callId });
      xml(res, HANGUP_TWIML);
    }
  }

  /** (5) The TwiML App's Status Callback: the call's end (and duration) on the browser test row. */
  async function status(req: Request, res: Response): Promise<void> {
    const body = req.body as Record<string, unknown>;
    try {
      const callId = await deps.browserCallForSid(String(body.CallSid));
      if (!callId) { deps.log({ level: 'warn', event: 'voice_browser_status_unknown_call', outcome: 'skipped', error_class: 'UnknownCall' }); res.status(204).end(); return; }
      const events = twilioStatusToEvents(callId, body, new Date(deps.now()).toISOString());
      if (!events.length) { res.status(204).end(); return; }
      const r = await deps.appendCallEvents(events);
      if (r.inserted) {
        const rec = (await deps.recomputeCall(callId)) as { terminalAt?: string } | null;
        if (rec?.terminalAt) deps.onCallEnded?.(callId);
      }
      deps.log({ level: 'info', event: 'voice_browser_status_ingested', outcome: 'success', call_id: callId, state: events[0].state, inserted: r.inserted });
      res.status(204).end();
    } catch (e) {
      deps.log({ level: 'error', event: 'voice_browser_status_failed', outcome: 'failure', error_class: (e as { name?: string })?.name || 'DatabaseError' });
      res.status(500).json({ error: 'Temporary failure' }); // Twilio redelivers; every write is idempotent
    }
  }

  return { gate, verify, answer, status };
}

export function defaultBrowserWebhookDeps(): BrowserWebhookDeps {
  const log = (line: Record<string, unknown>): void => (line.level === 'error' || line.level === 'warn' ? console.warn : console.log)(JSON.stringify(tapVoiceLog({ service: 'voice-studio', ...line })));
  // Lazy requires keep this module light for the route table and avoid cycles with the runtime.
  const store = () => require('../services/voice/testlab/browserCallStore') as typeof import('../services/voice/testlab/browserCallStore');
  const calls = () => require('../services/voice/twilio/voiceCallStore') as typeof import('../services/voice/twilio/voiceCallStore');
  return {
    config: () => loadVoiceConfig(),
    authToken: () => twilioAuthToken(),
    accountSid: () => process.env.TWILIO_ACCOUNT_SID || undefined,
    consumeToken: (c) => calls().consumeToken(c),
    browserWaiting: (id) => store().browserWaiting(id),
    hasPinnedSession: (id) => (require('../services/voice/rollout/callSessions') as typeof import('../services/voice/rollout/callSessions')).pinnedSession(id) !== null,
    bindCallSid: (id, sid) => store().bindCallSid(id, sid),
    connectTwiml: (id) => (require('../services/voice/engines/voiceRuntime') as typeof import('../services/voice/engines/voiceRuntime')).connectTwimlFor(id),
    scheduleHangup: (sid, seconds, callId) => store().scheduleHangup(sid, seconds, callId, log),
    browserCallForSid: (sid) => store().browserCallForSid(sid),
    appendCallEvents: (e) => calls().appendCallEvents(e),
    recomputeCall: (id) => calls().recomputeCall(id),
    onCallEnded: (id) => (require('../services/voice/postcall/directCompletionRuntime') as typeof import('../services/voice/postcall/directCompletionRuntime')).completeDirectCall(id),
    now: () => Date.now(),
    log,
  };
}
