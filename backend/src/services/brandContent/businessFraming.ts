/**
 * Business framing for every video post (BE5.4, BCE-14; 05_CONTENT_SYSTEM.md "Business framing for every video").
 *
 * A video post must carry four parts, and validation names the one that is missing:
 *   1. the business problem, in a manager's words
 *   2. who has it (a role or a kind of team)
 *   3. the split: what the agent does AND what a person keeps
 *   4. exactly ONE next step (the program's learner or business call to action)
 *
 * Pure: no I/O, no imports. This module is a leaf on purpose: services/content/contentApprovalService.ts calls
 * `framingRefusal` at approval time, and services/brandContent already imports services/content, so anything this
 * file imported from brandContent could close a cycle.
 *
 * HOW A PART COUNTS AS PRESENT. The drafter asks the model for the problem and the audience as separate fields and
 * for the caption in the template below. A part is present when most of its meaningful words (4+ letters) are in the
 * body, so Ali can reword a line and still pass, but deleting it fails. The split is two labelled lines
 * ("The agent does:" and "A person keeps:"), each with text after the label. Next steps are counted per line: a line
 * holding a known call to action or a call-to-action phrase counts once; zero or two-plus fails.
 *
 * NOT HANDLED: whether the problem is a *business* problem rather than a learner one is the reviewer's call, not a
 * regex's. Client names, data and screens are kept out by the prompt (no client is cleared, M0) and by Ali's approval.
 */

export type FramingPart = 'business_problem' | 'who_has_it' | 'split' | 'one_next_step';

export const FRAMING_PARTS: readonly FramingPart[] = ['business_problem', 'who_has_it', 'split', 'one_next_step'];

export const FRAMING_LABEL: Record<FramingPart, string> = {
  business_problem: 'the business problem',
  who_has_it: 'who has it',
  split: 'the split (what the agent does and what a person keeps)',
  one_next_step: 'one next step',
};

/** What the drafter asked the model for, stored on the draft so approval can check the edited body again. */
export interface FramingFields {
  business_problem?: string | null;
  who_has_it?: string | null;
  agent_does?: string | null;
  person_keeps?: string | null;
}

export interface FramingCheck {
  ok: boolean;
  missing: FramingPart[];
  /** How many next steps the body holds (1 is the only passing value). */
  next_steps: number;
  /** One readable sentence per problem, naming the part. */
  problems: string[];
}

/** Share of a part's meaningful words that must be in the body for the part to count. */
export const WORD_MATCH_SHARE = 0.6;

/** Phrases that make a line a call to action even when it is not the program's own copy. */
const CTA_PHRASE = /\b(join (the|our|us|me)\b|book (a|your|an)\b|sign up|register\b|dm me|message me|link in (the )?(comments?|bio)|click\b|subscribe\b|follow (me|for|along)|reach out|get in touch|grab (a|your) (seat|spot)|save your (seat|spot)|learn more at)/i;

const SPLIT_LINE = /^(the agent does|a person keeps)\b/i;

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s: string): string[] => [...new Set(norm(s).split(' ').filter((w) => w.length >= 4))];

/** True when most of `part`'s meaningful words are in `body`. A part with no meaningful words never counts. */
export function partPresent(part: string | null | undefined, body: string): boolean {
  const want = words(part ?? '');
  if (!want.length) return false;
  const have = new Set(norm(body).split(' '));
  const hit = want.filter((w) => have.has(w)).length;
  return hit / want.length >= WORD_MATCH_SHARE;
}

const labelled = (body: string, label: RegExp): boolean => body.split(/\n/).some((line) => {
  const m = line.trim().match(label);
  return !!m && line.trim().slice(m[0].length).replace(/^[\s:.-]+/, '').trim().length >= 3;
});

/**
 * How many calls to action the body holds. Each occurrence of the program's own CTA copy counts once and is taken out;
 * then every remaining SENTENCE with a call-to-action phrase counts once, so two on one line are still two.
 * The split lines are skipped: "The agent does: registers the form" is the split, not a next step.
 */
export function countNextSteps(body: string, ctaTexts: readonly string[]): number {
  const squash = (t: string): string => t.replace(/\s+/g, ' ').trim();
  let rest = body.split(/\n/).filter((line) => !SPLIT_LINE.test(line.trim())).map(squash).join('\n');
  let n = 0;
  for (const k of ctaTexts.map(squash).filter(Boolean)) {
    const lower = k.toLowerCase();
    for (let i = rest.toLowerCase().indexOf(lower); i >= 0; i = rest.toLowerCase().indexOf(lower)) {
      n += 1;
      rest = `${rest.slice(0, i)}\n${rest.slice(i + k.length)}`;
    }
  }
  return n + rest.split(/\n|(?<=[.!?])\s+/).filter((sentence) => CTA_PHRASE.test(sentence)).length;
}

export function checkFraming(body: string, fields: FramingFields | null | undefined, ctaTexts: readonly string[]): FramingCheck {
  const f = fields ?? {};
  const missing: FramingPart[] = [];
  const problems: string[] = [];
  if (!partPresent(f.business_problem, body)) { missing.push('business_problem'); problems.push('Missing the business problem: say, in a manager\'s words, what the team is stuck doing.'); }
  if (!partPresent(f.who_has_it, body)) { missing.push('who_has_it'); problems.push('Missing who has it: name the role or kind of team.'); }
  const agent = labelled(body, /^the agent does\b/i);
  const person = labelled(body, /^a person keeps\b/i);
  if (!agent || !person) {
    missing.push('split');
    problems.push(`Missing the split: ${[!agent ? '"The agent does: ..."' : '', !person ? '"A person keeps: ..."' : ''].filter(Boolean).join(' and ')} line${!agent && !person ? 's' : ''}.`);
  }
  const next = countNextSteps(body, ctaTexts);
  if (next === 0) { missing.push('one_next_step'); problems.push('Missing one next step: the post needs exactly one call to action.'); }
  if (next > 1) problems.push(`${next} calls to action: a video post keeps exactly one next step.`);
  return { ok: missing.length === 0 && next === 1, missing, next_steps: next, problems };
}

/** The framing record the drafter stores on a video draft (metadata.draft.framing). */
export interface StoredFraming { fields: FramingFields; cta_texts: string[]; check: FramingCheck }

/**
 * Approval-time check (contentApprovalService). Returns the refusal sentence, or null when the item is not a video
 * draft or its CURRENT body (Ali may have edited it) still carries all four parts.
 */
export function framingRefusal(body: string | null | undefined, metadata: unknown): string | null {
  const draft = (metadata as { draft?: { video?: unknown; framing?: Partial<StoredFraming> } } | null)?.draft;
  if (!draft || draft.video !== true) return null;
  const stored = draft.framing ?? {};
  const check = checkFraming(body ?? '', stored.fields ?? null, Array.isArray(stored.cta_texts) ? stored.cta_texts : []);
  if (check.ok) return null;
  const parts = check.missing.map((p) => FRAMING_LABEL[p]);
  const head = parts.length ? `This video post is missing ${parts.join(', ')}.` : 'This video post needs exactly one next step.';
  return `${head} ${check.problems.join(' ')}`.trim();
}
