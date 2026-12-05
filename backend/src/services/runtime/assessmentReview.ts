/**
 * assessmentReview — catch a generated question that asserts something the week
 * never taught, record it, and SERVE THE CARD ANYWAY.
 *
 * WHY THIS EXISTS (RI-13)
 * A Week 5 assessment asked "Which command is used to start an MCP server?" and
 * keyed the answer to `mcp_server start` — a command that does not exist. Four
 * students were marked wrong for not knowing an invented fact. Shape validation
 * could not catch it: `normalizeQuestion` checks that the question is non-empty,
 * that there are at least two options and that `correct_index` is in range. All
 * three were true. The question was well-formed and false.
 *
 * This module adds the one check that shape validation structurally cannot do:
 * does the keyed answer assert a CONCRETE TOKEN — a command, a flag, an
 * identifier, a decorator — that appears nowhere in what the week actually
 * taught? A factual claim about a real system is the kind of thing an LLM
 * invents, and unlike prose it is cheap to look up.
 *
 * FLAG AND REPORT, NEVER BLOCK (Ali's decision, 2026-12-05)
 * This module returns findings. It does not throw, filter, or withhold a
 * question. A student must never meet an empty assessment because a heuristic
 * was unsure, and a false positive here costs a log line while a false negative
 * costs a wrong grade. The caller writes `review_required` and
 * `review_reasons` onto the card and serves what it generated.
 *
 * THE TRAP THIS MODULE IS BUILT AROUND, AND IT BIT TWICE
 *
 * A SLUG VOCABULARY IS NOT EVIDENCE OF TEACHING. That one sentence is the whole
 * design rule, and both bugs below are the same violation of it at different
 * layers.
 *
 * First bite. The check, run by hand against the real RI-11 question, returned
 * ZERO findings. The corpus had been built from each card's whole `metadata`,
 * which includes the card's own `assessment` block — and the question's own
 * `competency` key was the string `mcp_server`. The invented token appeared in
 * the corpus as a side effect of the question asserting it, so the check proved
 * only that the question agreed with itself. Hence `cardText` strips
 * `assessment`.
 *
 * Second bite, caught in review before shipping. The corpus was then fed
 * `BlueprintContext.prompt_text` — and `buildBlueprintPromptText` emits the line
 * "Topics & competencies covered this week: mcp, mcp_server, mcp_tools, ...".
 * Week 5's real blueprint lists `mcp_server` as a competency slug, so the
 * literal token was back in the corpus and the real RI-11 card was STILL not
 * flagged. Worse, the slug list is precisely the vocabulary the generator was
 * TOLD to tag its questions with, so feeding it back is circular by
 * construction, and `mcp_server start` is just that slug plus a verb.
 * Hence `blueprintProse` takes the blueprint's PROSE fields only and
 * deliberately drops `competencies` and `architect_domains` (both snake_case
 * slug lists), and hence `cardText` also strips a card's `competencies`.
 *
 * The lesson, recorded because it will be tempting to "enrich" this corpus
 * again: every field added here must be something a human WROTE TO TEACH, not
 * something the system uses to CLASSIFY. The mutation test in the sibling suite
 * pins the real RI-11 question against the REAL Week 5 blueprint and the REAL
 * formatter, and fails if this module ever goes quiet on it. A detector whose
 * normal output is an absence has to be tested against a known positive, or it
 * is indistinguishable from a detector that sees nothing.
 *
 * PURE: no I/O, no clock, no global state.
 */

export interface ReviewFinding {
  review_required: boolean;
  review_reasons: string[];
}

export interface ReviewableQuestion {
  question?: string;
  options?: string[];
  correct_index?: number;
}

/**
 * Patterns for things a question can ASSERT rather than merely discuss. Each one
 * names a verifiable artifact, so an invented one is a factual error and not a
 * matter of opinion. Prose deliberately matches none of these — "the server
 * exposes tools that a client can call" asserts nothing checkable this way,
 * which is why the sibling suite's negative control passes.
 */
/** Real subcommands. A CLI tool name followed by a BARE English word is prose,
 *  not an invocation: "commit the change with git before you open the PR" must
 *  not yield the token `git before`. So a bare-word argument counts only if it
 *  is a plausible subcommand; anything carrying `-`, `.`, `_`, `/` or `@` (a
 *  package or path, e.g. `npx create-mcp-server`) counts regardless. */
