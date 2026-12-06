import {
  findUngroundedFacts,
  explorerFactIssues,
  EMPTY_FACT_SET,
  type ExplorerFactSet,
} from '../explorerFactGuard';

/**
 * Plan §11.4 point 3: reject GENERATED copy stating a date or price that is not
 * in the resolved context.
 *
 * The property is not "no dates" — it is "no dates we did not resolve". A
 * grounded date is the whole point of resolving one, so the tests come in
 * pairs: the same sentence passes when the fact was resolved and fails when it
 * was invented.
 */

const FACTS: ExplorerFactSet = {
  dates: ['November 3', 'Nov 3', '2026-11-03'],
  prices: ['$149'],
  seats: ['4 seats'],
  // Empty here because it is empty in production for every learner. The one test below that
  // needs a resolved position supplies its own, so this file cannot accidentally assert that
  // progress claims are sayable by default.
  progress: [],
};

describe('grounded facts pass', () => {
  it('allows a date that was resolved', () => {
    expect(findUngroundedFacts('Your cohort starts November 3.', FACTS)).toEqual([]);
  });

  it('allows any surface form the resolver supplied', () => {
    expect(findUngroundedFacts('Starts Nov 3, i.e. 2026-11-03.', FACTS)).toEqual([]);
  });

  it('tolerates an ordinal suffix the resolver did not spell out', () => {
    // "November 3rd" is the same fact as "November 3"; a guard that rejects it
    // would train people to disable the guard.
    expect(findUngroundedFacts('Starts November 3rd.', FACTS)).toEqual([]);
  });

  it('allows a resolved price', () => {
    expect(findUngroundedFacts('It is $149 per month.', FACTS)).toEqual([]);
  });

  it('allows a resolved seat count', () => {
    expect(findUngroundedFacts('There are 4 seats left.', FACTS)).toEqual([]);
  });

  it('passes copy that states no facts at all', () => {
    expect(findUngroundedFacts('A quick question about your goals.', FACTS)).toEqual([]);
  });
});

describe('invented facts are rejected', () => {
  it('rejects a date that was never resolved', () => {
    const found = findUngroundedFacts('Your cohort starts November 10.', FACTS);
    expect(found).toEqual([{ kind: 'date', text: 'November 10' }]);
  });

  it('rejects a price that was never resolved', () => {
    // The most confident hallucination a fluent generator produces.
    expect(findUngroundedFacts('Only $99 per month!', FACTS)[0]).toMatchObject({ kind: 'price' });
  });

  it('rejects a seat count that was never resolved', () => {
    expect(findUngroundedFacts('Just 2 spots remaining.', FACTS)[0]).toMatchObject({
      kind: 'seat count',
    });
  });

  it('reports each distinct invention once, not once per occurrence', () => {
    const found = findUngroundedFacts('April 14. Again April 14. And April 14.', FACTS);
    expect(found).toHaveLength(1);
  });

  it('reports several inventions together', () => {
    const found = findUngroundedFacts('Starts April 14 and costs $99.', FACTS);
    expect(found.map((f) => f.kind).sort()).toEqual(['date', 'price']);
  });

  it('names the offending text in the issue string', () => {
    // "contains an ungrounded date" would send a debugger back to diff copy by hand.
    expect(explorerFactIssues('Starts April 14.', FACTS)[0]).toContain('April 14');
  });
});

describe('it fails CLOSED when nothing was resolved', () => {
  it('rejects every date when the fact set is empty', () => {
    expect(findUngroundedFacts('Starts November 3.', EMPTY_FACT_SET)).toHaveLength(1);
  });

  it('rejects every date when no fact set is supplied at all', () => {
    // "We resolved nothing" must never read as "anything goes". The opposite
    // posture is what made resolveContentPageAccess mark 153 Explorers
    // CONVERTED by failing open.
    expect(findUngroundedFacts('Starts November 3.')).toHaveLength(1);
  });

  it('still passes copy that states no facts', () => {
    expect(findUngroundedFacts('Hope the build went well.', EMPTY_FACT_SET)).toEqual([]);
  });
});

