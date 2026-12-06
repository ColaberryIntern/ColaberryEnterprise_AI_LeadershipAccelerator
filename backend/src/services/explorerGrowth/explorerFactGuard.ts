/**
 * Explorer send-time fact guard — the third enforcement point of the April-14
 * rule (plan §11.4). EPIC 5.
 *
 * THE OTHER TWO CANNOT CATCH THIS ONE. The copy lint reads seeded definition
 * files, and the system prompt is an instruction to a generator. Neither
 * constrains what the model actually writes at runtime. This does: it reads the
 * GENERATED text and rejects any date, price or seat count that is not among
 * the facts resolved for this learner.
 *
 * The distinction that makes it work: a date is not banned, an UNGROUNDED date
 * is. If the Explorer context resolved the cohort start as "November 3" then
 * the model may say "November 3". If it says "November 10", nothing resolved
 * that, and it was invented — which is exactly the failure mode a fluent
 * generator produces most confidently.
 *
 * PURE, AND FAILS CLOSED ON AN EMPTY FACT SET. If no facts were resolved, every
 * date and price in the copy is ungrounded by definition, so all of them are
 * rejected. That is the correct reading: "we resolved nothing" must never be
 * treated as "anything goes". It is the same fail-closed posture the
 * contactability service takes, and the opposite of the mistake made in
 * `resolveContentPageAccess`, which fails OPEN and once marked all 153
 * Explorers CONVERTED.
 */

/**
 * The facts that were actually resolved for this learner, normalised to the
 * strings a message might plausibly contain.
 *
 * Strings rather than typed values on purpose: the guard compares against what
 * the model WROTE, and a cohort starting on 2026-11-03 can legitimately be
 * written "November 3", "Nov 3" or "3 November". The resolver is responsible
 * for supplying every surface form it considers acceptable; the guard does not
 * invent formats, because guessing which renderings are equivalent is how a
 * guard starts approving things nobody sanctioned.
 */
export interface ExplorerFactSet {
  /** Every acceptable rendering of every resolved date. */
  dates: readonly string[];
  /** Every acceptable rendering of every resolved price. */
  prices: readonly string[];
  /** Every acceptable rendering of any resolved seat count. */
  seats: readonly string[];
  /**
   * Every acceptable rendering of this learner's RESOLVED progress through the
   * curriculum: what they have completed, and what comes next for them.
   *
   * Empty today, for every learner, and that is the point. See the PROGRESS
   * CLAIMS block below.
   */
  progress: readonly string[];
}

export const EMPTY_FACT_SET: ExplorerFactSet = { dates: [], prices: [], seats: [], progress: [] };

/** What the guard found and could not ground. */
export interface UngroundedFact {
  kind: 'date' | 'price' | 'seat count' | 'progress claim';
  /** The exact text as it appeared in the generated message. */
  text: string;
}

const DATE = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/gi;

const PRICE = /\$\s?\d[\d,]*(?:\.\d{2})?|\b\d[\d,]*\s?(?:dollars|usd)\b/gi;

const SEATS = /\b\d+\s+(?:seats?|spots?|places?)\b/gi;

/**
 * PROGRESS CLAIMS — added 2026-12-04, from a message Ali read in the queue.
 *
 * It told a real prospect she had "completed 2 lessons" and that "your next
 * lesson is building an MCP server". Her own dashboard shows 0 of 77 graded
 * cards, and nothing in the system knows what her next lesson is.
 *
 * ## THE MODEL DID NOT INVENT EITHER CLAIM, WHICH IS WHY A PROMPT LINE WOULD NOT FIX IT
 *
 * The lesson count came from the profile handed to the generator, which counts
 * a different unit than the one the learner sees on their own screen. The MCP
 * sentence came from a sales knowledge-base entry, "What is an MCP server and
 * why am I building one?" — a true statement ABOUT THE PROGRAM that the
 * generator rewrote into a statement ABOUT THIS PERSON.
 *
 * Measured across production drafts on 2026-12-04: 29 of 92 bodies mention an
 * MCP server, while 0 of 44 profiles mention one or name any next lesson. The
 * claim is ungrounded in every case it appears.
 *
 * ## WHAT IS AND IS NOT CAUGHT, DELIBERATELY
 *
 * Mentioning the topic is FINE. The program really does cover building an MCP
 * server, and saying so is a true statement about the curriculum. What these
 * patterns catch is the conversion of that into a SECOND-PERSON claim about
 * this learner's position or progress, because that is the part nothing
 * resolves. "The program covers building an MCP server" passes. "Your next
 * lesson is building an MCP server" does not.
 *
 * Drawing the line at the person rather than at the topic is what keeps this a
 * guard instead of a banned-word list. A topic ban would refuse true copy, and
 * would be argued away the first time it refused something harmless.
 *
 * ## THE PATTERNS RUN TO THE END OF THE SENTENCE, AND THAT IS LOAD-BEARING
 *
 * The matched text is what gets compared against the resolved set, so a pattern
 * stopping at "Your next lesson" would let the resolver ground that PHRASE and
 * thereby wave through whatever followed it. Grounding has to cover the claim,
 * not its opening words. A test asserting that a resolved position becomes
 * sayable is what exposed this.
 *
 * ## IT FAILS CLOSED, AND TODAY THAT MEANS IT REFUSES ALL OF THEM
 *
 * `progress` is empty for every learner, because `buildExplorerFactSet`
 * resolves no curriculum position — there is no such field in the profile. So
 * every progress claim is ungrounded and every one is refused. That is the
 * correct reading of "we resolved nothing", and it is the same posture the rest
 * of this module takes. When a real position becomes resolvable, the resolver
 * fills `progress` and these sentences become sayable WHEN TRUE, without
 * touching this guard.
 *
 * ## IT DID NOT REFUSE ALL OF THEM, AND THE PARAGRAPH ABOVE IS WHY NOBODY LOOKED
 *
 * Two days after this module shipped, a message reached the approval queue saying
 * "Your next lesson is MCP server" in its subject and "The next lesson to tackle is
 * about building an MCP server" in its body. Both of the reasons are worth keeping
 * written down, because neither was a failure of the guard itself:
 *
 *   1. `renderDecisionDraft` called the subject check and never read its verdict, so
 *      a subject this module DOES catch was computed, discarded and queued. Fixed at
 *      the caller; a test there now pins the wiring.
 *   2. The patterns were anchored on the second person, and the generator wrote the
 *      claim in the third. Widened below.
 *
 * The lesson for whoever reads this next: this module being correct is not evidence
 * that the claim cannot reach a person. Check what the caller does with the verdict.
 */
