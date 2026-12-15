/**
 * socialPostingGuard - the kill-switch check for every automated social sender
 * (stop-guard plan R3: OpenClaw API + browser posting, Skool posts and DM
 * replies, the marketing publishing queue, and the admin "post now" routes).
 *
 * It does not read the flag itself. It asks the one shared reader
 * (`automatedSendStop.readAutomatedSendStop`, plan X1), which is strict: a flag
 * that cannot be read counts as STOPPED. This module only adds the social
 * vocabulary (platform + stage) and one structured log line per hold.
 *
 * A HOLD IS NOT A FAILURE (design rule 3). A caller that sees a block must not
 * retry it, fall back to another channel (API -> browser), count it against a
 * health score or a retry budget, or record it as posted. Callers check
 * `isPostingBlocked(err)` FIRST in every catch. What a held item turns into is
 * the caller's business (plan X5); see openclawPostingHold.ts, skoolPostingHold.ts
 * and publishingHold.ts.
 *
 * Failure modes handled: flag on, flag unreadable (DB down, missing row type,
 * missing test mock). Not handled: a submit that already started (a Playwright
 * click or a fetch in flight cannot be recalled), so callers check immediately
 * BEFORE each submit, never after.
 */
import {
  readAutomatedSendStop,
  AutomatedSendBlockedError,
  isAutomatedSendBlocked,
} from './automatedSendStop';

export type SocialPostingBlockCause = 'flag_on' | 'unreadable';
export type SocialPostingGate = { allowed: true } | { allowed: false; cause: SocialPostingBlockCause };

function logHold(platform: string, stage: string, cause: SocialPostingBlockCause): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'social-posting-guard',
    event: 'social_post_held',
    outcome: 'partial',
    error_class: 'AutomatedSendBlocked',
    context: { platform, stage, cause },
  }));
}

/** Read the stop for one social send. Never throws. */
export async function checkSocialPosting(platform: string, stage: string): Promise<SocialPostingGate> {
  const verdict = await readAutomatedSendStop(`social:${platform}:${stage}`);
  if (!verdict.stopped) return { allowed: true };
  logHold(platform, stage, verdict.cause);
  return { allowed: false, cause: verdict.cause };
}

/** Throws AutomatedSendBlockedError when automated social posting is stopped. */
export async function assertSocialPostingAllowed(platform: string, stage: string): Promise<void> {
  const gate = await checkSocialPosting(platform, stage);
  if (!gate.allowed) throw new AutomatedSendBlockedError(`social:${platform}:${stage}`, gate.cause);
}

/** True for a kill-switch hold (checked before any retry, fallback or failure bookkeeping). */
export function isPostingBlocked(err: unknown): err is AutomatedSendBlockedError {
  return isAutomatedSendBlocked(err);
}

/** Boolean form for publishingWorker's injectable `killSwitch` dep: true = stopped (unreadable included). */
export async function socialPostingBlocked(): Promise<boolean> {
  return !(await checkSocialPosting('publishing_queue', 'worker')).allowed;
}

/** The metadata marker plan X5 uses where no existing status can hold an item. */
export const KILL_SWITCH_HOLD_KEY = 'kill_switch_hold' as const;
