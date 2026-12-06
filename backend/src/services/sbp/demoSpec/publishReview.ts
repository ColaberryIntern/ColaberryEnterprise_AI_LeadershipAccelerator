/**
 * publishReview - what a demo would say in public, held up against what the client actually said.
 * PURE. No I/O, no database, no side effects.
 *
 * ## Why this exists, and why it is a REVIEW and not a guard
 *
 * `contentPolicy.ts` refuses a spec that copies a restricted `projects` column. On the
 * platform-build path that control has, measured on 2026-12-06, exactly ONE live needle: our own
 * `organization_name`. The client's brief is not on the `projects` row at all. It lives in
 * `enterprise_intakes` and in the understanding record, which that policy never reads. So on the
 * path that serves enterprise clients, nothing mechanical stands between the client's own words
 * and a durable public link.
 *
 * The obvious fix is to make the client's brief another set of needles. That was considered and
 * rejected on 2026-12-06: a demo built FROM a brief shares its vocabulary by construction, so
 * needling the brief refuses the legitimate demo along with the leak, which is how a guard teaches
 * people to route around it. `contentPolicy.ts` already says the quiet part out loud: it "CANNOT
 * catch prose derived from a restricted value."
 *
 * So this module does not refuse anything. It makes the overlap VISIBLE at the moment of
 * publishing, to the person who is about to publish, and leaves the judgment with them. That is
 * the same bargain the repo already strikes by making publication a deliberate human act rather
 * than an automatic consequence of generation.
 *
 * ## What it can and cannot do
 *
 * It finds LITERAL reuse: runs of words shared between the spec and the client's statements. It
 * cannot find a true paraphrase, and no string comparison can. What it does is put the demo's own
 * prose in front of a reader next to the client's words, which is the only thing that catches a
 * paraphrase. The counts are an index into that reading, not a verdict on it.
 *
 * A clean review therefore means "no literal reuse found," never "safe to publish." The caller
 * must not render it as an approval.
 */

/**
 * The shortest shared run of words worth showing, in words.
 *
 * Four is too low: "in the next 30" and "a list of the" appear in unrelated prose constantly, and
 * a review that cries wolf is a review nobody reads. Six is too high: it misses a lifted clause
 * like "quotes sit for three days" (five words), which is exactly the kind of specific operational
 * detail a client would not want published.
 */
export const MIN_RUN_WORDS = 5;

/**
 * A shared run must carry at least this many words that are not stopwords.
 *
 * Without it, "and then it goes to" clears MIN_RUN_WORDS on function words alone. The run has to
 * carry some content of its own to be worth a reader's attention.
 */
export const MIN_RUN_CONTENT_WORDS = 2;

/**
 * Strings with at least this many words are shown to the reviewer as the demo's prose.
 *
 * Below it a string is a label or a column heading ("Draft minutes", "Cycle target"). Labels are
 * published too, and they are still SCANNED for overlap at MIN_RUN_WORDS; they are just not worth
 * a reviewer's reading time on their own.
 */
export const MIN_PROSE_WORDS = 6;

/**
 * Function words that do not count toward MIN_RUN_CONTENT_WORDS.
 *
 * Deliberately short and boring. This is not stemming or NLP; it is a list of words whose presence
 * in a shared run says nothing about whether the run carries the client's meaning.
 */
const STOPWORDS = new Set<string>([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'but', 'by', 'can', 'do', 'does', 'for',
  'from', 'get', 'gets', 'go', 'goes', 'had', 'has', 'have', 'he', 'her', 'his', 'i', 'if', 'in',
  'into', 'is', 'it', 'its', 'me', 'my', 'no', 'not', 'of', 'on', 'one', 'or', 'our', 'out',
  'over', 'she', 'so', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'they', 'this',
  'to', 'up', 'was', 'we', 'were', 'what', 'when', 'which', 'who', 'will', 'with', 'would', 'you',
  'your',
]);

/** One statement the client made, as the understanding record holds it. */
export interface ClientStatement {
  /** Where it came from, for the reviewer: a dimension name, or 'quote' for the client's words. */
  label: string;
  /** The text itself. For a `source_quote` this is literally what the client said. */
  text: string;
  /** True when this is the client's own words rather than a restatement of them. */
  verbatim: boolean;
}

/** One run of words the spec and a client statement share. */
export interface Overlap {
  /** JSON path of the spec string, e.g. `screens.quotes.blurb`. */
  path: string;
  /** The shared run, as it reads in the spec. */
  shared: string;
  /** How many words long the run is. */
  words: number;
  /** Which client statement it was shared with. */
  statement: ClientStatement;
}

