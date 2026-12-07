/**
 * Enterprise cold prompt profile (2026-12-06, session CC-20261125-k4vd).
 *
 * A campaign opts in with `settings.prompt_profile = 'enterprise_cold'`. Its emails are written
 * per person by the AI, as Ali, from the campaign's `ai_system_prompt` plus each step's
 * `ai_instructions`. The general campaign rules in aiMessageService.buildSystemPrompt would undo
 * that design: they force 150-250 words, a "the team" sign-off, a booking CTA and "never mention
 * Ali" on cold mail. This profile replaces them the same way the Maya Explorer and Open House
 * profiles do, and it prints what the general user prompt drops (industry, company size, the
 * step's goal).
 *
 * Every other campaign is untouched: nothing here runs unless the setting is present.
 *
 * Failure modes handled: a draft that breaks the format (length, links, dashes, banned copy, a
 * sign-off, a pretext subject) is rewritten once with the problems stated; if the rewrite still
 * fails, the caller holds the email instead of sending it (screenEnterpriseColdDraft returns the
 * problems; schedulerService cancels the step with reason `enterprise_cold_copy_held`).
 * Not handled here: whether a fact is true. The campaign prompt carries a closed fact bank, and
 * the go-live gate requires a Claim Registry row for each fact.
 */
import type { CompositeContext } from '../contextGraphService';

export const ENTERPRISE_COLD = 'enterprise_cold';
export const MAIN_SITE = 'https://enterprise.colaberry.ai';

/** Body length the profile asks for, and the band the screen accepts (a little slack both ways). */
export const WORDS_ASKED = { min: 60, max: 110 };
/** 25, not 40: some steps ask for two or three sentences on purpose (dry run 2026-12-07 held them). */
export const WORDS_ACCEPTED = { min: 25, max: 130 };
export const SUBJECT_MAX_WORDS = 6;

/** True when the campaign behind this context opted into the enterprise cold profile. */
export function isEnterpriseCold(ctx: Pick<CompositeContext, 'campaign'> | undefined | null): boolean {
  return ctx?.campaign?.promptProfile === ENTERPRISE_COLD;
}

/**
 * The links one email may carry: the main site plus the campaign's `settings.allowed_links`.
 * Only https links on enterprise.colaberry.ai are accepted from settings, so a typo in the
 * campaign settings cannot send people somewhere else.
 */