const PROGRESS = new RegExp(
  [
    // "you have completed 2 lessons", "you've finished three modules"
    String.raw`\byou(?:'ve|\s+have)?\s+(?:completed|finished|done|watched|worked\s+through|gone\s+through)\s+` +
      String.raw`(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+` +
      String.raw`(?:lessons?|modules?|chapters?|classes|courses?|cards?)\b`,
    // The profile's own phrasing, which is what leaked: "Completed 2 lessons"
    String.raw`\bcompleted\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+` +
      String.raw`(?:lessons?|modules?|chapters?|classes|courses?|cards?)\b`,
    // A curriculum noun IS the position claim, so these refuse on sight.
    String.raw`\byour\s+next\s+(?:lesson|module|chapter|class)\b[^.!?]*`,
    String.raw`\bnext\s+(?:lesson|module|chapter|class)\s+for\s+you\b[^.!?]*`,
    //
    // ## "THE" NEXT LESSON IS THE SAME CLAIM AS "YOUR" NEXT LESSON (widened 2026-12-06)
    //
    // Anchoring on the second person left the obvious paraphrase open, and the generator
    // found it. The message Ali read on 2026-12-06 said "The next lesson to tackle is about
    // building an MCP server" - the identical claim with the pronoun removed - and walked
    // through a guard that catches "your next step is to build an MCP server" in the same
    // breath. Measured the same day: 29 of 1,009 drafts since this guard shipped use the
    // third-person form, against 15 still using the second person. The paraphrase is now the
    // more common one, which is what a pattern anchored on a pronoun will always produce.
    //
    // WHAT DECIDES IT IS THE WORD AFTER THE NOUN, and that is deliberate. This file already
    // allows "In the next lesson OF THE PROGRAM, builders wire up an MCP server" - a true
    // statement about the curriculum, with a test behind it - so a blanket ban on "the next
    // lesson" would refuse honest copy and undo a decision taken on real drafts. The claim
    // about the reader is the one that continues straight into what they will do next:
    //
    //   "The next lesson TO TACKLE is about building an MCP server."  -> refused (what Ali read)
    //   "The next lesson IS about building an MCP server."            -> refused
    //   "In the next lesson OF the program, builders wire up ..."     -> allowed, unchanged
    //   "The next lesson IN the program covers MCP servers."          -> allowed
    //
    // So the program-scoped form keeps its escape hatch and has to say which program it means,
    // which is exactly the sentence we want the generator writing.
    String.raw`\bthe\s+next\s+(?:lesson|module|chapter|class)\s+(?:to\s+\w+|is\b|will\s+be\b|for\s+you\b|awaits\b|awaiting\b)[^.!?]*`,
    String.raw`\bnext\s+(?:lesson|module|chapter|class)\s+(?:awaiting|waiting\s+for)\s+you\b[^.!?]*`,
    // "the lesson you're on", "the module you are working through" - the same claim read
    // backwards, which is the next paraphrase available once the ones above are closed.
    String.raw`\bthe\s+(?:lesson|module|chapter|class)\s+you(?:'re|\s+are)\b[^.!?]*`,
    //
    // "STEP" IS DIFFERENT, AND THE REAL DRAFTS ARE WHY.
    //
    // Running this guard over 92 production bodies caught 18, and four of them were
    // "your next step is waiting for you on your Today page" and similar. That is a call to
    // action pointing at a page, not a claim about where they are in the curriculum, and
    // refusing it would be the guard overreaching into ordinary copy.
    //
    // Meanwhile "your next step is to finish the Deep Dive lesson" and "your next step is
    // building an MCP server" are the same defect wearing a different noun, so they cannot be
    // dropped either. The line is whether the sentence goes on to NAME a curriculum item.
    // Tightening it this way took the count from 18 to 10, all ten genuine.
    String.raw`\byour\s+next\s+step\b[^.!?]*?(?:lessons?|modules?|chapters?|class\b|courses?|builds?\b|mcp\s+server)[^.!?]*`,
    String.raw`\bnext\s+step\s+for\s+you\b[^.!?]*?(?:lessons?|modules?|chapters?|class\b|courses?|builds?\b|mcp\s+server)[^.!?]*`,
    String.raw`\bnext\s+up\s+for\s+you\b[^.!?]*`,
    // "you are now building ...", "you're up to ...", "you are on module three"
    String.raw`\byou(?:'re|\s+are)\s+(?:now\s+)?(?:building|working\s+on|up\s+to|on)\s+(?:the\s+)?` +
      String.raw`(?:lesson|module|chapter|step|an?\s+mcp\b)[^.!?]*`,
  ].join('|'),
  'gi',
);

