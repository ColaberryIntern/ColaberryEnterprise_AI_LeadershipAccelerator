/**
 * AB3.4: talk to an agent version from the console, in the browser, with no phone.
 *
 * Same rules as a phone test (testLabService.ts), because it IS a test call:
 *   1. strict request (no phone number anywhere) -> 400; the browser channel must be configured -> 403
 *   2. the version must render (versionSession: same tools, knowledge and custom tools as a phone test)
 *   3. inside the test-lab advisory lock: evaluateStart (CI, VOICE_TEST_ENABLED, 3 attempts per run, one test
 *      in flight, budget), the 24-hour cap a phone test gets from the gateway (TEST_BUDGET_24H; a browser that
 *      never connected does not count), the kill switch, then the voice_calls row (test_mode, state dispatching) and the
 *      pinned session. Nothing is dialed: the test number is never read, though test mode (which requires it) must be on.
 *   4. return a 5-minute Access Token and a single-use signed reference. The browser connects through our
 *      TwiML App; Twilio posts to /api/webhook/voice/twilio/browser with the reference, which is checked and
 *      consumed exactly like the phone answer reference, and the engine speaks the pinned version.
 * Failure modes: a call row whose browser never connects stays 'dispatching' and counts as in flight; the
 * console cancels it (cancelBrowserTest), and the in-flight count ignores rows older than 15 minutes anyway.
 * The time limit is enforced on the server when the call connects (controllers/voiceBrowserWebhookController.ts) and by the console.
 */
import { z } from 'zod';
import { mintToken } from '../twilio/correlationToken';
import { BROWSER_TEST_PURPOSE } from '../engines/relayAction';
import { TEST_BUDGET_24H } from '../gateway/voicePolicy';
import { evaluateStart, isCi } from './testLabPolicy';
import { versionSession } from './versionSession';
import { browserIdentity, mintBrowserAccessToken } from './browserAccessToken';
import type { TestLabDeps, TestLabResult } from './testLabService';
import type { CallSessionSpec } from '../rollout/callSessions';

export const BROWSER_PURPOSE = BROWSER_TEST_PURPOSE; // the engine leaves out the relay <Connect action> for these (relayAction.ts)
export const BROWSER_RECIPIENT_REF = 'browser:console';
/** How long the browser has to connect after starting (the answer reference expires; well inside the 10-minute pinned-session life). */
export const BROWSER_REF_TTL_SECONDS = 300;

export const BrowserTestRequestSchema = z.object({
  runId: z.string().regex(/^[a-z0-9-]{6,64}$/),
  engine: z.enum(['conversation_relay', 'openai_realtime']),
  versionId: z.string().uuid(),
  confirm: z.literal(true),
}).strict();

export interface BrowserCallDeps extends Pick<TestLabDeps, 'config' | 'withLock' | 'countAttempts' | 'countInFlight' | 'loadVersion' | 'registeredTools' | 'knowledgeTools' | 'customTools' | 'pin' | 'unpin' | 'log'> {
  ci?: () => boolean;
  killSwitch: () => Promise<boolean>;
  credentials: () => { accountSid: string; apiKeySid: string; apiKeySecret: string } | null;
  insertBrowserCall: (row: { callId: string; engine: string; idempotencyKey: string; profileVersionId: string }) => Promise<void>;
  /** Close a browser test row that has not connected (state dispatching -> canceled). True when it closed one. */
  cancelIfWaiting: (callId: string) => Promise<boolean>;
  /** Browser tests started in the last 24 hours, except ones whose browser never connected. */
  countBrowserTests24h: () => Promise<number>;
  newCallId: () => string;
  now: () => number;
}

