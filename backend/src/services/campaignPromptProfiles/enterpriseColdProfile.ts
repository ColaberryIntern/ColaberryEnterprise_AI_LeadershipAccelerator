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
import { caseStudyBlock } from './enterpriseColdIndustry';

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

/** The links for this email: the campaign's allowed links plus the case studies offered to this person. */
export function profileLinksFor(ctx: Pick<CompositeContext, 'campaign'> | undefined | null): string[] {
  const settingsLinks = Array.isArray(ctx?.campaign?.allowedLinks) ? (ctx!.campaign.allowedLinks as unknown[]) : [];
  const stories = (ctx?.campaign?.enterpriseCold?.caseStudies || []).map((c) => c.url);
  return profileAllowedLinks([...settingsLinks, ...stories]);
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
- The subject is 2-5 words, lowercase, honest. Never "Re:" or "Fwd:", and never imply a conversation, meeting or relationship that did not happen.
- The subject names their company (its short name is fine) and one piece of their own work, for example "bid review at suffolk" or "elastic renewal quotes". Never start the subject with "ai", and never write "ai interview" or "ai options" in it.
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
  parts.push(`- Industry: ${lead.industry || '(unknown)'}`);
  const size = sizeLine(lead);
  if (size) parts.push(`- Company size: ${size}`);
  if (lead.notes) parts.push(`- Notes: ${lead.notes}`);
  const cold = campaign.enterpriseCold;
  if (cold) {
    parts.push('');
    const who = cold.industry.matched ? `this person's industry (${cold.industry.label})` : 'this person (industry unknown or not in our playbook, so keep examples general)';
    parts.push(`INDUSTRY EXAMPLES for ${who}. Use ONLY these when the step asks for an industry example or process, never examples from any other industry:`);
    for (const ex of cold.industry.examples) parts.push(`- ${ex}`);
    parts.push('');
    parts.push(...caseStudyBlock(cold.caseStudies, cold.industry));
  }
  parts.push('');
  parts.push(`THE SERIES: ${campaign.name}, email ${campaign.step + 1} of ${campaign.totalSteps || '?'}`);
  if (campaign.stepGoal) parts.push(`THIS EMAIL'S GOAL: ${campaign.stepGoal}`);
  if (cold && cold.seriesSubjects.length > 0) {
    parts.push(`SUBJECTS ALREADY USED IN THIS SERIES (never reuse one): ${cold.seriesSubjects.map((s) => `"${s}"`).join(', ')}`);
  }
  if (cold && (cold.othersSubjects || []).length > 0) {
    parts.push(`SUBJECTS OTHER PEOPLE GOT TODAY (never reuse one; make this subject specific to this person): ${(cold.othersSubjects || []).map((s) => `"${s}"`).join(', ')}`);
  }
  if (cold) parts.push('NEVER ask them to schedule anything or book a call: the first step is the 10-minute AI interview they can do now (follow the step instructions for how to offer it). Never use the word "schedule" at all, even to describe our own steps: write "a 30-minute meeting a day later", not "we schedule a 30-minute meeting".');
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
// Case-study emails: outcome words the model adds on its own ("improving their process
// significantly"), which no story summary states. Live-conditions run 2026-12-07: 3 of 6 did it.
const OUTCOME_CLAIM = /\b(significantly|dramatically|substantially|greatly|vastly|improv(?:e|ed|es|ing)|boost(?:ed|s|ing)?|(?:sav(?:e|ed|es|ing)|cut(?:ting)?|reduc(?:e|ed|es|ing))\s+(?:time|hours|costs?|errors|money))\b/i;
const PRETEXT =/^\s*(re|fwd?)\s*:|continuing our|following up on our|as we discussed|great speaking|as promised|since we last spoke|picking up where/i;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
/** Matched against the normalized subject: "ai interview for x", "AI: options", "ai-ready" all hit; "aim", "air" do not. */
const AI_SUBJECT_OPENING = /^ai\b/;
// First send 2026-12-07: 3 of 15 asked "Would you like to schedule ...?" and one pitched "a
// 10-minute call". The first step is the short interview they can do now, never a booking.
// Allowed on purpose: "the 30-minute meeting" (a later step explains it), "we can call you at a
// time you choose" (one step offers it) and a process such as "follow-up calls".
// 2026-12-08 preview of email 2: "we ... schedule a 30-minute meeting a day later" only DESCRIBES the
// meeting, so for two days booking words counted only inside a question.
// 2026-12-10 (Ali, after the Dec 10 send check found two "we will schedule a 30-minute meeting"):
// "schedule" is banned ANYWHERE, even describing our own process. The step instructions never say it
// ("a 30-minute meeting a day later"); the model adds it. A draft that has it is rewritten with the
// problem named, exactly like any other screen finding. "scheduling" stays allowed: it is a real
// process to ask about ("how do you handle crew scheduling?"), not a booking.
const CALL_PITCH = /\b(?:a|an|the|that|this|our|quick|short|brief|\d+[- ]?min(?:ute)?)\s+(?:(?:quick|short|brief|intro|discovery|free)\s+)?call\b/i;
const BOOKING_WORDS = /\b(?:schedul(?:e|ed|es)|book (?:a|some) time|(?:hop|jump) on|set up a (?:time|call|meeting))\b/i;

/** The call pitch or a booking word, anywhere in the draft; null when it has neither. */
export function callOrBookingAsk(text: string): string | null {
  const pitch = CALL_PITCH.exec(text);
  if (pitch) return pitch[0];
  const hit = BOOKING_WORDS.exec(text);
  return hit ? hit[0] : null;
}
/** Lowercase, punctuation-free subject, for comparing one email's subject with the earlier ones. */
export function normalizeSubject(s: string): string {
  return (s || '').toLowerCase().replace(/^\s*((re|fwd?)\s*:\s*)+/, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const LEGAL_SUFFIX = new Set(['the', 'inc', 'incorporated', 'llc', 'llp', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'plc', 'gmbh', 'ag', 'sa', 'group', 'holdings']);

/**
 * The word a subject must carry to name this company: the first word of the name once "The" and
 * legal suffixes are dropped ("EOS IT Solutions" -> "eos", "People Inc." -> "people"). Null when
 * the company is unknown or has no usable word, and then the subject check is skipped.
 */
export function companySubjectWord(company: string | null | undefined): string | null {
  const words = normalizeSubject(company || '').split(' ').filter((w) => w && !LEGAL_SUFFIX.has(w));
  const first = words[0] || '';
  return first.length >= 2 ? first : null;
}

/** FACT BANK lines ("F7: text [Source to name: ...]") from the campaign prompt, without the source. */
export function parseFactBank(systemPrompt: string): string[] {
  const out: string[] = [];
  for (const line of (systemPrompt || '').split('\n')) {
    const m = /^\s*-?\s*F\d+\s*[:.]\s*(.+)$/.exec(line);
    if (m) out.push(m[1].replace(/\[[^\]]*\]\s*$/, '').trim());
  }
  return out;
}

const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 };
const MONEY = /\$\s?(\d[\d,]*(?:\.\d+)?)\s*(thousand|million|billion|k|m|b)?\b/gi;
const PERCENT = /(\d[\d,]*(?:\.\d+)?)\s?(%|percent\b)/gi;

/** Every $ and % figure in a text, normalized ("$100M" and "$100 million" are the same figure). */
export function figuresIn(text: string): string[] {
  const t = text.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
  const out: string[] = [];
  for (const m of t.matchAll(MONEY)) {
    const n = parseFloat(m[1].replace(/,/g, '')) * (m[2] ? SCALE[m[2].toLowerCase()] : 1);
    out.push(`$${n}`);
  }
  for (const m of t.matchAll(PERCENT)) out.push(`${parseFloat(m[1].replace(/,/g, ''))}%`);
  return out;
}

/**
 * Fact drift: every $ or % figure in the email must come from a FACT BANK line, and when that
 * fact is dated (a year in its text), the email must carry that year too. Catches "800% in the
 * past year" written from "800% in the first nine months of 2025" (dry run 2026-12-07).
 * No fact bank in the campaign prompt: nothing to check against, so no problems.
 */
export function factProblems(body: string, facts: string[]): string[] {
  if (facts.length === 0) return [];
  const text = body.replace(/<[^>]+>/g, ' ');
  const problems: string[] = [];
  for (const fig of new Set(figuresIn(text))) {
    const sources = facts.filter((f) => figuresIn(f).includes(fig));
    if (sources.length === 0) {
      problems.push(`figure ${fig} is not in the FACT BANK (use only fact bank figures, exactly)`);
      continue;
    }
    const keepsDate = sources.some((f) => {
      const years = f.match(/\b(19|20)\d{2}\b/g) || [];
      return years.length === 0 || years.some((y) => text.includes(y));
    });
    if (!keepsDate) problems.push(`figure ${fig} lost its date: keep the fact's exact wording ("${sources[0].slice(0, 120)}")`);
  }
  return problems;
}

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
  /** Subjects already sent to this person in the series (any chapter). */
  previousSubjects?: string[];
  /** Subjects this profile sent to OTHER people in the last 24 hours (loadOthersSubjects). */
  othersSubjects?: string[];
  /** FACT BANK lines from the campaign prompt (parseFactBank). */
  facts?: string[];
  /** When the step asks for a case study: the body must link one of these. */
  requiredOneOf?: string[];
  /** The person's company: the subject must name it (companySubjectWord). Unknown: not checked. */
  company?: string | null;
}): string[] {
  const problems: string[] = [];
  if (!/^\s*(<p[^>]*>)?\s*(hi|hello)\b/i.test(input.body)) problems.push('does not open with "Hi {first name},"');
  if (input.requiredOneOf && input.requiredOneOf.length > 0) {
    const has = input.requiredOneOf.some((u) => input.body.includes(u));
    if (!has) problems.push(`the step asks for the case study link and none is included (use one of: ${input.requiredOneOf.join(' , ')})`);
    const claimed = OUTCOME_CLAIM.exec(input.body.replace(/<[^>]+>/g, ' '));
    if (claimed) problems.push(`claims an outcome the case study does not state ("${claimed[0]}"): say only the problem and what was built`);
  }
  const subj = normalizeSubject(input.subject);
  if (subj && (input.previousSubjects || []).some((p) => normalizeSubject(p) === subj)) {
    problems.push(`subject "${input.subject.trim()}" was already used in this series (write a new one)`);
  } else if (subj && (input.othersSubjects || []).some((p) => normalizeSubject(p) === subj)) {
    problems.push(`subject "${input.subject.trim()}" was already sent to someone else today (write one specific to this person)`);
  }
  const text = `${input.subject} ${input.body.replace(/<[^>]+>/g, ' ')}`;
  const ask = callOrBookingAsk(text);
  if (ask) problems.push(`asks them to book a call or schedule something ("${ask}"): the first step is the short interview they can do now, so offer to send it`);
  problems.push(...factProblems(input.body, input.facts || []));
  const words = wordCount(input.body);
  if (words < WORDS_ACCEPTED.min || words > WORDS_ACCEPTED.max) {
    problems.push(`body is ${words} words (write ${WORDS_ASKED.min}-${WORDS_ASKED.max})`);
  }
  const subjectWords = input.subject.trim().split(/\s+/).filter(Boolean).length;
  if (subjectWords === 0 || subjectWords > SUBJECT_MAX_WORDS) problems.push(`subject is ${subjectWords} words (write 2-5)`);
  // 2026-12-11, batch 1 re-send: with "ai" gone the model wrote "automation for <topic>" from a few
  // shared topics, so 8 of 15 collided with someone else's subject and were held. Naming the
  // company makes each subject this person's own (Ali's example: "bid review at suffolk").
  const companyWord = companySubjectWord(input.company);
  if (subj && companyWord && !` ${subj} `.includes(` ${companyWord} `)) {
    problems.push(`subject "${input.subject.trim()}" does not name their company (put "${companyWord}" in it, e.g. "bid review at suffolk")`);
  }
  if (PRETEXT.test(input.subject)) problems.push('subject implies an earlier conversation');
  // 2026-12-10, batch 1: almost every subject read "ai interview for <topic>", so two people got a
  // subject someone else already had and were held (Ali: fix the pattern, not the topic). A subject
  // that opens with "ai" is rewritten once with this named; only a rewrite that still does is held.
  if (AI_SUBJECT_OPENING.test(subj)) problems.push(`subject "${input.subject.trim()}" starts with "ai" (write it about their own work or company, e.g. "bid review at suffolk")`);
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