/**
 * Compare loosely enough to survive formatting, strictly enough to stay a guard.
 *
 * Case and internal whitespace are normalised, and an ordinal suffix is dropped
 * so "November 3rd" matches a resolved "November 3". Nothing else is
 * normalised — in particular no attempt is made to parse and re-compare dates,
 * because a guard that reasons about equivalence is a guard that can be argued
 * into approving something.
 */
function normalise(s: string): string {
  return s
    .toLowerCase()
    .replace(/(\d+)(?:st|nd|rd|th)\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A MISSING LIST IS "NOTHING RESOLVED", NOT A CRASH (added 2026-12-06).
 *
 * `ExplorerFactSet.progress` is required by the type, but this module is reached from
 * callers that build the set by hand - including test harnesses that predate the field,
 * which construct `{ dates, prices, seats }` and type-widen on the way in. Before this
 * line, such a set threw `Cannot read properties of undefined (reading 'some')` the first
 * time a progress claim appeared, inside a caller whose catch would have read the throw as
 * something else entirely. Widening the PROGRESS pattern made that path far more likely to
 * be taken, so it is closed here rather than left as a trap for the next widening.
 *
 * Defaulting to the EMPTY list is the only safe default: it grounds nothing, so a missing
 * list refuses the claim. Defaulting the other way would make an incomplete fact set the
 * most permissive one in the system.
 */
function isGrounded(found: string, allowed: readonly string[] | undefined): boolean {
  const needle = normalise(found);
  return (allowed ?? []).some((a) => normalise(a) === needle);
}

function scan(
  content: string,
  pattern: RegExp,
  kind: UngroundedFact['kind'],
  allowed: readonly string[] | undefined,
): UngroundedFact[] {
  const out: UngroundedFact[] = [];
  const seen = new Set<string>();
  // A fresh regex per scan: these are /g, and a shared lastIndex across calls
  // makes results depend on call order — the kind of bug that shows up as an
  // intermittently passing guard.
  const re = new RegExp(pattern.source, pattern.flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const text = m[0].trim();
    const key = normalise(text);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!isGrounded(text, allowed)) out.push({ kind, text });
  }
  return out;
}

/**
 * Every date, price, seat count or progress claim in `content` that the
 * resolved facts do not support. Empty means the copy is grounded.
 */
export function findUngroundedFacts(
  content: string,
  facts: ExplorerFactSet = EMPTY_FACT_SET,
): UngroundedFact[] {
  return [
    ...scan(content, DATE, 'date', facts.dates),
    ...scan(content, PRICE, 'price', facts.prices),
    ...scan(content, SEATS, 'seat count', facts.seats),
    ...scan(content, PROGRESS, 'progress claim', facts.progress),
  ];
}

/**
 * Validator-shaped wrapper: human-readable issue strings.
 *
 * Each names the offending text, because "message contains an ungrounded date"
 * sends whoever is debugging back to diff the copy against the context by hand.
 */
export function explorerFactIssues(content: string, facts?: ExplorerFactSet): string[] {
  return findUngroundedFacts(content, facts).map((f) =>
    // A progress claim gets its own sentence. The generic one would send a reviewer looking for
    // a missing date in the context, when the real answer is that the system does not track this
    // learner's curriculum position at all and the sentence has to go, not be sourced.
    f.kind === 'progress claim'
      ? `Explorer copy tells this person where they are in the curriculum, which nothing ` +
        `resolved: "${f.text}". Say it about the PROGRAM ("the program covers building an MCP ` +
        `server"), never about THEM, until a real position is resolved for them.`
      : `Explorer copy states a ${f.kind} not present in the resolved context: "${f.text}" ` +
        `(plan §11.4 — it must come from a resolved fact, or not be stated)`,
  );
}
