// ─── Message Validator Service ──────────────────────────────────────────────
// Deterministic code-based validator that checks AI-generated messages
// before they are sent. Catches hallucinations that slip past the
// Composite Context Graph. No LLM calls — pure code validation.

import type { CompositeContext } from './contextGraphService';
import { explorerFactIssues } from './explorerGrowth/explorerFactGuard';

export interface ValidationResult {
  valid: boolean;
  content: string;
  subject?: string;
  issues: string[];
  autoFixed: string[];
}

const ALLOWED_DOMAINS = ['enterprise.colaberry.ai', 'advisor.colaberry.ai'];

const BANNED_PATTERNS = [
  /calendly\.com/gi,
  /your[-_]?link/gi,
  /your[-_]?scheduling/gi,
  /your[-_]?appointment/gi,
  /booking[-_]?link/gi,
  /schedule[-_]?link/gi,
  /calendar[-_]?link/gi,
  /calendar[-.](?:url|com)/gi,
  /yourlinkhere/gi,
  /link[-_]?to[-_]?schedule/gi,
  /link[-_]?here/gi,
  /colaberry\.com\/(?:contact|enroll)/gi,
];

const BANNED_SIGNOFFS = [
  /Agent Cory AI/gi,
  /Cory AI/gi,
  /\bCory\b(?!.*\boperations\b)/gi, // Cory alone (but not "Cory operations manager")
];

const OPT_OUT_PATTERNS = [
  /Reply STOP to opt[- ]?out\.?/gi,
  /Reply STOP to unsubscribe\.?/gi,
  /Text STOP to opt[- ]?out\.?/gi,
  /Reply STOP\.?\s*$/gim,
];

