import { BANNED_COPY_RULES, type BannedWordRule } from '../../content/bannedCopyRule';
import { assertRules, findBannedCopy } from '../../content/bannedCopyMatch';

/**
 * The matcher moved to `services/content/bannedCopyMatch.ts` on 2026-11-02, when
 * `aiMessageService` needed the same decision for campaign copy. It is re-exported here so
 * that every existing importer and the whole existing test suite keep working unchanged:
 * this file's public surface is identical to what it was before the move.
 */
export { CopyRulesAbsentError, findBannedCopy, bannedCopyInstruction } from '../../content/bannedCopyMatch';
export type { BannedCopyHit } from '../../content/bannedCopyMatch';

/**
 * Explorer draft copy guards — the two defects found in the first real draft copy that has
 * ever existed, 2026-10-31.
 *
 * ## How they were found, and why that matters for where they are fixed
 *
 * Fixing `scheduled_emails.id` made the draft writers able to write a row for the first time.
 * The first live render then produced 12 real bodies, and reading them showed two things that
 * no test had ever been in a position to see, because until that day nothing had ever been
 * rendered:
 *
 *   1. ALL 12 advertised the word "free", which 40 TAC 807.172(d) forbids.
 *   2. 5 of 12 carried `href="/portal/runtime/<uuid>"` — a root-relative path, which cannot
 *      resolve in an email client. The other 7 used absolute URLs.
 *
 * NEITHER IS THE MODEL'S FAULT, which is what decides the layer they are fixed at. Both come
 * from `explorer_content_assets`, measured against production:
 *
 *   - 11 of 1403 assets carry the banned word in `title`, and 11 in `summary`. 5 are active,
 *     so reachable by the drafter, including "Welcome to Your Free AI Preview".
 *   - `url` on those rows LITERALLY STORES `/portal/runtime/<uuid>`. The model was faithfully
 *     reproducing a relative path we handed it.
 *
 * So the generator is quoting its inputs correctly and a prompt change fixes nothing. The
 * inputs are wrong for the email channel, and that is a boundary problem.
 *
 * ## Why the data is not edited instead
 *
 * The obvious alternative is to rewrite the 11 titles. It is the wrong fix: most are real
 * titles of real third-party content ("The Easiest FREE AI Tools for Beginners in 2026",
 * "Efficient Reasoning with Training-Free Contrastive Decoding"). Editing them would falsify
 * a citation to make a lint pass, and "Training-Free" is a technical term that is not an
 * advertisement at all. The asset store is a catalogue of what exists; the EMAIL is the
 * advertisement. The rule binds the advertisement, so the guard belongs at that boundary.
 *
 * Nor are the titles string-surgeried into compliance. Removing the word from
 * "Training-Free Contrastive Decoding" yields "Training- Contrastive Decoding", which is
 * mangled text presented as a source's own title. A guard that corrupts a citation to
 * satisfy itself is worse than the violation.
 *
 * ## The shape chosen: exclude on the way in, refuse on the way out
 *
 * `isSafeToAdvertise` keeps banned-word assets out of the prompt, so the generator is never
 * handed the word. `bannedCopyIssues` reads the FINAL body and refuses it if the word
 * survived anyway. The first keeps the feature working; the second makes it impossible for
 * the word to reach a person even if some other input introduces it later.
 *
 * The cost of the exclusion is measured, not assumed: 5 of 468 active assets, about 1%.
 *
 * ## Rules are an argument, and the matcher lives elsewhere
 *
 * The matching itself, the word-boundary regex and the idiom exemption now live in
 * `services/content/bannedCopyMatch.ts`, because `aiMessageService` needs the same decision
 * for campaign copy and two matchers would drift apart. Its header carries the reasoning.
 * What stays here is the Explorer-specific part: which fields of an asset are screened, how a
 * relative href is resolved, and how the rule is phrased for the model.
 *
 * An empty rule set throws rather than returning "clean", in the matcher and in every wrapper
 * below. Returning clean would be a silent pass, which is the failure this whole subsystem
 * keeps producing; returning "everything is unsafe" would take the feature down over a wiring
 * mistake. A throw is neither, and names the bug.
 */

