/**
 * The two-signal talent check (BE7.6, Release 4; a precondition Ali set for switching the engine on, 2026-12-13/15).
 *
 * Colaberry Training is where individuals learn to build with AI. A brand post must never present its people as
 * staff, hires or a talent supply for businesses (05_CONTENT_SYSTEM.md). The R2 rule matched a handful of exact
 * phrasings: on a fresh 54-sentence probe it blocked 4 of 26 pitches and wrongly blocked 7 of 28 learner posts.
 *
 * This check needs two signals:
 *   1. The post is about Colaberry's own people: it names Colaberry Training, or says our/my graduates, alumni,
 *      grads, students or learners. (A post about the hiring market in general is not a pitch.)
 *   2. One sentence offers people to an employer: ready or available to start, join, work or be hired; placed on
 *      a team; sent, supplied or matched; a pipeline, pool, bench or roster of them; roles filled by them.
 * A sentence with a negation (not, never, no longer, instead of, any n't) is not an offer:
 * "Colaberry Training is not a staffing firm" stays allowed.
 *
 * It is DATA for the existing engine: brandGovernance.ts compiles every prohibited claim with
 * new RegExp(pattern, 'i') and tests it once against the whole post, so the check is built here from named parts
 * and exported as ONE pattern string. It ships the same way every brand rule does, as a new rule version through
 * the seed re-run after deploy. Worst case measured: 7 ms on a 26,000-character post (LinkedIn's limit is 4,086).
 */

/** Stays inside one sentence. */
const S = '[^.!?\\n]';
/** One word and its space; a trailing comma is allowed ("engineers, available"). */
const W = "(?:[\\w'’-]+,?\\s+)";
const PEOPLE = '(?:graduates?|grads?|alumni|alums?|engineers?|developers?|devs|analysts?|candidates?|talent|hires|professionals|data\\s+scientists?)';
/** The employer's side. "your team's questions" is NOT the employer receiving people, so a possessive is excluded. */
const FOR_EMPLOYER = `(?:your|their)\\s+${W}{0,2}(?:team|company|business|firm|organi[sz]ation|roles?|openings?|positions?|projects?|payroll)s?(?!['’]s)`;

/** Each entry is one way a sentence can offer people to an employer. */
export const TALENT_OFFERS: readonly string[] = [
  // people ... ready or available ... to start, join, work, be hired or placed; for hire; on demand; for the employer
  `${PEOPLE}${S}{0,40}?\\b(?:ready|available)\\s+(?:to\\s+(?:start|join|work|be\\s+(?:hired|placed|deployed))|for\\s+hire|on\\s+demand|for\\s+${FOR_EMPLOYER})`,
  // placing people
  `\\bplac(?:e|es|ed|ing)\\s+${W}{0,3}${PEOPLE}`,
  `${PEOPLE}${S}{0,30}?\\bplaced\\s+(?:on|at|with|in)\\b`,
  // supplying, sending, providing or matching people
  `\\b(?:supply|supplies|supplied|provides?|providing)\\s+${W}{0,5}${PEOPLE}`,
  `\\bsends?\\s+you\\s+${W}{0,3}${PEOPLE}`,
  `\\bmatch(?:es)?\\s+you\\s+with\\s+${W}{0,3}${PEOPLE}`,
  // staffing the employer's work
  `\\bstaff(?:s|ing)?\\s+(?:your\\s+)?${W}{0,2}(?:projects?|teams?|roles?)\\b`,
  // calling ourselves a staffing source (a customer that IS a staffing agency does not count)
  `\\b(?:is|as|be)\\s+(?:your|our|a|an|the)\\s+${W}{0,2}(?:staffing|recruiting|talent)\\s+(?:partner|agency|firm|solution|source)\\b`,
  // hiring Colaberry's people
  `\\bhire\\s+(?:one\\s+of\\s+)?(?:our|my)\\s+${W}{0,2}${PEOPLE}`,
  `${PEOPLE}\\s+(?:that\\s+|who\\s+)?you\\s+can\\s+hire\\b`,
  '\\b(?:hired|sourced|recruited)\\s+(?:through|from|via|out\\s+of)\\s+Colaberry\\b',
  `\\b(?:job|work|placement|hire)[-\\s]ready\\s+${W}{0,2}${PEOPLE}`,
  `${PEOPLE}${S}{0,30}?\\bcome\\s+from\\s+Colaberry\\b`,
  `${PEOPLE}\\s+working\\s+(?:on|for)\\s+your\\b`,
  // a supply of people
  `\\b(?:pipeline|pool|bench|roster)\\s+(?:for|of)\\s+${W}{0,3}${PEOPLE}`,
  '\\b(?:first\\s+)?pick\\s+of\\s+our\\s+(?:graduat\\w+|alumni|class)',
  // the employer's open roles, filled by people
  `\\b(?:roles?|seats?|positions?|openings?)${S}{0,30}?\\bfilled\\s+by\\b`,
  `\\bfill(?:s|ed)?\\s+(?:the\\s+|your\\s+)?${W}{0,2}(?:seats?|roles?|positions?|openings?)\\s+with\\b`,
  '\\bon\\s+your\\s+payroll\\b',
  // Carried from the live R2 rule, so nothing it blocks today gets through (brandContentSeed.test.ts pins these).
  `\\b(?:hire|hiring|recruit|recruiting)\\s+${S}*\\b(?:from|through|via|out\\s+of)\\s+Colaberry\\s+Training\\b`,
  '\\b(?:talent|staff|staffing|candidates?|hires)\\s+(?:from|through|via|out\\s+of)\\s+Colaberry\\s+Training\\b',
  '\\bColaberry\\s+Training\\s+(?:hires|talent)\\s+(?:are|is|can|will|ready|available)\\b',
  // Narrowed from the R2 rule, whose broad forms blocked learner posts ("helps your workforce learn",
  // "has engineers available to answer your questions"):
  '\\b(?:builds?|supplies|provides?|staffs?)\\s+your\\s+workforce\\b',
  '\\b(?:has|have)\\s+(?:talent|candidates|hires)\\s+(?:ready|available|waiting|on\\s+hand)\\b',
];

/** Signal 1, anywhere in the post. */
const OURS = '(?=[\\s\\S]*(?:\\bColaberry\\s+Training\\b|\\b(?:our|my)\\s+(?:graduates|grads|alumni|students|learners)\\b))';
const NO_NEGATION = `(?!${S}*(?:\\b(?:not|never|no\\s+longer|instead\\s+of)\\b|n['’]t\\b))`;
const SENTENCE_START = '(?:^|[.!?\\n]\\s*)';

/** The whole check as one pattern, for new RegExp(pattern, 'i'). */
export const TALENT_PATTERN = `^${OURS}[\\s\\S]*?${SENTENCE_START}${NO_NEGATION}${S}*?(?:${TALENT_OFFERS.join('|')})`;