const SUBCOMMANDS = [
  'init', 'install', 'uninstall', 'add', 'remove', 'run', 'exec', 'start', 'stop', 'restart',
  'build', 'test', 'publish', 'serve', 'dev', 'up', 'down', 'compose', 'login', 'logout',
  'clone', 'commit', 'push', 'pull', 'fetch', 'merge', 'rebase', 'checkout', 'switch',
  'branch', 'tag', 'status', 'log', 'diff', 'stash', 'reset', 'revert', 'apply', 'create',
  'list', 'ls', 'get', 'set', 'describe', 'delete', 'logs', 'port-forward', 'config',
].join('|');

const TOKEN_PATTERNS: Array<{ name: string; re: RegExp }> = [
  // A CLI invocation: `npx create-foo`, `pip install bar`, `docker compose up`.
  {
    name: 'command',
    re: new RegExp(
      '\\b(?:npx|uvx|pip3?|npm|pnpm|yarn|docker|git|curl|wget|kubectl|poetry|cargo)\\s+'
      // An argument that CARRIES a package/path character (`-` `.` `_` `/` `@`)
      // after its first character, or else a known subcommand. The
      // package form comes FIRST because regex alternation takes the first
      // match, not the longest: with the subcommands first, `npx
      // create-mcp-server` matched the subcommand `create` and stopped there.
      + `(?:[a-z0-9][a-z0-9]*[-._/@][\\w.@/-]*|(?:${SUBCOMMANDS})\\b)`,
      'gi',
    ),
  },
  // A long flag: `--transport`, `--no-cache`.
  { name: 'flag', re: /--[a-z][a-z0-9-]{1,}/gi },
  // A decorator: `@mcp.tool`, `@app.route`.
  { name: 'decorator', re: /@[A-Za-z_]\w*(?:\.\w+)*/g },
  // A dotted call or attribute path. Both segments need 2+ characters so that
  // sentence punctuation ("e.g", "i.e") and "end. The" cannot match.
  { name: 'dotted', re: /\b[A-Za-z_]\w{1,}(?:\.[A-Za-z_]\w{1,})+/g },
  // A snake_case identifier: `mcp_server`, `correct_index`.
  { name: 'identifier', re: /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g },
];

/** Tokens too generic to be evidence of anything. */
const TOKEN_STOPLIST = new Set([
  'e.g', 'i.e', 'etc', 'u.s', 'vs', 'a.m', 'p.m',
]);

/** PURE — the concrete, checkable tokens a piece of text asserts. */
export function extractAssertedTokens(text: string): string[] {
  const src = String(text || '');
  if (!src.trim()) return [];
  const found = new Set<string>();
  TOKEN_PATTERNS.forEach(({ re }) => {
    // Fresh regex per call: a /g regex carries lastIndex between uses.
    const rx = new RegExp(re.source, re.flags);
    let m = rx.exec(src);
    while (m) {
      const tok = m[0].trim();
      const key = tok.toLowerCase();
      if (tok.length >= 3 && !TOKEN_STOPLIST.has(key)) found.add(tok);
      m = rx.exec(src);
    }
  });
  return [...found];
}

/** Metadata keys that hold CLASSIFICATION vocabulary rather than taught text.
 *  Serializing these would feed the generator's own tagging vocabulary back in
 *  as if it were evidence — see the docblock. */
const NON_TEACHING_METADATA_KEYS = ['assessment', 'competencies'];

/** Everything about a card except its classification vocabulary. */
function cardText(card: any): string {
  if (!card || typeof card !== 'object') return '';
  const parts: string[] = [
    String(card.title || ''),
    String(card.subtitle || ''),
    String(card.description || ''),
  ];
  const meta = card.metadata && typeof card.metadata === 'object' ? card.metadata : null;
  if (meta) {
    const rest: Record<string, any> = {};
    Object.keys(meta).forEach((k) => {
      if (!NON_TEACHING_METADATA_KEYS.includes(k)) rest[k] = (meta as any)[k];
    });
    try { parts.push(JSON.stringify(rest)); } catch { /* unserializable metadata contributes nothing */ }
  }
  return parts.filter(Boolean).join('\n');
}

/** The blueprint fields this module will read. A subset of BlueprintContext, so
 *  the omissions are visible in the type rather than buried in a function. */
export interface TaughtBlueprintFields {
  title?: string | null;
  purpose?: string | null;
  learning_objectives?: string[] | null;
  student_outcomes?: string[] | null;
  success_criteria?: string[] | null;
}

/**
 * PURE — the blueprint's PROSE, which is what a human wrote to describe what the
 * week teaches.
 *
 * Deliberately omits `competencies` and `architect_domains`. Both are
 * snake_case slug lists, and `competencies` is the exact vocabulary the question
 * generator is instructed to tag with — so including either makes the check
 * circular and is what let the real RI-11 question through a second time. Do
 * NOT pass `BlueprintContext.prompt_text` here: it contains the slug line.
 */