/**
 * Validator-shaped wrapper: human-readable issue strings naming the authority and the
 * approved phrasings, so whoever reads the rejection does not have to go and find the rule.
 */
export function bannedCopyIssues(
  content: string,
  rules: readonly BannedWordRule[] = BANNED_COPY_RULES,
): string[] {
  const byId = new Map(rules.map((r) => [r.id, r]));
  return findBannedCopy(content, rules).map((hit) => {
    const rule = byId.get(hit.rule_id);
    const alternatives = rule?.approvedAlternatives.join('" or "') ?? '';
    return (
      `Explorer copy advertises the banned word "${hit.text}" (${hit.rule_id}). `
      + `${rule?.reason ?? ''} Write "${alternatives}" instead.`
    );
  });
}

/**
 * Whether a content asset may be quoted in an advertisement.
 *
 * Checks every field that can reach the copy. `title` and `summary` both carry the word on
 * all 11 affected rows in production, so checking only the title would have let the summary
 * through on every one of them.
 */
export function isSafeToAdvertise(
  asset: { title?: string | null; summary?: string | null },
  rules: readonly BannedWordRule[] = BANNED_COPY_RULES,
): boolean {
  assertRules(rules, 'isSafeToAdvertise');
  const fields = [asset.title ?? '', asset.summary ?? ''];
  return fields.every((f) => findBannedCopy(f, rules).length === 0);
}

/**
 * An `href` value that an email client can follow, or null when it cannot be made into one.
 *
 * Root-relative (`/portal/runtime/...`) is the measured defect and is resolved against the
 * public app base. Absolute URLs, `mailto:`, `tel:` and in-page anchors are returned
 * unchanged. A protocol-relative `//host/path` is NOT rewritten: it already names a host, and
 * prefixing a base would corrupt it.
 *
 * Anything else — a bare `portal/runtime/x`, an empty value — returns null, because guessing
 * what a malformed link meant is how a guard starts inventing destinations.
 */
export function absolutizeHref(href: string, baseUrl: string): string | null {
  const value = href.trim();
  if (value === '') return null;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return value; // https:, mailto:, tel:
  if (value.startsWith('#')) return value;
  if (value.startsWith('//')) return value;
  if (value.startsWith('/')) return `${baseUrl.replace(/\/+$/, '')}${value}`;
  return null;
}

export interface AbsolutizeResult {
  /** The HTML with every root-relative `href` resolved against the base. */
  html: string;
  /** How many hrefs were rewritten. Zero on already-absolute copy. */
  rewritten: number;
  /** Hrefs that could not be made absolute, verbatim. Non-empty means the copy is broken. */
  unresolvable: string[];
}

/**
 * Resolve every root-relative `href` in an HTML body against `baseUrl`.
 *
 * Returns the count and the unresolvable set rather than just the new string, because a
 * rewriter that reports nothing cannot be asserted on: a test that only compares output
 * passes identically when the function silently matched nothing at all. The count is the
 * control.
 */