export function profileAllowedLinks(raw: unknown): string[] {
  const extra = Array.isArray(raw) ? raw : [];
  const ok = extra
    .filter((l): l is string => typeof l === 'string')
    .map((l) => l.trim())
    .filter((l) => /^https:\/\/enterprise\.colaberry\.ai(\/[^\s"'<>]*)?$/.test(l));
  return [...new Set([MAIN_SITE, ...ok])];
}

export function enterpriseColdSystemPrompt(campaignPrompt: string, voiceBlock: string, links: string[]): string {
  const base = campaignPrompt.trim()
    || 'You are Ali Muwwakkil, Managing Director at Colaberry, writing a short personal email to an executive.';
  return `${base}${voiceBlock}

OUTPUT FORMAT (respond with ONLY valid JSON, no markdown fences):
{"subject": "...", "body": "..."}
The "body" is HTML using <p> and <a> tags only. ${WORDS_ASKED.min}-${WORDS_ASKED.max} words.
Do NOT add a sign-off, a name or a signature: Ali's signature is added automatically.

ENTERPRISE COLD RULES (these override any general style preference):
- You are Ali, writing in the first person. Never write as "the team" and never mention an assistant or AI writing this.
- Open with "Hi {first name}," using the first name from THE PERSON below.
- One idea and one question per email.
- The subject is 1-4 words, lowercase, honest. Never "Re:" or "Fwd:", and never imply a conversation, meeting or relationship that did not happen.
- The ONLY links allowed are these, exactly as written, and only when the step instructions ask for a link: ${links.join(' , ')}
- Use only the facts the step allows. Never invent facts about the person, their company, Colaberry's results or clients.
- Never mention that they opened, clicked or read anything.
- No em dashes or en dashes, no emojis, no exclamation marks.`;
}

function sizeLine(lead: CompositeContext['lead']): string | null {
  if (lead.employeeCount && lead.employeeCount > 0) return `${lead.employeeCount.toLocaleString('en-US')} employees`;
  if (lead.companySize) return lead.companySize;
  return null;
}

/** The user prompt: who this person is, where we are in the series, and what this step must do. */
export function enterpriseColdUserPrompt(
  ctx: CompositeContext,
  step: { ai_instructions: string; tone?: string },
  links: string[],
): string {
  const { lead, campaign } = ctx;
  const first = (lead.firstName || '').trim();
  const parts: string[] = [];
  parts.push('THE PERSON (verified facts only; never invent anything beyond these)');
  parts.push(`- First name: ${first && !first.includes('@') ? first : '(unknown: open with "Hi there,")'}`);
  if (lead.title) parts.push(`- Title: ${lead.title}`);
  if (lead.company) parts.push(`- Company: ${lead.company}`);
  parts.push(`- Industry: ${lead.industry || '(unknown: use the "other" playbook)'}`);
  const size = sizeLine(lead);
  if (size) parts.push(`- Company size: ${size}`);
  if (lead.notes) parts.push(`- Notes: ${lead.notes}`);
  parts.push('');
  parts.push(`THE SERIES: ${campaign.name}, email ${campaign.step + 1} of ${campaign.totalSteps || '?'}`);
  if (campaign.stepGoal) parts.push(`THIS EMAIL'S GOAL: ${campaign.stepGoal}`);
  if (ctx.previousMessages.length > 0) {
    parts.push('');
    parts.push('THE LAST EMAILS THEY GOT FROM US (never reuse their opening, facts or question)');
    for (const m of ctx.previousMessages) {
      parts.push(`- ${m.sentAt}: "${m.subject}": ${(m.bodyPreview || '').replace(/\s+/g, ' ').trim().slice(0, 300)}`);
    }
  }
  parts.push('');
  parts.push(`LINKS ALLOWED: ${links.join(' , ')}`);
  parts.push('');
  parts.push(`STEP INSTRUCTIONS: ${step.ai_instructions}`);
  if (step.tone) parts.push(`TONE: ${step.tone}`);
  return parts.join('\n');
}

// A bare closing line ("Best," / "Thanks,<br>Ali") as the last paragraph. A real sentence such as
// "Thank you for reading." is not a sign-off (the final email is told to thank them).
const SIGN_OFF = /<p[^>]*>\s*(best|best regards|warm regards|kind regards|regards|thanks|cheers|sincerely)\s*,?\s*(<br\s*\/?>\s*)?(ali( muwwakkil)?)?\s*<\/p>\s*$/i;
const PRETEXT = /^\s*(re|fwd?)\s*:|continuing our|following up on our|as we discussed|great speaking|as promised|since we last spoke|picking up where/i;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

export function wordCount(html: string): number {
  return html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/gi, ' ').split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

/**
 * Checks one draft against the profile. Returns plain-English problems; an empty list means
 * the draft may be sent. `bannedRuleIds` are the copy flags aiMessageService already computed.
 */
export function screenEnterpriseColdDraft(input: {
  subject: string;
  body: string;
  links: string[];
  bannedRuleIds?: string[];
}): string[] {
  const problems: string[] = [];
  const words = wordCount(input.body);
  if (words < WORDS_ACCEPTED.min || words > WORDS_ACCEPTED.max) {
    problems.push(`body is ${words} words (write ${WORDS_ASKED.min}-${WORDS_ASKED.max})`);
  }
  const subjectWords = input.subject.trim().split(/\s+/).filter(Boolean).length;
  if (subjectWords === 0 || subjectWords > SUBJECT_MAX_WORDS) problems.push(`subject is ${subjectWords} words (write 1-4)`);
  if (PRETEXT.test(input.subject)) problems.push('subject implies an earlier conversation');
  const allowed = new Set(input.links.map((l) => l.replace(/\/+$/, '')));
  const found = input.body.match(/https?:\/\/[^\s"'<>)]+/gi) || [];
  for (const url of found) {
    const clean = url.replace(/[.,;:!?]+$/, '').replace(/\/+$/, '');
    if (!allowed.has(clean)) problems.push(`link not allowed: ${clean.slice(0, 80)}`);
  }
  if (/[—–]/.test(`${input.subject} ${input.body}`)) problems.push('contains an em or en dash');
  if (EMOJI.test(`${input.subject} ${input.body}`)) problems.push('contains an emoji');
  if (/!/.test(input.body.replace(/<[^>]+>/g, ''))) problems.push('contains an exclamation mark');
  if (SIGN_OFF.test(input.body.trim())) problems.push('ends with a sign-off (the signature is added automatically)');
  for (const id of new Set(input.bannedRuleIds || [])) problems.push(`banned wording (${id})`);
  return problems;
}

/** The instruction appended for the single rewrite attempt. */
export function rewriteInstruction(problems: string[]): string {
  return `\n\nYOUR PREVIOUS DRAFT WAS REJECTED. Fix every one of these and write it again:\n- ${problems.join('\n- ')}`;
}