export async function startBrowserTest(body: unknown, operatorId: string, d: BrowserCallDeps): Promise<TestLabResult> {
  const parsed = BrowserTestRequestSchema.safeParse(body);
  if (!parsed.success) return { status: 400, body: { error: 'ValidationError', issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) } };
  const req = parsed.data;
  const c = d.config();
  const appSid = c.VOICE_BROWSER_CALL_APP_SID;
  const creds = d.credentials();
  if (!appSid || !creds) return { status: 403, body: { error: 'TestRefused', reason: 'browser_calls_not_configured' } };
  if (!d.loadVersion || !d.registeredTools || !d.pin) return { status: 501, body: { error: 'TestRefused', reason: 'version_tests_unavailable' } };

  const stored = await d.loadVersion(req.versionId);
  const custom = stored && d.customTools ? await d.customTools(stored.id) : undefined;
  const vs = versionSession(stored, req.engine, d.registeredTools(req.engine), d.knowledgeTools, custom);
  if (!vs.ok) return { status: vs.status, body: { error: 'TestRefused', reason: vs.reason } };
  const session: CallSessionSpec = vs.spec;
  // versionSession only succeeds on content that passed VersionContentSchema, so max_call_seconds is a validated integer.
  const versionMax = (stored?.content as { max_call_seconds?: number } | undefined)?.max_call_seconds;
  const maxSeconds = Math.min(versionMax ?? c.VOICE_TEST_MAX_DURATION_SECONDS, c.VOICE_TEST_MAX_DURATION_SECONDS);

  type Locked = { refuse: TestLabResult } | { callId: string; attempt: number };
  const locked: Locked = await d.withLock(async (): Promise<Locked> => {
    const verdict = evaluateStart({ ci: (d.ci ?? isCi)(), config: c, attemptsInRun: await d.countAttempts(req.runId), inFlight: await d.countInFlight() });
    if (!verdict.ok) return { refuse: { status: verdict.status, body: { error: 'TestRefused', reason: verdict.reason } } };
    // A phone test is capped at TEST_BUDGET_24H dials a day by the gateway; a browser test never reaches the gateway, so the same cap is applied here.
    if ((await d.countBrowserTests24h()) >= TEST_BUDGET_24H) return { refuse: { status: 429, body: { error: 'TestRefused', reason: 'daily_test_cap' } } };
    if (await d.killSwitch()) return { refuse: { status: 403, body: { error: 'TestRefused', reason: 'kill_switch' } } };
    const callId = d.newCallId();
    await d.insertBrowserCall({ callId, engine: req.engine, idempotencyKey: `testlab:${req.runId}:${verdict.attemptNumber}`, profileVersionId: session.profile.versionId });
    try { d.pin!(callId, session); } catch (e) {
      // The row exists but nothing can connect to it; it is closed so it never blocks the next test.
      await d.cancelIfWaiting(callId);
      return { refuse: { status: 503, body: { error: 'TestRefused', reason: 'session_store_full', callId, errorClass: (e as Error).name || 'SessionStoreFull' } } };
    }
    return { callId, attempt: verdict.attemptNumber };
  }).catch((e: Error): Locked => {
    if (e.name !== 'TestLockBusy') throw e;
    return { refuse: { status: 409, body: { error: 'TestRefused', reason: 'test_starting' } } };
  });
  if ('refuse' in locked) {
    d.log({ level: 'warn', event: 'voice_browser_test_refused', outcome: 'skipped', error_class: 'TestRefused', reason: locked.refuse.body.reason, run_id: req.runId, operator: operatorId });
    return locked.refuse;
  }
  const now = d.now();
  const { token, expiresAt } = mintBrowserAccessToken({ ...creds, appSid, identity: browserIdentity(operatorId), nowMs: now });
  d.log({ level: 'info', event: 'voice_browser_test_started', outcome: 'success', run_id: req.runId, attempt: locked.attempt, engine: req.engine, call_id: locked.callId, operator: operatorId });
  return {
    status: 201,
    body: { callId: locked.callId, attempt: locked.attempt, maxSeconds, token, tokenExpiresAt: expiresAt, ref: mintToken(locked.callId, 'twiml', BROWSER_REF_TTL_SECONDS, now) },
  };
}

/** The console gave up before connecting (microphone refused, closed the tab): close the row so it never blocks the next test. */
export async function cancelBrowserTest(callId: string, operatorId: string, d: Pick<BrowserCallDeps, 'unpin' | 'log' | 'cancelIfWaiting'>): Promise<TestLabResult> {
  const canceled = await d.cancelIfWaiting(callId);
  if (canceled) d.unpin?.(callId);
  d.log({ level: 'info', event: 'voice_browser_test_canceled', outcome: canceled ? 'success' : 'skipped', call_id: callId, operator: operatorId });
  return { status: 200, body: { canceled } };
}
