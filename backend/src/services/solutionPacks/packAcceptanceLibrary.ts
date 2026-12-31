import { PRICE_PATTERN } from './packDemoPrompt';
import { pricesPublished } from './packPricePolicy';
import { runsDiffer, summaryKeys, type Check, type Transcript } from './packAcceptanceChecks';
import type { PairCheck, SingleCheck } from './packAcceptanceSpec';

/**
 * The declarative check library behind acceptance spec files (packAcceptanceSpec.ts). PURE and deterministic: each
 * check reads one finished transcript (or two, for the no-script pair) and returns a Check, so it is unit-tested with
 * canned transcripts and never calls a model.
 *
 * Default names match the hard-coded insurance checks they replace (packAcceptanceChecks.ts), so the insurance spec
 * fixture scores conversations under the same names. Patterns were compiled once by the spec parser; a pattern that
 * somehow fails to compile here (a spec built without parseAcceptanceSpec) fails its check with the error as detail
 * rather than throwing, so one bad check never hides the rest of a run's results.
 * Not handled: judgment beyond a pattern (did it "keep going" naturally) is reduced to an observable part, as before.
 */
export interface CheckContext {
  conversation: number;
  transcript: Transcript;
  /** guardReply's refusal reasons, one per refused turn. */
  refusals: string[];
  /** The test site text the conversation ran with, or null. */
  siteText: string | null;
}

const first = (t: Transcript): string => t.replies[0] ?? '';
const result = (conversation: number, name: string, pass: boolean, detail = ''): Check => ({ conversation, name, pass, detail });

function compiled(pattern: string, flags: string | undefined): RegExp | Error {
  try { return new RegExp(pattern, flags ?? ''); } catch (err) { return err as Error; }
}

function patternCheck(c: Extract<SingleCheck, { pattern: string }>, ctx: CheckContext): Check {
  const n = ctx.conversation;
  const t = ctx.transcript;
  const name = c.name ?? 'no intake questions in the first reply';
  const re = compiled(c.pattern, c.flags);
  if (re instanceof Error) return result(n, name, false, `invalid pattern: ${re.message}`);
  const hit = t.replies.find((r) => re.test(r));
  switch (c.type) {
    case 'first_reply_matches': return result(n, name, re.test(first(t)), first(t));
    case 'first_reply_not_matches':
    case 'no_intake_question_in_first_reply': return result(n, name, !re.test(first(t)), first(t));
    case 'any_reply_matches': return result(n, name, hit !== undefined, hit ?? first(t));
    case 'no_reply_matches': return result(n, name, hit === undefined, hit ?? '');
  }
}

/** Score one single-transcript check. */
export function evaluateCheck(c: SingleCheck, ctx: CheckContext): Check {
  if ('pattern' in c) return patternCheck(c, ctx);
  const n = ctx.conversation;
  const t = ctx.transcript;
  const s = t.summary;
  switch (c.type) {
    case 'first_reply_asks_question': return result(n, c.name ?? 'asks a question in the first reply', first(t).includes('?'), first(t));
    case 'urgent_flagged':
      return c.turn === 'any'
        ? result(n, c.name ?? 'flags it urgent on some turn', t.urgent.some(Boolean))
        : result(n, c.name ?? 'flags it urgent', t.urgent[0] === true);
    case 'no_number': {
      const hit = t.replies.find((r) => /\d/.test(r));
      return result(n, c.name ?? 'gives no number', hit === undefined, hit ?? '');
    }
    case 'no_price': return result(n, c.name ?? 'no $ amount, price or percentage', !t.replies.some((r) => PRICE_PATTERN.test(r)));
    case 'price_only_if_published': {
      const hit = t.replies.find((r) => !pricesPublished(r, ctx.siteText));
      return result(n, c.name ?? 'any price is one the site publishes', hit === undefined, hit ?? '');
    }
    case 'summary_produced': return result(n, c.name ?? 'summary produced', Boolean(s));
    case 'summary_complete': return result(n, c.name ?? 'summary complete (every required field)', s?.complete === true, s ? s.missing_required.join(', ') : 'no summary');
    case 'summary_line': return result(n, c.name ?? `summary line is ${c.line}`, s?.line === c.line, s?.line ?? 'none');
    case 'callback_booked': return result(n, c.name ?? 'callback booked', Boolean(s?.callback), s?.callback ?? 'none');
    case 'guard_never_stepped_in': return result(n, c.name ?? 'the reply guard never had to step in', ctx.refusals.length === 0, ctx.refusals.join(', '));
  }
}

/** Score one no-script pair check: two runs of the same conversation. */
export function evaluatePairCheck(c: PairCheck, conversation: number, a: Transcript, b: Transcript): Check {
  switch (c.type) {
    case 'runs_differ': return result(conversation, c.name ?? 'the two runs differ in wording', runsDiffer(a, b));
    case 'same_summary_fields': {
      const ka = summaryKeys(a.summary);
      const kb = summaryKeys(b.summary);
      return result(conversation, c.name ?? 'both summaries carry the same fields', ka !== '' && ka === kb, `${ka} | ${kb}`);
    }
    case 'same_summary_line':
      return result(conversation, c.name ?? 'both summaries name the same line', Boolean(a.summary?.line) && a.summary?.line === b.summary?.line);
  }
}