describe('scanning is order-independent', () => {
  it('gives the same answer when called repeatedly', () => {
    // The /g regexes carry lastIndex; sharing them across calls makes the guard
    // pass or fail depending on call order.
    const once = findUngroundedFacts('Starts April 14.', FACTS);
    const twice = findUngroundedFacts('Starts April 14.', FACTS);
    const thrice = findUngroundedFacts('Starts April 14.', FACTS);
    expect(once).toEqual(twice);
    expect(twice).toEqual(thrice);
  });
});

describe('date formats it must not miss', () => {
  it.each(['4/14', '4/14/2026', '2026-04-14', 'April 14', '14 April', 'Apr 14'])(
    'catches %s',
    (written) => {
      expect(findUngroundedFacts(`Starts ${written}.`, FACTS)).toHaveLength(1);
    },
  );
});

/**
 * PROGRESS CLAIMS, added 2026-12-04 from the message Ali found in the approval queue: it told a
 * real prospect she had "completed 2 lessons" and that "your next lesson is building an MCP
 * server". Her dashboard showed 0 of 77 graded cards and nothing in the system knows her next
 * lesson.
 *
 * The line these tests defend is PERSON, not TOPIC. The program really does cover building an
 * MCP server, so saying that about the program is true copy and must keep passing. Turning it
 * into a claim about this learner is the defect. A guard drawn around the word "MCP" instead
 * would refuse true sentences and would be argued away the first time it did.
 */