export function validateGeneratedMessage(
  content: string,
  context: CompositeContext,
  channel: 'email' | 'sms' | 'voice',
): ValidationResult {
  const issues: string[] = [];
  const autoFixed: string[] = [];
  let cleaned = content;
  // OH1n: a caller may hand a PARTIAL context (the countdown sampler, or the scheduler when the
  // context graph build failed but earlier countdown emails exist). Each rule below that needs a
  // missing part is skipped instead of throwing, which used to turn every draft into a fallback.
  const campaign = context?.campaign;
  const bookingUrl = context?.allowedUrls?.booking;
  const previous = context?.previousMessages || [];
  // Enterprise cold profile: written as Ali on purpose, and its own screen owns links and length.
  const coldProfile = campaign?.promptProfile === 'enterprise_cold';

  // 1. URL Validation — every URL must be from allowed domains
  const urlPattern = /https?:\/\/[^\s"'<>)]+/gi;
  const urls = cleaned.match(urlPattern) || [];
  for (const url of urls) {
    const isAllowed = ALLOWED_DOMAINS.some(d => url.includes(d));
    if (!isAllowed) {
      // Check if it's a banned pattern
      const isBanned = BANNED_PATTERNS.some(p => p.test(url));
      if (isBanned && bookingUrl) {
        cleaned = cleaned.replace(url, bookingUrl);
        autoFixed.push(`Replaced hallucinated URL: ${url.substring(0, 60)}`);
      } else {
        issues.push(`Unknown URL found: ${url.substring(0, 80)}`);
      }
    }
  }

  // 2. Sender identity — no "Agent Cory AI" or wrong sender
  for (const pattern of BANNED_SIGNOFFS) {
    if (campaign?.senderName && pattern.test(cleaned)) {
      cleaned = cleaned.replace(pattern, campaign.senderName);
      autoFixed.push(`Replaced banned sign-off with ${campaign.senderName}`);
    }
  }

  // 3. Ali mention check — cold campaigns should NOT mention Ali
  if (!coldProfile && (campaign?.type || '').includes('cold') &&/\bAli\b/i.test(cleaned)) {
    issues.push('Cold campaign message mentions Ali (cold prospects do not know him)');
    // Don't auto-fix — might be legitimate if the prompt explicitly says to
  }

  // 4. SMS opt-out language
  if (channel === 'sms') {
    for (const pattern of OPT_OUT_PATTERNS) {
      if (pattern.test(cleaned)) {
        cleaned = cleaned.replace(pattern, '').trim();
        autoFixed.push('Stripped opt-out language from SMS');
      }
    }
  }

  // 5. Format checks
  if (channel === 'sms' && cleaned.length > 160) {
    issues.push(`SMS exceeds 160 chars (${cleaned.length})`);
    cleaned = cleaned.substring(0, 157) + '...';
    autoFixed.push('Truncated SMS to 160 chars');
  }

  // 6. Emdash strip
  if (/[\u2014\u2013]/.test(cleaned)) {
    cleaned = cleaned.replace(/\s*\u2014\s*/g, ' - ').replace(/\s*\u2013\s*/g, ' - ');
    autoFixed.push('Replaced em/en dashes');
  }

  // 7. Booking link check — if step goal mentions booking, verify link is present
  const stepGoal = (campaign?.stepGoal || '').toLowerCase();
  if (!coldProfile && bookingUrl && (stepGoal.includes('book') || stepGoal.includes('schedule') || stepGoal.includes('strategy call'))
    && !cleaned.includes(bookingUrl)) {
    // Auto-inject booking link at the end
    if (channel === 'email') {
      cleaned += `\n\n<p><a href="${bookingUrl}">Book Your Strategy Call</a></p>`;
    } else if (channel === 'sms') {
      // Don't inject if it would exceed 160 chars
      const link = ' ' + bookingUrl;
      if (cleaned.length + link.length <= 160) {
        cleaned += link;
      }
    }
    autoFixed.push('Injected missing booking link');
  }

  // 8. Rebook campaign tone check
  if (campaign?.type === 'warm_nurture' && (context?.engagement?.bookingAttempts || 0) > 0) {
    if (!/apolog|sorry|inconvenience|mistake|fixed/i.test(cleaned)) {
      issues.push('Rebook campaign message missing apology language');
    }
  }

  // 9. Explorer fact guard — the April-14 rule at send time (plan §11.4).
  //
  // Only for Explorer sends: `context.explorer` present is the discriminator.
  // Every other campaign is unaffected, so this cannot change behaviour for the
  // existing outbound paths.
  //
  // This is the ONLY one of §11.4's three enforcement points that sees what the
  // model actually wrote. The copy lint reads seeded definition files and the
  // system prompt is an instruction to a generator — neither constrains runtime
  // output. An invented cohort date is the most confident thing a fluent
  // generator produces, and it reaches a person unless something reads the
  // generated text and checks it against resolved facts.
  if (context?.explorer) {
    issues.push(...explorerFactIssues(cleaned, context.explorer));
  }

  // 10. Previous message duplication check
  if (previous.length > 0) {
    const lastBody = (previous[0].bodyPreview || '').toLowerCase();
    const currentBody = cleaned.toLowerCase().replace(/<[^>]+>/g, '');
    // Simple word overlap check
    const lastWords = new Set(lastBody.split(/\s+/).filter(w => w.length > 4));
    const currentWords = currentBody.split(/\s+/).filter(w => w.length > 4);
    if (lastWords.size > 0 && currentWords.length > 0) {
      const overlap = currentWords.filter(w => lastWords.has(w)).length;
      const similarity = overlap / Math.max(currentWords.length, 1);
      if (similarity > 0.7) {
        issues.push(`Message is ${Math.round(similarity * 100)}% similar to last message — possible repetition`);
      }
    }
  }

  const valid = issues.length === 0;

  if (autoFixed.length > 0) {
    console.log(`[Validator] Auto-fixed ${autoFixed.length} issue(s): ${autoFixed.join(', ')}`);
  }
  if (issues.length > 0) {
    /*
     * RAW AND PRE-FILTER, and the wording now says so, because the old wording
     * has already cost a day.
     *
     * This function does not know what its caller will accept. The Explorer
     * draft renderer legitimately allows two classes of issue through after
     * this returns: a link that is on the piece's own allowed list, and a date
     * the piece itself supplied. It then persists the FILTERED result.
     *
     * On 2026-12-02 this line was read beside a persisted row recording
     * `issues: []` and written up as the quality gate laundering an unapproved
     * link. It had not: the link was on that shelf's allowed list, the row was
     * correct, and this log was simply earlier in the pipeline. The defect was
     * filed, investigated and withdrawn. A log line that reads as a verdict
     * when it is an intermediate is a defect in the log, not in the reader.
     */
    console.warn(
      `[Validator] ${issues.length} raw issue(s) BEFORE any caller allow-filter: `
      + `${issues.join(', ')}. The caller's persisted record is the post-filter `
      + 'result and may legitimately be empty.',
    );
  }

  return { valid, content: cleaned, issues, autoFixed };
}

// ─── Subject Line Validator ────────────────────────────────────────────
// Blocks subjects that imply a prior relationship when none exists.
// Called separately since the subject is generated alongside the body.

const FALSE_FAMILIARITY_PATTERNS = [
  /continu(e|ing)\s+(our|the)\s+(conversation|discussion|chat)/i,
  /following\s+up\s+on\s+(our|your)\s+(conversation|discussion|chat|call|meeting)/i,
  /as\s+(we|I)\s+(discussed|talked|mentioned|spoke)/i,
  /great\s+(speaking|talking|chatting)\s+with\s+you/i,
  /per\s+our\s+(conversation|discussion|call)/i,
  /after\s+our\s+(conversation|discussion|call|meeting)/i,
  /since\s+we\s+(last\s+)?(spoke|talked|met|chatted)/i,
  /picking\s+up\s+where\s+we\s+left/i,
  /circling\s+back\s+on\s+our/i,
  /as\s+promised/i,
  /as\s+I\s+mentioned/i,
];

export function validateSubjectLine(
  subject: string,
  context: CompositeContext,
): { subject: string; issues: string[]; autoFixed: string[] } {
  const issues: string[] = [];
  const autoFixed: string[] = [];
  let cleaned = subject;

  // Only flag false familiarity on first contact (0 emails sent, 0 replies)
  // OH1n: a partial context has no engagement; skip the first-contact rule rather than throw.
  const isFirstContact = !!context?.engagement
    && context.engagement.emailsSent <= 1 && context.engagement.repliesReceived === 0;

  if (isFirstContact) {
    for (const pattern of FALSE_FAMILIARITY_PATTERNS) {
      if (pattern.test(cleaned)) {
        issues.push(`Subject implies prior conversation on first contact: "${cleaned}"`);
        // Auto-fix: strip the false-familiarity prefix and use the rest
        cleaned = cleaned
          .replace(/^(Re:\s*)?/i, '')
          .replace(pattern, '')
          .replace(/^[\s:,\-–—]+/, '')
          .trim();
        // If nothing useful remains, generate a generic subject
        if (cleaned.length < 10) {
          const company = context?.lead?.company || 'Your Organization';
          cleaned = `AI Transformation Opportunities for ${company}`;
        }
        autoFixed.push(`Rewrote false-familiarity subject for first contact`);
        break;
      }
    }
  }

  // Emdash strip in subject
  if (/[\u2014\u2013]/.test(cleaned)) {
    cleaned = cleaned.replace(/\s*\u2014\s*/g, ' - ').replace(/\s*\u2013\s*/g, ' - ');
    autoFixed.push('Replaced em/en dashes in subject');
  }

  // Explorer fact guard on the SUBJECT LINE - added 2026-12-05.
  //
  // ## THE BODY WAS SCREENED AND THE SUBJECT WAS NOT, SO THE CLAIM MOVED
  //
  // Step 9 of validateGeneratedMessage runs exactly this check over the body, and on the
  // 2026-12-05 render it refused 74 drafts for telling a person where they stood in the
  // curriculum. Not one of the 797 drafts that PASSED carries such a claim in its body,
  // which is how we know that screen works.
  //
  // 74 of those same 797 carry the claim in the SUBJECT: "Your next lesson is MCP server",
  // 34 times over, plus 18 further wordings. They reached the approval queue, where Ali read
  // one. The generator did not stop making the claim; it made it in the one field nothing read.
  //
  // This is not a second guard. It is the same function over the other half of the message.
  // A screen that covers the body alone is not a screen, it is somewhere for the claim to move.
  //
  // ## GATED ON context.explorer, EXACTLY AS THE BODY CHECK IS
  //
  // Every other campaign calls this function too (aiMessageService.ts:672). `context.explorer`
  // is the discriminator there and here, so no non-Explorer subject line changes behaviour.
  // The optional chain matters as much as the gate: `messageValidatorPartialContext.test.ts`
  // calls this with `{}` and requires it not to throw.
  //
  // ## IT FAILS CLOSED, AND THE ISSUE IS NOT AUTO-FIXED
  //
  // The false-familiarity rule above rewrites the subject and records an autoFix. This does
  // not, deliberately: there is no correct rewrite of a claim about a person whose real
  // position nothing resolved. Dropping the phrase would leave a subject that no longer
  // matches its body. The honest outcome is a refusal the render records as a rejection, so
  // the message is never queued for a human to approve under time pressure.
  if (context?.explorer) {
    issues.push(...explorerFactIssues(cleaned, context.explorer));
  }

  if (autoFixed.length > 0) {
    console.log(`[Validator] Subject auto-fixed: ${autoFixed.join(', ')}`);
  }
  if (issues.length > 0) {
    console.warn(`[Validator] Subject issues: ${issues.join(', ')}`);
  }

  return { subject: cleaned, issues, autoFixed };
}