export function blueprintProse(bp: TaughtBlueprintFields | null | undefined): string {
  if (!bp || typeof bp !== 'object') return '';
  const list = (v: string[] | null | undefined) => (Array.isArray(v) ? v.join('\n') : '');
  return [
    String(bp.title || ''),
    String(bp.purpose || ''),
    list(bp.learning_objectives),
    list(bp.student_outcomes),
    list(bp.success_criteria),
  ].filter(Boolean).join('\n');
}

/**
 * PURE — the text a week actually taught, against which a question's assertions
 * are checked. Built from the week's sibling cards (minus their classification
 * vocabulary) plus the blueprint's prose (via `blueprintProse`, never
 * `prompt_text`).
 */
export function buildTaughtCorpus(cards: any[], blueprintText?: string | null): string {
  const fromCards = (Array.isArray(cards) ? cards : []).map(cardText).filter(Boolean);
  const bp = String(blueprintText || '').trim();
  return [bp, ...fromCards].filter(Boolean).join('\n').toLowerCase();
}

/** Does the corpus contain this token at all? Substring, case-insensitive —
 *  deliberately generous, because the cost of a false positive is a log line
 *  and the cost of a false negative is a wrongly graded student.
 *
 *  `neverCredit` closes the last leak that curating the corpus cannot.
 *  Every content generator is handed `BlueprintContext.prompt_text`, which
 *  carries the week's competency slugs — so a GENERATED sibling card's body can
 *  echo `mcp_server` into its own prose, and no amount of filtering fields can
 *  then tell "a human wrote this to teach it" from "a model repeated the tag it
 *  was given". So a slug is not merely kept out of the corpus: it can never be
 *  credited as taught no matter where it appears. The vocabulary goes from
 *  accidental evidence to explicitly not evidence, which makes the whole class
 *  unreachable instead of one vector at a time. */
function corpusTeaches(corpus: string, token: string, neverCredit: Set<string>): boolean {
  if (neverCredit.has(token.trim().toLowerCase())) return false;
  return corpus.includes(token.toLowerCase());
}

/**
 * PURE — review a generated question set. Returns findings; never throws, never
 * drops a question, never reorders one.
 *
 * Checks:
 *  (a) the KEYED answer asserts a concrete token absent from the taught corpus
 *      — the RI-11 signature;
 *  (b) duplicate options within one question — a question that cannot be
 *      answered correctly because two choices are the same;
 *  (c) `correct_index` out of range — defensive; `normalizeQuestion` coerces
 *      this upstream, so reaching it means something bypassed normalization.
 */
export function reviewQuestions(
  questions: ReviewableQuestion[],
  taughtCorpus: string,
  neverCredit: string[] = [],
): ReviewFinding {
  const reasons: string[] = [];
  const list = Array.isArray(questions) ? questions : [];
  const corpus = String(taughtCorpus || '').toLowerCase();
  const denied = new Set(
    (Array.isArray(neverCredit) ? neverCredit : [])
      .map((s) => String(s || '').trim().toLowerCase())
      .filter(Boolean),
  );

  list.forEach((q, i) => {
    const options = Array.isArray(q?.options) ? q.options.map((o) => String(o)) : [];
    const ci = q?.correct_index;

    // (c) first: the other checks read options[ci].
    if (!Number.isInteger(ci) || (ci as number) < 0 || (ci as number) >= options.length) {
      reasons.push(`q${i}: correct_index ${String(ci)} is outside its ${options.length} options`);
      return;
    }

    // (b) duplicate options.
    const seen = new Map<string, number>();
    options.forEach((o) => {
      const key = o.trim().toLowerCase();
      seen.set(key, (seen.get(key) || 0) + 1);
    });
    const dupes = [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
    if (dupes.length) {
      reasons.push(`q${i}: duplicate options (${dupes.join(', ')})`);
    }

    // (a) the RI-11 signature.
    if (corpus) {
      const keyed = options[ci as number];
      const untaught = extractAssertedTokens(keyed).filter((t) => !corpusTeaches(corpus, t, denied));
      if (untaught.length) {
        reasons.push(
          `q${i}: the keyed answer asserts ${untaught.length === 1 ? 'a token' : 'tokens'} `
          + `not taught this week (${untaught.join(', ')})`,
        );
      }
    }
  });

  return { review_required: reasons.length > 0, review_reasons: reasons };
}