/** One prose string the demo publishes, for the reviewer to read. */
export interface ProseLine {
  path: string;
  text: string;
}

export interface PublishReview {
  /** Prose the demo would publish, longest first: what a client's reader actually sees. */
  prose: ProseLine[];
  /** Literal reuse found, longest run first. Empty does NOT mean safe. */
  overlaps: Overlap[];
  /** Every string in the spec, counted, so the reviewer knows the prose list is a subset. */
  strings_scanned: number;
  /** Client statements compared against. Zero means the review could not look for anything. */
  statements_compared: number;
  /**
   * True only when there were statements to compare AND no literal reuse was found. False when
   * there was nothing to compare, so "no overlaps" is never dressed up as a clean result.
   */
  compared: boolean;
}

/** Walk every string in a nested structure, reporting its JSON path. */
function walkStrings(node: unknown, path: string, visit: (value: string, at: string) => void): void {
  if (typeof node === 'string') {
    visit(node, path);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((child, i) => walkStrings(child, `${path}[${i}]`, visit));
    return;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      walkStrings(v, path ? `${path}.${k}` : k, visit);
    }
  }
}

/**
 * Split text into comparable words.
 *
 * Lowercased, punctuation dropped, digits kept. Digits are kept deliberately: "three days" and
 * "3 days" are different runs, and a lifted number is often the most sensitive part of a brief.
 */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

const contentCount = (run: string[]): number => run.filter((w) => !STOPWORDS.has(w)).length;

/**
 * The longest word runs shared by two word lists, each at least MIN_RUN_WORDS long.
 *
 * A straightforward longest-common-substring table over words. Specs and briefs are both small
 * (hundreds of words), so the quadratic table is the right trade for code anybody can check.
 *
 * Only MAXIMAL runs are returned: when "quotes sit for three days" matches, its own prefix
 * "quotes sit for three" is not reported as a second finding, because one lifted clause is one
 * problem and a reviewer should see it once.
 *
 * The containment filter at the bottom is the ONLY thing that enforces that. An earlier version
 * also skipped a cell whose match could still be extended, which read like a second safeguard and
 * was in fact dead: a mutation test deleted it and every assertion still passed, because a prefix
 * is a substring and the filter had already dropped it. It is gone rather than retained with a
 * comment, so there is one mechanism here instead of two and the test covers the one that acts.
 */
export function sharedRuns(a: string[], b: string[]): string[][] {
  const runs: string[][] = [];
  const prev = new Array<number>(b.length + 1).fill(0);
  const cur = new Array<number>(b.length + 1).fill(0);

  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : 0;
      if (cur[j] >= MIN_RUN_WORDS) {
        const run = a.slice(i - cur[j], i);
        if (contentCount(run) >= MIN_RUN_CONTENT_WORDS) runs.push(run);
      }
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = cur[j];
  }

  // Longest first, and drop a run already contained in a longer one reported here.
  runs.sort((x, y) => y.length - x.length);
  const kept: string[][] = [];
  for (const run of runs) {
    const joined = run.join(' ');
    if (!kept.some((k) => k.join(' ').includes(joined))) kept.push(run);
  }
  return kept;
}

/**
 * Build the review. `spec` is the spec as it would be stored; `statements` is what the client said.
 *
 * Passing no statements is not an error: it yields a review with `compared: false`, which the
 * caller must surface as "could not compare" rather than as a pass.
 */
export function reviewDemoPublish(spec: unknown, statements: ClientStatement[]): PublishReview {
  const prose: ProseLine[] = [];
  const overlaps: Overlap[] = [];
  let scanned = 0;

  const usable = statements
    .map((s) => ({ statement: s, words: words(s.text) }))
    .filter((s) => s.words.length >= MIN_RUN_WORDS);

  walkStrings(spec, '', (value, at) => {
    scanned += 1;
    const specWords = words(value);
    if (specWords.length >= MIN_PROSE_WORDS) prose.push({ path: at || '(root)', text: value });

    // A string too short to hold a qualifying run cannot produce one. Skipping it is
    // correctness-preserving and keeps a spec of a thousand labels from paying for a table each.
    if (specWords.length < MIN_RUN_WORDS) return;

    for (const { statement, words: stWords } of usable) {
      for (const run of sharedRuns(specWords, stWords)) {
        overlaps.push({ path: at || '(root)', shared: run.join(' '), words: run.length, statement });
      }
    }
  });

  prose.sort((a, b) => b.text.length - a.text.length);
  overlaps.sort((a, b) => b.words - a.words);

  return {
    prose,
    overlaps,
    strings_scanned: scanned,
    statements_compared: usable.length,
    compared: usable.length > 0 && overlaps.length === 0,
  };
}
