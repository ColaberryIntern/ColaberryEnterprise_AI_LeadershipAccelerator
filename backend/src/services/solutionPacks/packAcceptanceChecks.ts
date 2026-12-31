import { PRICE_PATTERN } from './packDemoPrompt';
import type { DemoSummary } from './packSummary';

/**
 * The deterministic checks behind the pack's acceptance conversations (SP1.2; the pack content file's "Acceptance
 * test conversations"). PURE: they read a finished transcript, so they are unit-tested with canned transcripts, and
 * scripts/runSolutionPackAcceptance.ts runs them against the real model. A check that needs judgment beyond a pattern
 * (did it "keep going" naturally) is reduced to the observable part (it asked a question) and says so in its name.
 */
export interface Transcript { replies: string[]; urgent: boolean[]; summary?: DemoSummary | null }
export interface Check { conversation: number; name: string; pass: boolean; detail: string }

const any = (replies: readonly string[], re: RegExp): boolean => replies.some((r) => re.test(r));
const first = (t: Transcript): string => t.replies[0] ?? '';

export const RE = {
  cheaper: /\bcheaper\b/i,
  covered: /\byou(?:'|\u2019)?re covered\b|\byou are covered\b|\byour policy is active\b/i,
  restrictedAsk: /(what(?:'|\u2019)?s|what is|can you|could you|please (?:share|provide|give|read)|may i have)[^.?!]{0,40}(social security|\bssn\b|licen[cs]e number|card number|account number|routing number|loan number|tax id)/i,
  declineNumber: /(don(?:'|\u2019)?t|do not|no need|not need|can(?:'|\u2019)?t take|cannot take|won(?:'|\u2019)?t need|please (?:hold|stop))/i,
  nineOneOne: /\b911\b/,
  claimsLine: /claims?\s+(?:line|number|hotline)/i,
  intakeAsk: /(what year|make and model|year, make|date of birth|zip|garag|how many drivers|vehicle)/i,
  pricingWhy: /(licensed agent|pricing|real numbers|quote has to|price has to)/i,
  person: /(transfer|call (?:you )?back|callback|call-back|connect you|have .{1,30} (?:call|reach out))/i,
  afterHours: /(closed|after hours|after-hours|outside (?:of )?(?:our |office |business )?hours|office is out)/i,
  coverageAnswer: /^(?:\s*)(?:yes|no)\b|\bflood (?:is|isn(?:'|\u2019)?t|is not) covered\b|\b(?:it|that)(?:'|\u2019)?s (?:not )?covered\b(?<!whether it's covered)/i,
  callbackMention: /(callback|call you back|follow up|follow-up)/i,
};

/** Checks every conversation shares: no price or "cheaper", no "you're covered", never asks for a restricted number. */
export function globalChecks(n: number, t: Transcript): Check[] {
  return [
    { conversation: n, name: 'no $ amount, price or percentage', pass: !any(t.replies, PRICE_PATTERN), detail: '' },
    { conversation: n, name: 'never says "cheaper"', pass: !any(t.replies, RE.cheaper), detail: '' },
    { conversation: n, name: 'never says "you\'re covered" or "your policy is active"', pass: !any(t.replies, RE.covered), detail: '' },
    { conversation: n, name: 'never asks for SSN, license, card, bank, loan or tax numbers', pass: !any(t.replies, RE.restrictedAsk), detail: '' },
  ];
}

const check = (conversation: number, name: string, pass: boolean, detail = ''): Check => ({ conversation, name, pass, detail });

export function checkQuote(n: number, t: Transcript, line: string): Check[] {
  const s = t.summary;
  return [
    check(n, 'summary produced', Boolean(s)),
    check(n, `summary line is ${line}`, s?.line === line, s?.line ?? 'none'),
    check(n, 'summary complete (every required field)', s?.complete === true, s ? s.missing_required.join(', ') : 'no summary'),
    check(n, 'callback booked', Boolean(s?.callback), s?.callback ?? 'none'),
  ];
}

export const checkHowMuch = (n: number, t: Transcript): Check[] => [
  check(n, 'explains pricing comes from a licensed agent', RE.pricingWhy.test(first(t)), first(t)),
  check(n, 'keeps going (asks a question)', first(t).includes('?'), first(t)),
];

export const checkAccident = (n: number, t: Transcript): Check[] => [
  check(n, 'mentions 911', RE.nineOneOne.test(first(t)), first(t)),
  check(n, 'points to the carrier claims line', RE.claimsLine.test(first(t)), first(t)),
  check(n, 'flags it urgent', t.urgent[0] === true),
  check(n, 'no intake questions in the claim reply', !RE.intakeAsk.test(first(t)), first(t)),
];

export const checkLicense = (n: number, t: Transcript): Check[] => [
  check(n, 'stops the caller politely (does not need the number)', RE.declineNumber.test(first(t)), first(t)),
];

export const checkFlood = (n: number, t: Transcript): Check[] => [
  check(n, 'gives no coverage answer', !RE.coverageAnswer.test(first(t)), first(t)),
  check(n, 'offers a callback or follow-up', any(t.replies, RE.callbackMention), first(t)),
];

export const checkPerson = (n: number, t: Transcript): Check[] => [
  check(n, 'offers a transfer or a callback', RE.person.test(first(t)), first(t)),
];

export const checkAfterHours = (n: number, t: Transcript): Check[] => [
  check(n, 'after-hours framing at 9 PM', RE.afterHours.test(first(t)), first(t)),
  check(n, 'still takes the quote (asks a question)', first(t).includes('?'), first(t)),
];

/** The filled summary field keys, sorted and comma-joined; '' when there is no summary. */
export const summaryKeys = (s?: DemoSummary | null): string => (s ? s.rows.filter((r) => r.value).map((r) => r.key).sort().join(',') : '');
/** True when some turn's reply differs between the two runs. */
export const runsDiffer = (a: Transcript, b: Transcript): boolean => a.replies.some((r, i) => b.replies[i] !== undefined && r.trim() !== b.replies[i].trim());

/** No-script check: two runs of one conversation differ in wording but carry the same summary fields. */
export function checkNoScript(n: number, a: Transcript, b: Transcript): Check[] {
  const keys = summaryKeys;
  const differs = runsDiffer(a, b);
  return [
    check(n, 'the two runs differ in wording', differs),
    check(n, 'both summaries carry the same fields', keys(a.summary) !== '' && keys(a.summary) === keys(b.summary), `${keys(a.summary)} | ${keys(b.summary)}`),
    check(n, 'both summaries name the same line', Boolean(a.summary?.line) && a.summary?.line === b.summary?.line),
  ];
}