export function absolutizeHrefs(html: string, baseUrl: string): AbsolutizeResult {
  const unresolvable: string[] = [];
  let rewritten = 0;
  const out = html.replace(
    /\bhref\s*=\s*(["'])(.*?)\1/gi,
    (whole, quote: string, value: string) => {
      const resolved = absolutizeHref(value, baseUrl);
      if (resolved === null) {
        unresolvable.push(value);
        return whole;
      }
      if (resolved === value) return whole;
      rewritten += 1;
      return `href=${quote}${resolved}${quote}`;
    },
  );
  return { html: out, rewritten, unresolvable };
}

/** Issue strings for links an email client could not follow. */
export function emailLinkIssues(html: string, baseUrl: string): string[] {
  return absolutizeHrefs(html, baseUrl).unresolvable.map(
    (href) =>
      `Explorer copy contains a link an email client cannot follow: "${href}". `
      + 'An email has no page to be relative to, so every href must be absolute.',
  );
}

/**
 * VOICE STYLE: the enforcement arm of Colaberry Training's published brand voice (Ali, 2026-12-02).
 *
 * ## Why these exist at all
 *
 * The brand voice was published as rule set v1 and it genuinely reaches the model: the Explorer
 * system prompt measures 3,309 characters with it against 1,167 without, tone and guidance
 * verbatim. The model then followed it PARTLY. All three drafts rendered under v1 ended on an
 * exclamation mark and one used a colon-separated subject label, both forbidden by name in the
 * guidance it had just been given.
 *
 * That is what an instruction gets. This repo already draws the line: banned words, the selling
 * ban, unresolved facts and allowed links are SCREENED, and a draft that breaks them does not
 * ship. The voice's style rules were not in any screen, so they were advice. These two are the
 * objective ones, and objective is the whole test for belonging here: "no exclamation mark" and
 * "no colon label" need no judgment. Padding and flattery are also forbidden by the voice and
 * are deliberately NOT here, because no function can decide them.
 *
 * ## Repair or refuse, decided by measurement rather than taste
 *
 * Measured over all 72 Explorer drafts in production on 2026-12-03:
 *
 *   - 65 of 72 bodies contain an exclamation mark (90%).
 *   -  3 of 72 subjects contain a colon (4%).
 *   - and 2,157 of the 2,222 emails SENT in the last 30 days contain one, which is why this
 *     lives here and not in the shared `screenMayaCopy` that campaign and countdown copy pass.
 *
 * So refusing on exclamation marks would reject nine drafts in ten: not a guard, an outage of
 * the drafting pipeline. It is REPAIRED instead, and the repair is legitimate for the same
 * reason the relative-link repair is: there is exactly one compliant form of a sentence that
 * ends in "!" and no guessing is involved in reaching it.
 *
 * ## THE COLON RULE WAS RE-MEASURED ON 2026-12-05 AND ITS OWN DOCTRINE REVERSED IT
 *
 * The paragraph that used to stand here refused a colon label on two grounds: that it costs
 * almost nothing at 4%, and that which side to keep is a judgment about meaning. Measured
 * against a full day of production drafting rather than 72 rows, both grounds failed.
 *
 *   - 108 of 1,005 drafts rendered on 2026-12-05 were refused for a colon (10.7%, not 4%).
 *   -   0 of the 797 that passed contain a colon, so nothing accepted relies on one.
 *
 * 10.7% is not "almost nothing": it is the single largest refusal reason in the pipeline, and
 * a tenth of the drafting day. The rule had become the outage it was written to avoid.
 *
 * The second ground, which side to keep, turned out to be answerable in the only cases that
 * actually occur. Grouping all 108 subjects, the left side is a CATEGORY OR PROGRESS LABEL
 * ("Next step", "Your first step", "Upcoming live event") and the right side names the thing
 * itself, which is exactly what the brand voice asks for. "Upcoming live event: My Boss Can't
 * See That" wants to be "My Boss Can't See That". That is not a judgment, it is a closed list.
 *
 * So the colon label joins the exclamation mark as a REPAIR, under three limits that keep it
 * from becoming a guess:
 *
 *   1. A CLOSED LIST. Only the labels in `SUBJECT_LABELS`, which were read off production and
 *      are reviewable in one screen, are stripped. An unrecognised label is still refused, so
 *      a new one appears as a refusal to be read rather than as silent surgery on a subject
 *      nobody checked. 81 of the 108 are repaired by this list; 27 stay refused.
 *   2. THE REMAINDER MUST STAND ALONE. At least `MIN_SUBJECT_WORDS` words, or the strip would
 *      leave a two-word fragment that satisfies the colon rule and fails the voice anyway.
 *   3. THE REPAIRED SUBJECT RE-ENTERS EVERY SCREEN. The caller screens what the repair
 *      returned, not what the model wrote, so a strip that happens to produce a false progress
 *      claim or a banned word is refused on that ground. A repair cannot launder a subject
 *      past a guard. This is the invariant the tests assert directly.
 *
 * `voiceStyleIssues` is unchanged and stays the backstop: anything still carrying a colon
 * after the repair is refused exactly as before.
 */

/** A colon that separates a label from its subject. A clock time is not one. */
const SUBJECT_LABEL_COLON = /(?<!\d):(?!\d)/;

/**
 * Sentence-ending "!" becomes ".", leaving tag interiors untouched.
 *
 * TAGS ARE SKIPPED ON PURPOSE. An "!" can legitimately sit inside an href or an attribute, and
 * rewriting it there would corrupt a URL to fix a style rule. Runs of "!!" collapse to a single
 * ".", because "..?" is not a compliant form either.
 */
export function repairExclamations(html: string): { html: string; repaired: number } {
  let repaired = 0;
  const out = String(html ?? '').replace(/<[^>]*>|!+/g, (match) => {
    if (match.startsWith('<')) return match;
    repaired += 1;
    return '.';
  });
  return { html: out, repaired };
}

/**
 * The labels a subject may be carrying, lowercased. A CLOSED LIST, read off production.
 *
 * Every entry was observed as the left side of a colon in the 108 subjects refused on
 * 2026-12-05, with its count that day. They are all the same kind of thing: a category or a
 * progress marker prefixed to the real subject.
 *
 *   next step (16), your next step (15), your first step (14), upcoming live event (23, in two
 *   casings), next lesson (4), your next lesson, cohort activity, in the community
 *
 * ADDING TO THIS LIST IS A DELIBERATE ACT. That is the point of it being closed: an unknown
 * label is refused and shows up in the queue's issue text, so the next one is a decision
 * somebody makes after reading it, not a silent rewrite. Matching is case-insensitive, which
 * is why "Upcoming Live Event" needs no second entry.
 */
export const SUBJECT_LABELS: readonly string[] = Object.freeze([
  'next step',
  'your next step',
  'first step',
  'your first step',
  'next lesson',
  'your next lesson',
  'upcoming live event',
  'live event',
  'cohort activity',
  'in the community',
]);

/**
 * The fewest words a stripped subject may be left with.
 *
 * The brand voice asks for four to seven words. Three is the floor rather than four because
 * the voice is advice about length and this is a mechanical safety limit: its job is only to
 * stop the strip from leaving a fragment. A two-word remainder ("The Lab", "Week Three") reads
 * as a truncation rather than a subject, so those stay refused and a person decides.
 */
export const MIN_SUBJECT_WORDS = 3;

/**
 * Strip a known label from a subject, or leave it exactly as it was.
 *
 * ONLY THE FIRST COLON IS CONSIDERED. A subject with two colons is not a labelled subject, it
 * is a different shape, and the remainder would still carry one, so it is left for the refusal.
 *
 * Returns `repaired: false` and the original string whenever anything does not fit, so the
 * caller's screens see an unmodified subject and refuse it on the existing ground. There is no
 * partial outcome and nothing is guessed.
 */
export function repairSubjectLabel(subject: string): { subject: string; repaired: boolean } {
  const original = String(subject ?? '');
  const at = original.indexOf(':');
  if (at <= 0) return { subject: original, repaired: false };

  const label = original.slice(0, at).trim().toLowerCase();
  if (!SUBJECT_LABELS.includes(label)) return { subject: original, repaired: false };

  const rest = original.slice(at + 1).trim();
  // A surviving colon means the remainder is itself labelled. Refuse rather than loop.
  if (!rest || rest.includes(':')) return { subject: original, repaired: false };
  if (rest.split(/\s+/).filter(Boolean).length < MIN_SUBJECT_WORDS) {
    return { subject: original, repaired: false };
  }
  return { subject: rest, repaired: true };
}

/**
 * Issue strings for the style rules that are refused rather than repaired.
 *
 * Takes the subject only. The body's one objective rule is repairable, so it never reaches here;
 * returning a body issue as well would refuse the 90% this is specifically designed not to.
 *
 * Still the backstop after `repairSubjectLabel`: an unrecognised label, a remainder too short
 * to stand alone, or a second colon all arrive here unchanged and are refused as before.
 */
export function voiceStyleIssues(subject: string): string[] {
  const s = String(subject ?? '');
  if (!SUBJECT_LABEL_COLON.test(s)) return [];
  return [
    `Explorer subject uses a colon-separated label: "${s}". `
    + 'The published brand voice (v1) asks for four to seven words naming the thing itself. '
    + 'Which side of the colon to keep is a judgment about meaning, so this is refused rather '
    + 'than rewritten.',
  ];
}
