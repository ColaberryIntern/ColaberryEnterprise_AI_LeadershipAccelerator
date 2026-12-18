/**
 * The two-signal talent check (BE7.6, Release 4; a precondition Ali set for switching the engine on, 2026-12-13/15).
 *
 * Colaberry Training is where individuals learn to build with AI. A brand post must never present its people as
 * staff, hires or a talent supply for businesses (05_CONTENT_SYSTEM.md). The R2 rule matched a handful of exact
 * phrasings: on a fresh 54-sentence probe it blocked 4 of 26 pitches and wrongly blocked 7 of 28 learner posts.
 *
 * This check needs two signals:
 *   1. The post is about Colaberry's own people: it names Colaberry Training, or says our/my graduates, alumni,
 *      grads, students, learners, engineers, analysts, developers, talent, candidates, hires or bench. (A post about the hiring market in general is not a pitch.)
 *   2. One sentence offers people to an employer: ready or available to start, join, work or be hired; placed on
 *      a team; sent, supplied or matched; a pipeline, pool, bench or roster of them; roles filled by them.
 * A negation (not, never, no longer, instead of, any n't) before the offer in its sentence cancels it:
 * "Colaberry Training is not a staffing firm" stays allowed.
 *
 * It is DATA for the existing engine: brandGovernance.ts compiles every prohibited claim with
 * new RegExp(pattern, 'i') and tests it once against the whole post, so the check is built here from named parts
 * and exported as ONE pattern string. It ships the same way every brand rule does, as a new rule version through
 * the seed re-run after deploy. It blocks everything the R2 rule blocked except the narrowings named below, and the
 * test runs the R2 pattern as an oracle to prove it.
 */

/** Stays inside one sentence. */
const S = '[^.!?\\n]';
/**
 * A negation BEFORE the offer cancels it ("Colaberry Training is not a staffing firm", "We don't send you engineers");
 * one after it does not ("Our alumni pipeline means you never post a job again"), nor does a contrast after a comma
 * ("in weeks, not months").
 */
const NEGATION = "(?:(?<![,;]\\s)\\b(?:not|never|no\\s+longer|instead\\s+of)\\b|n['’]t\\b)";
/** One sentence character that does not start a negation: the gaps inside an offer cannot cross one either. */
const SN = `(?:(?!${NEGATION})${S})`;
/** One word and its space; a trailing comma is allowed ("engineers, available"). */
const W = "(?:[\\w'’-]+,?\\s+)";
/** Job-title words: people an employer would take on. */
const PEOPLE = '(?:graduates?|grads?|alumni|alums?|engineers?|developers?|devs|analysts?|candidates?|talent|hires|professionals|data\\s+scientists?)';
/**
 * PEOPLE plus the words the R2 rule also read as a supply ("Hire our students", "sends you people"). Used where the
 * verb itself is the offer (hire, place, send, supply), never with "ready", which learners are for many things.
 */
const PEOPLE_ANY = `(?:${PEOPLE}|students?|learners?|people|staff)`;
/** "your team's questions" is help for the team, not people for it; "your company's backlog" is still the employer. */
const NOT_SUPPORT = "(?!['’]s\\s+(?:questions?|code|work|reviews?|learning|training|upskilling|builds?|homework|labs?)\\b)";
/** The employer's side. */
const FOR_EMPLOYER = `(?:your|their)\\s+${W}{0,2}(?:team|company|business|firm|organi[sz]ation|roles?|openings?|positions?|projects?|payroll|backlog)s?${NOT_SUPPORT}`;
/** What engineers do for learners: "available to answer your questions", "ready for you to learn from". */
const HELPING = '(?:help|answer|support|review|guide|chat|talk|mentor|coach|pair|learn|teach|debug|work\\s+with\\s+you)\\b';
/** The employer, or just "you" ("ready to start for you"), never "your" or "you're". */
const EMPLOYER_OR_YOU = `(?:${FOR_EMPLOYER}|you\\b(?!['’]|\\s+to\\s+${HELPING}|\\s+(?:whenever|when|if|any\\s*time|while|during)\\b))`;
/** A modifier word, never a preposition: "three of our", "vetted Power BI", but not "labs for learners". */
const MOD = "(?:(?!(?:for|to|with|in|into|on|at|and|from|about)\\b)[\\w'’-]+,?\\s+)";
/** When someone starts work: "ready to start Monday" is a pitch, "ready to start their next certification" is not. */
const START_TIME = '(?:today|tomorrow|now|immediately|right\\s+away|on\\s+day\\s+one|this\\s+week|next\\s+week|(?:on\\s+)?(?:monday|tuesday|wednesday|thursday|friday))\\b';
/** Learners are placed in cohorts and labs; that is teaching, not staffing. */
const NOT_A_CLASSROOM = `(?!\\s+(?:in|into)\\s+${W}{0,2}(?:cohorts?|groups?|class(?:es)?|pods?|labs?|tracks?|sessions?|breakouts?)\\b)`;
/** Who receives people. */
const EMPLOYERS = '(?:you|your\\s+(?:team|company|business)|employers?|companies|businesses|clients?|firms?|teams?)\\b';
/** A verb the R2 rule treated as a supply on its own. */
const SUPPLY_VERB = '(?:supply|supplies|supplied|supplying|provides?|provided|providing|plac(?:e|es|ed|ing)|sends?|sending)';