describe('progress claims are refused unless a real position was resolved', () => {
  const sentences: ReadonlyArray<readonly [string, string]> = [
    ['the exact sentence Ali read', 'Your next lesson is building an MCP server.'],
    ['the profile phrasing that leaked', 'Completed 2 lessons. Most recent: Welcome to Your AI Preview.'],
    ['second person, spelled count', "You've completed three lessons so far."],
    ['second person, digit count', 'You have finished 2 modules already.'],
    ['next step, other wording', 'The next step for you is the agent build.'],
    ['next up', 'Next up for you: the MCP build.'],
    ['claimed current position', 'You are now building an MCP server.'],
    // Also real production copy, and the reason "step" could not simply be dropped: the same
    // defect wears that noun too.
    ['next step naming a lesson', 'Your next step is to finish the Deep Dive lesson.'],
    ['next step naming the MCP build', 'Your next step is building an MCP server.'],
    //
    // THE THIRD PERSON, added 2026-12-06. The first two are the exact strings from the message
    // Ali pulled out of the approval queue two days after this guard shipped. The guard was
    // anchored on "your" and the generator simply dropped the pronoun, which is what a pattern
    // anchored on a pronoun will always produce. Measured that day: 29 of 1,009 drafts used
    // the third-person form against 15 still using the second.
    ['the body Ali read', 'The next lesson to tackle is about building an MCP server.'],
    ['the same claim, bare', 'The next lesson is about building an MCP server.'],
    ['future tense', 'The next module will be the agent build.'],
    ['the claim read backwards', "The lesson you're on wraps up this week."],
    ['waiting for you', 'The next lesson waiting for you is the MCP build.'],
  ];

  it.each(sentences)('refuses %s', (_label, body) => {
    const found = findUngroundedFacts(body, FACTS);
    expect(found).toHaveLength(1);
    expect(found[0].kind).toBe('progress claim');
  });

  /**
   * THE OTHER HALF, and the reason this is a guard rather than a word ban. Every sentence here
   * is true and must keep passing. If one of these starts failing, the patterns have drifted
   * from "what we claim about this person" to "what we mention", and the guard will start
   * refusing honest copy.
   */
  const allowed: ReadonlyArray<readonly [string, string]> = [
    ['a program fact', 'The program covers building an MCP server.'],
    ['the knowledge base title', 'What is an MCP server and why am I building one?'],
    ['an invitation', 'In the next lesson of the program, builders wire up an MCP server.'],
    ['a question', 'Have you had a chance to start the first lesson?'],
    ['a plain greeting', 'Hope the build went well.'],
    // THE FOUR BELOW ARE REAL PRODUCTION COPY, and the first version of this guard refused all
    // of them. Running it over 92 live bodies caught 18, of which these were overreach: a call
    // to action pointing at a page is not a claim about where someone is in the curriculum.
    // Tightening "step" to require a named curriculum item took it to 10, all genuine.
    ['a CTA to the Today page', 'Your next step is waiting for you on your Today page.'],
    ['a bare CTA', 'Have a look at your next step here.'],
    ['a CTA naming the platform', 'You can find your next step on the platform.'],
    ['a CTA to the campus tour', 'For your next step, you can continue your campus tour here.'],
    //
    // THE ESCAPE HATCH THE 2026-12-06 WIDENING HAD TO LEAVE OPEN. "In the next lesson of the
    // program" was already an allowed case above, and the widening is drawn so it stays one:
    // what decides is the word AFTER the noun, so a sentence that says WHICH program it means
    // passes and a sentence that runs straight on into what the reader does next does not.
    // If these two ever start failing, the widening has turned into the topic ban this guard
    // has refused to be from the day it shipped.
    ['program-scoped with "in"', 'The next lesson in the program covers building an MCP server.'],
    ['program-scoped, mid-sentence', 'Builders say the next module of the course is the hardest.'],
  ];

  it.each(allowed)('allows %s', (_label, body) => {
    expect(findUngroundedFacts(body, FACTS)).toEqual([]);
  });

  it('allows the claim once a real position IS resolved, without touching the guard', () => {
    // The resolved form is the WHOLE claim, not its opening words, because the pattern matches
    // to the end of the sentence. Grounding "Your next lesson" alone would wave through whatever
    // came after it, which is the weakness this test found in the first version of the guard.
    const resolved: ExplorerFactSet = { ...FACTS, progress: ['Your next lesson is building an MCP server'] };
    expect(findUngroundedFacts('Your next lesson is building an MCP server.', resolved)).toEqual([]);
  });

  it('fails CLOSED on the empty fact set, which is production today', () => {
    const found = findUngroundedFacts('Your next lesson is the agent build.', EMPTY_FACT_SET);
    expect(found).toHaveLength(1);
    expect(found[0].kind).toBe('progress claim');
  });

  it('treats a fact set with NO progress list as "nothing resolved", not as a crash', () => {
    // Callers build this set by hand, and some predate the `progress` field: a harness in this
    // repo constructs `{ dates, prices, seats }` and widens on the way in. Before 2026-12-06
    // that threw `Cannot read properties of undefined (reading 'some')` the first time a
    // progress claim appeared - inside a caller whose catch would have read the throw as
    // something else. Widening the pattern made that path much more likely to be taken.
    const partial = { dates: [], prices: [], seats: [] } as unknown as ExplorerFactSet;
    expect(() => findUngroundedFacts('Your next lesson is the agent build.', partial)).not.toThrow();
    const found = findUngroundedFacts('Your next lesson is the agent build.', partial);
    // And it refuses, because an absent list grounds nothing. The other default would make an
    // incomplete fact set the most permissive object in the system.
    expect(found).toHaveLength(1);
    expect(found[0].kind).toBe('progress claim');
  });

  it('CONTROL: that same partial set still grounds the lists it DOES carry', () => {
    // Without this, the test above would pass just as well against a guard that had stopped
    // reading the fact set at all.
    const partial = { dates: ['November 3'], prices: [], seats: [] } as unknown as ExplorerFactSet;
    expect(findUngroundedFacts('Starts November 3.', partial)).toEqual([]);
    expect(findUngroundedFacts('Starts November 4.', partial)).toHaveLength(1);
  });

  it('tells the reviewer to rewrite it, not to go find the missing fact', () => {
    const [issue] = explorerFactIssues('Your next lesson is building an MCP server.', EMPTY_FACT_SET);
    expect(issue).toContain('nothing resolved');
    expect(issue).toContain('about the PROGRAM');
    // The generic wording would send them hunting for a fact that does not exist anywhere.
    expect(issue).not.toContain('plan');
  });
});
