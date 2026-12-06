/**
 * Copy governance for the Explorer welcome email.
 *
 * ## Why this email is governed HERE and not by the approval queue
 *
 * Every other piece of Maya's outbound mail is composed, queued into
 * `maya_outbound_approvals`, and delivered only when a person decides it one at a
 * time. This email is deliberately NOT on that path, and the reason is not
 * oversight:
 *
 *   **The Explorer welcome email IS a login credential.** `sendPortalWelcome` mints
 *   a fresh `portal_token` on the enrollment and the body of the email is that
 *   magic link. If it waited for a human click, a person who signed up could not
 *   sign in until somebody approved them, and an undecided queue row EXPIRES after
 *   seven days (`mayaOutboundQueue.ts`, `OUTBOUND_EXPIRY_DAYS`), which would mean
 *   that person never receives a sign-in link at all.
 *
 * Decision, Ali, 2026-12-06, choosing between queueing it and governing it in
 * place: **govern it, do not queue it.**
 *
 * ## Three guards are deliberately ABSENT, and must stay absent
 *
 * Do not "finish the job" by adding these. Each one would break a working signup:
 *
 *   1. **The `sendEmail` capability mode check.** That capability sits in `review`
 *      in production (`mayaPromotion.ts`, `DEFAULT_STATES`). Gating delivery on it
 *      would stop every welcome email until `sendEmail` reached `live`, which is
 *      exactly the lockout this design avoids. The capability governs mail Maya
 *      CHOOSES to send; this is mail a person's own signup demands.
 *   2. **Quiet hours.** Somebody who signs up at 11 PM needs to sign in at 11 PM.
 *      A login link is not a nurture message and must not wait for a send window.
 *   3. **A marketing opt-out gate.** Transactional mail that carries the means of
 *      access is not advertising. Honouring a marketing unsubscribe here would
 *      lock a person out of an account they just created.
 *
 * The kill switch DOES still apply, upstream in `guardedSendMail`, because a
 * full stop has to mean a full stop.
 *
 * ## What this module actually does
 *
 * It screens the copy for words we are not permitted to advertise - today that is
 * the Texas Workforce Commission rule behind `FREE_WORD_RULE` (40 TAC 807.172(d)).
 * It reuses `bannedCopyIssues`, the shared matcher, rather than growing a second
 * one: two matchers drift apart, and the rule set throws when empty instead of
 * silently reporting "clean", which is the failure mode this subsystem keeps
 * producing.
 *
 * ## Why the BODY is gated in CI and the SUBJECT at runtime
 *
 * The body is a FIXED, reviewed template, not generated text. The honest place to
 * gate a constant is the build, so `__tests__/explorerWelcomeCopyIsClean.test.ts`
 * renders the real template and fails CI if it ever carries a banned word.
 *
 * Screening the body again at send time would mean rendering it a SECOND time,
 * here, from the same inputs - and a screen that inspects its own private render
 * while a different render goes to the recipient is the defect this repo has
 * already paid for once, in `messageValidatorService`, whose caller computed a
 * verdict and then discarded it. So at runtime only the subject is screened, which
 * the caller already holds and does not have to re-derive.
 *
 * ## Log-only at runtime, on purpose
 *
 * `screenWelcomeCopy` returns issues; it never sends and never blocks. The caller
 * logs them. A copy screen that could refuse delivery would be a third way to lock
 * a new signup out of their account over a word choice. CI is where a bad word
 * stops the change; production is where it gets reported.
 */

import { bannedCopyIssues } from '../explorerGrowth/drafts/draftCopyGuards';
import type { BannedWordRule } from '../content/bannedCopyRule';

/** Which surface an issue was found on, so a log line names it. */
export type WelcomeCopySurface = 'subject' | 'body';

export interface WelcomeCopyScreenInput {
  subject: string;
  /**
   * The rendered HTML body. OPTIONAL because the runtime caller has only the
   * subject and must not re-render the body to screen it (see the header).
   */
  body?: string | null;
}

export interface WelcomeCopyScreen {
  /** Human-readable issues, each prefixed with the surface it was found on. */
  issues: string[];
  /** True when nothing was found on any surface that was actually screened. */
  clean: boolean;
  /** Which surfaces were screened, so "clean" can never be mistaken for "all of it". */
  screened: WelcomeCopySurface[];
}

/**
 * Visible text of an HTML email, for copy screening only.
 *
 * Two things this has to get right, and both are measured rather than imagined:
 *
 *   - **Attributes are dropped with their tags.** The approved campaign UTM
 *     `myfreeaiclass` lives inside hrefs. A word-boundary match for "free" does
 *     not fire inside `myfreeaiclass` anyway, but a link such as `/free-class`
 *     WOULD match on the hyphen, and a URL is not advertising copy. Screening
 *     markup instead of prose is how a guard starts reporting itself.
 *   - **Entities are decoded BEFORE matching.** The template writes `You&#39;re`,
 *     and `&nbsp;` is used as a space. Left encoded, `for&nbsp;free` has no word
 *     boundary in front of "free" and the rule silently misses it. Decoding first
 *     closes an evasion that would happen by accident, not by malice.
 */
export function stripHtmlForCopyScreen(html: string): string {
  if (!html) return '';
  return String(html)
    // Script and style carry code, not copy, and their CONTENT must go too.
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    // Every remaining tag, which takes every attribute with it.
    .replace(/<[^>]+>/g, ' ')
    // Numeric entities first: a decoded `&#38;` must not then be re-read as `&amp;`.
    .replace(/&#(\d+);/g, (_m, d) => {
      const code = Number(d);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => {
      const code = parseInt(String(h), 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : ' ';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    // `&amp;` LAST, so `&amp;lt;` does not become a `<` that was never there.
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Screen the welcome copy. Returns findings; never throws on bad input and never
 * decides anything about delivery.
 *
 * It DOES propagate `CopyRulesAbsentError` from the matcher when the rule set is
 * empty, because an empty rule set reporting "clean" is the silent pass this whole
 * subsystem exists to prevent. That is a wiring bug and should be loud.
 */
export function screenWelcomeCopy(
  input: WelcomeCopyScreenInput,
  rules?: readonly BannedWordRule[],
): WelcomeCopyScreen {
  const issues: string[] = [];
  const screened: WelcomeCopySurface[] = [];

  const subject = String(input.subject ?? '').trim();
  if (subject) {
    screened.push('subject');
    for (const issue of callMatcher(subject, rules)) {
      issues.push(`subject: ${issue}`);
    }
  }

  const rawBody = input.body == null ? '' : String(input.body);
  if (rawBody.trim()) {
    screened.push('body');
    const text = stripHtmlForCopyScreen(rawBody);
    for (const issue of callMatcher(text, rules)) {
      issues.push(`body: ${issue}`);
    }
  }

  return { issues, clean: issues.length === 0, screened };
}

/** Pass `rules` through only when given, so the matcher's own default applies. */
function callMatcher(text: string, rules?: readonly BannedWordRule[]): string[] {
  return rules ? bannedCopyIssues(text, rules) : bannedCopyIssues(text);
}

export default screenWelcomeCopy;