/** Each entry is one way a sentence can offer people to an employer. */
export const TALENT_OFFERS: readonly string[] = [
  // people ... ready or available: to start, join or work FOR an employer (or at a start time); to be hired; for hire
  `${PEOPLE_ANY}${SN}{0,40}?\\b(?:ready|available)\\s+(?:to\\s+(?:start|join|work)\\s+(?:(?:at|for|with|on|in)\\s+)?(?:${EMPLOYER_OR_YOU}|${START_TIME})|to\\s+be\\s+(?:hired|placed|deployed)|for\\s+hire|on\\s+demand|for\\s+${EMPLOYER_OR_YOU}|for\\s+(?:contract|freelance|full[-\\s]time|part[-\\s]time|temp(?:orary)?)\\s+(?:work|roles?|gigs?|projects?|positions?))`,
  `${PEOPLE}${SN}{0,40}?\\b(?:ready|available)\\s+to\\s+(?:start|join|work)\\s*(?:[.!?\\n]|$)`,
  '\\bfor\\s+hire\\b',
  `${PEOPLE_ANY}${SN}{0,30}?\\b(?:can|could|will)\\s+(?:join|start|work)\\s+(?:(?:on|with|at|for|in)\\s+)?(?:${EMPLOYER_OR_YOU}|${START_TIME})`,
  `${PEOPLE_ANY}${SN}{0,30}?\\bfill\\s+(?:those|these|the|your|open|any)\\s+${W}{0,1}(?:seats?|roles?|positions?|openings?|gaps?)\\b`,
  // placing, supplying or sending people (never "provides our students with labs"; never "placed in cohorts")
  `\\b${SUPPLY_VERB}\\s+(?:you\\s+)?${MOD}{0,3}${PEOPLE_ANY}\\b(?!\\s+with\\s+(?!${EMPLOYERS}))${NOT_A_CLASSROOM}`,
  `\\b${SUPPLY_VERB}\\s+${EMPLOYERS}\\s+with\\s+${W}{0,3}${PEOPLE_ANY}`,
  `\\b${SUPPLY_VERB}\\s+${MOD}{0,3}${PEOPLE_ANY}\\s+to\\s+${MOD}{0,2}(?:${EMPLOYERS}|compan\\w*|employers|teams|organi[sz]ations)`,
  `${PEOPLE_ANY}${SN}{0,30}?\\bplaced\\s+(?:on|at|with)\\b`,
  `\\bmatch(?:es)?\\s+you\\s+with\\s+${W}{0,3}${PEOPLE_ANY}`,
  // staffing the employer's work
  `\\bstaff(?:s|ing)?\\s+(?:your\\s+)?${W}{0,2}(?:projects?|teams?|roles?)\\b`,
  // calling ourselves a staffing source (a customer that IS a staffing agency does not count)
  `\\b(?:is|as|be)\\s+(?:your|our|a|an|the)\\s+${W}{0,2}(?:staffing|recruiting|talent)\\s+(?:partner|agency|firm|solution|source)\\b`,
  // hiring Colaberry's people
  `\\bhire\\s+(?:one\\s+of\\s+)?(?:our|my|Colaberry(?:\\s+Training)?(?:['’]s)?)\\s+${W}{0,2}${PEOPLE_ANY}`,
  `${PEOPLE_ANY}\\s+(?:that\\s+|who\\s+)?you\\s+can\\s+hire\\b`,
  '\\b(?:hired|sourced|recruited)\\s+(?:through|from|via|out\\s+of)\\s+Colaberry\\b',
  `\\b(?:job|work|placement|hire)[-\\s]ready\\s+${W}{0,2}${PEOPLE}`,
  `${PEOPLE}${SN}{0,30}?\\bcome\\s+from\\s+Colaberry\\b`,
  `${PEOPLE}\\s+working\\s+(?:on|for)\\s+your\\b`,
  // a supply of people
  `\\b(?:pipeline|pool|bench|roster)\\s+(?:for|of)\\s+${W}{0,3}${PEOPLE_ANY}`,
  `\\b(?:${PEOPLE_ANY}|talent|hiring)\\s+(?:pipeline|pool|bench|roster)\\b`,
  `${PEOPLE_ANY}\\s+(?:are|is|form)\\s+(?:a|an|the|your)\\s+${W}{0,2}(?:bench|pipeline|pool|roster)\\b`,
  '\\b(?:on|from|off)\\s+(?:our|my)\\s+bench\\b',
  `\\b(?:pipeline|pool|bench|roster)\\s+for\\s+${EMPLOYER_OR_YOU}`,
  `\\b(?:answers?|solutions?)\\s+(?:to\\s+|for\\s+)?your\\s+(?:talent|hiring|staffing|workforce)\\s+(?:gaps?|shortages?|needs?|problems?)\\b`,
  '\\b(?:first\\s+)?pick\\s+of\\s+our\\s+(?:graduat\\w+|alumni|class)',
  // the employer's open roles, filled by people
  `\\b(?:roles?|seats?|positions?|openings?)${SN}{0,30}?\\bfilled\\s+by\\b`,
  `\\bfill(?:s|ed)?\\s+(?:the\\s+|your\\s+)?${W}{0,2}(?:seats?|roles?|positions?|openings?)\\s+with\\b`,
  '\\bon\\s+your\\s+payroll\\b',
  `${PEOPLE_ANY}${SN}{0,30}?\\bopen\\s+to\\s+offers\\b`,
  `\\bshortlist\\s+of\\s+${W}{0,2}${PEOPLE_ANY}`,
  // The R2 rule's clauses, kept so that what it blocks is still blocked (brandTalentRule.test.ts runs R2 as an oracle).
  // The one-sentence span is bounded (200 characters), which keeps the worst case linear.
  `\\bColaberry\\s+Training\\b${SN}{0,200}?\\b(?:talent\\s+(?:for|to|pipeline)|staffing\\b(?!\\s+(?:agenc(?:y|ies)|firms?|compan(?:y|ies)|industry|market))|(?<!\\b(?:screens?|screening|scores?|scoring|ranks?|ranking|evaluat\\w*|sorts?|sorting|interviews?|interviewing|assess\\w*)\\s+(?:[\\w-]+\\s+){0,2})candidates\\s+for\\b)`,
  `\\b(?:hire|hiring|recruit|recruiting)\\s+${SN}{0,200}?\\b(?:from|through|via|out\\s+of)\\s+Colaberry\\s+Training\\b`,
  '\\b(?:talent|staff|staffing|candidates?|hires)\\s+(?:from|through|via|out\\s+of)\\s+Colaberry\\s+Training\\b',
  '\\bColaberry\\s+Training\\s+(?:hires|talent)\\s+(?:are|is|can|will|ready|available)\\b',
  // R2 "has engineers available", kept except where the engineers are there to help ("available to answer your
  // questions", "for your team's questions"): that is learner support.
  `\\b(?:has|have)\\s+${W}{0,1}(?:talent|candidates|hires|analysts|engineers|developers|devs)\\s+(?:waiting|on\\s+hand(?!\\s+(?:in|during|for|at)\\s+${W}{0,2}(?:labs?|class(?:es)?|sessions?|cohorts?|office\\s+hours)\\b)|(?:ready|available)(?!\\s+(?:for\\s+you\\s+)?to\\s+${HELPING}|\\s+for\\s+(?:your|their)\\s+${W}{0,2}\\w+['’]s\\s+(?:questions?|code|work|reviews?|learning|training|builds?|homework|labs?)\\b)|for\\s+(?:you\\b(?!['’]|\\s+to\\b)|${FOR_EMPLOYER}))`,
  // Narrowed from the R2 rule's "Colaberry Training ... workforce", which blocked "helps your workforce learn":
  '\\b(?:builds?|supplies|provides?|staffs?)\\s+your\\s+workforce\\b',
];

/** Signal 1, anywhere in the post. */
const OURS = '(?=[\\s\\S]*(?:\\bColaberry\\s+Training\\b|\\b(?:our|my)\\s+(?:graduates|grads|alumni|students|learners|graduating\\s+(?:cohorts?|class(?:es)?)|engineers|analysts|developers|data\\s+scientists|talent|candidates|hires|bench)\\b))';
/** The sentence up to the offer: any characters that do not start a negation. */
const LEAD = `${SN}*?`;
/** No \\s* here: a run of spaces made the start backtrack (quadratic). The sentence's own ${S}*? covers leading spaces. */
const SENTENCE_START = '(?:^|[.!?\\n])';

/** The whole check as one pattern, for new RegExp(pattern, 'i'). */
export const TALENT_PATTERN = `^${OURS}[\\s\\S]*?${SENTENCE_START}${LEAD}(?:${TALENT_OFFERS.join('|')})`;
