/**
 * The checker that has to catch RI-11, and must not cry wolf.
 *
 * The centerpiece is the mutation test: the REAL pre-fix RI-11 question, which
 * shipped to production and marked four students wrong for not knowing an
 * invented command. If this module ever stops flagging it, that test fails. A
 * detector whose normal output is an absence is indistinguishable from a broken
 * one unless something pins a known positive.
 *
 * The negative control is the other half. A checker that flags every question
 * is exactly as useless as one that flags none, and it is the more likely
 * failure here, since a heuristic over "concrete tokens" is easy to make greedy.
 */
import {
  reviewQuestions,
  buildTaughtCorpus,
  extractAssertedTokens,
  blueprintProse,
} from '../assessmentReview';
import { weekBlueprint } from '../../../data/weekBlueprints';
import { buildBlueprintPromptText } from '../../timeline/blueprintContext';

/** The actual question, verbatim from the production card metadata. */
const RI11_QUESTION = {
  question: 'Which command is used to start an MCP server?',
  options: ['mcp start', 'mcp_server run', 'mcp_server start', 'mcp launch'],
  correct_index: 2,
  explanation: "The correct command to start an MCP server is 'mcp_server start', which initializes the server environment for tool execution.",
  competency: 'mcp_server',
};

/** Week 5 as it was actually taught: MCP architecture, no such command. */
const WEEK5_CARDS = [
  {
    title: 'What the Model Context Protocol is',
    description: 'MCP lets a client discover and call tools, resources and prompts exposed by a server. '
      + 'The model runs on the client side; the server makes real systems reachable.',
    metadata: { content: { summary: 'Clients, servers, tools, resources, prompts.' } },
  },
  {
    title: 'Build your first server',
    description: 'We use the Python SDK and register a tool, then connect a client to it.',
    metadata: { content: { body_html: '<p>Register a tool, then connect.</p>' } },
  },
];

describe('the RI-11 mutation test — this is the one that must never go quiet', () => {
  it('FLAGS the real production question that invented `mcp_server start`', () => {
    const corpus = buildTaughtCorpus(WEEK5_CARDS, 'Week 5: Model Context Protocol fundamentals.');
    const out = reviewQuestions([RI11_QUESTION], corpus);

    expect(out.review_required).toBe(true);
    expect(out.review_reasons).toHaveLength(1);
    expect(out.review_reasons[0]).toContain('not taught this week');
    expect(out.review_reasons[0]).toContain('mcp_server');
  });

  it('still flags it when the corpus mentions MCP heavily but never that command', () => {
    // The failure mode to guard: a corpus so rich in MCP prose that a loose
    // check decides the week "covered it".
    const chatty = buildTaughtCorpus([
      ...WEEK5_CARDS,
      { title: 'MCP, MCP, MCP', description: 'mcp mcp mcp server server server start start start' },
    ], null);
    const out = reviewQuestions([RI11_QUESTION], chatty);
    // 'mcp_server' is still absent as a token, even though every word of it is
    // present separately. That distinction is the whole value of the check.
    expect(out.review_required).toBe(true);
  });

  it('CORPUS CONTAMINATION: the card\'s own assessment block must not teach its own token', () => {
    // This is the bug that made the first hand-run of this check return zero.
    // The card carrying the question has `competency: 'mcp_server'` inside its
    // own assessment block; if that block reaches the corpus, the invented
    // token looks taught and the detector proves only that the question agrees
    // with itself.
    const cardWithItsOwnAssessment = {
      title: 'Knowledge Check',
      description: 'Check what you know about MCP.',
      metadata: {
        authored: true,
        assessment: {
          questions: [RI11_QUESTION],
          generated_at: '2026-10-01T00:00:00.000Z',
        },
      },
    };

    const corpus = buildTaughtCorpus([...WEEK5_CARDS, cardWithItsOwnAssessment], null);

    // The builder must have stripped it...
    expect(corpus).not.toContain('mcp_server');
    expect(corpus).not.toContain('correct_index');
    // ...but kept the rest of the card.
    expect(corpus).toContain('check what you know about mcp');
    expect(corpus).toContain('authored');

    // ...so the question is still caught.
    expect(reviewQuestions([RI11_QUESTION], corpus).review_required).toBe(true);
  });

  it('proves the contamination guard has teeth, by showing the UNSTRIPPED corpus hides it', () => {
    // Deliberately build the corpus the wrong way — whole metadata, assessment
    // included — and show the detector goes quiet. If someone later removes the
    // strip, this is the test that explains what broke.
    const contaminated = [
      'week 5: model context protocol fundamentals.',
      JSON.stringify({ assessment: { questions: [RI11_QUESTION] } }),
    ].join('\n').toLowerCase();

    expect(reviewQuestions([RI11_QUESTION], contaminated).review_required).toBe(false);
  });
});

describe('THE REAL WEEK 5 BLUEPRINT — the seam where this check failed twice', () => {
  // The first hand-run of this check went quiet because the corpus carried each
  // card's own `assessment` block. The SECOND version went quiet because the
  // corpus carried `BlueprintContext.prompt_text`, which lists the week's
  // competency SLUGS — and Week 5's real slug list contains `mcp_server`.
  // Hand-written prose fixtures cannot catch either, because the contamination
  // only appears when the real data meets the real formatter. So this block uses
  // both, unmocked.
  const wk5 = weekBlueprint(5);

  it('the real Week 5 blueprint really does list mcp_server as a competency', () => {
    // If this ever stops being true the tests below stop proving anything, so
    // the premise is asserted rather than assumed.
    expect(wk5).toBeTruthy();
    expect(wk5!.competencies).toContain('mcp_server');
  });

  it('the generator prompt leaks the slug — so prompt_text must NEVER be the corpus', () => {
    const promptText = buildBlueprintPromptText({
      week: 5,
      title: wk5!.title,
      purpose: wk5!.purpose ?? null,
      difficulty: wk5!.difficulty ?? null,
      estimated_hours: wk5!.estimated_hours ?? null,
      competencies: wk5!.competencies || [],
      learning_objectives: wk5!.learning_objectives || [],
      architect_domains: wk5!.architect_domains || [],
      success_criteria: wk5!.success_criteria || [],
      student_outcomes: wk5!.student_outcomes || [],
    });

    expect(promptText).toContain('mcp_server');

    // This is the regression, demonstrated: build the corpus the old way and the
    // real RI-11 question sails through.
    const contaminated = buildTaughtCorpus(WEEK5_CARDS, promptText);
    expect(reviewQuestions([RI11_QUESTION], contaminated).review_required).toBe(false);
  });

  it('blueprintProse drops the slug lists and keeps the prose', () => {
    const prose = blueprintProse({
      title: wk5!.title,
      purpose: wk5!.purpose ?? null,
      learning_objectives: wk5!.learning_objectives || [],
      student_outcomes: wk5!.student_outcomes || [],
      success_criteria: wk5!.success_criteria || [],
    });

    // The slug vocabularies are gone...
    expect(prose).not.toContain('mcp_server');
    expect(prose).not.toContain('sdk_decorators');
    expect(prose).not.toContain('ai_systems_architecture');
    // ...and what a human wrote to describe the week is still there.
    expect(prose.toLowerCase()).toContain('mcp');
    expect(prose.length).toBeGreaterThan(100);
  });

  it('FLAGS the real RI-11 question against the REAL Week 5 corpus', () => {
    // The assertion the previous attempt was missing. Real blueprint, real
    // prose extraction, real cards — no hand-written corpus anywhere.
    const corpus = buildTaughtCorpus(WEEK5_CARDS, blueprintProse({
      title: wk5!.title,
      purpose: wk5!.purpose ?? null,
      learning_objectives: wk5!.learning_objectives || [],
      student_outcomes: wk5!.student_outcomes || [],
      success_criteria: wk5!.success_criteria || [],
    }));

    const out = reviewQuestions([RI11_QUESTION], corpus);
    expect(out.review_required).toBe(true);
    expect(out.review_reasons[0]).toContain('mcp_server');
  });

  it('also flags the other "competency slug + verb" inventions that got through', () => {
    // Every one of these was MISSED while the slug list was in the corpus. They
    // are all the shape RI-11 had, which is what makes them the right regression
    // set rather than an arbitrary one.
    const corpus = buildTaughtCorpus(WEEK5_CARDS, blueprintProse({
      title: wk5!.title,
      purpose: wk5!.purpose ?? null,
      learning_objectives: wk5!.learning_objectives || [],
      student_outcomes: wk5!.student_outcomes || [],
      success_criteria: wk5!.success_criteria || [],
    }));

    ['mcp_server start', 'mcp_client connect', 'mcp_tools list',
      'mcp_inspector open', 'sdk_decorators register'].forEach((invented) => {
      const q = { question: 'Which command?', options: ['something else entirely', invented], correct_index: 1 };
      expect(reviewQuestions([q], corpus).review_required).toBe(true);
    });
  });

  it('a card\'s own metadata competencies cannot teach a token either', () => {
    // The same rule one more layer out: a sibling card whose metadata holds
    // `competencies: ['mcp_server']` is classification, not teaching.
    const corpus = buildTaughtCorpus([
      ...WEEK5_CARDS,
      { title: 'Lab', description: 'Build it.', metadata: { competencies: ['mcp_server'] } },
    ], null);
    expect(corpus).not.toContain('mcp_server');
    expect(reviewQuestions([RI11_QUESTION], corpus).review_required).toBe(true);
  });
});

describe('negative control — a checker that flags everything is useless', () => {
  const corpus = buildTaughtCorpus(WEEK5_CARDS, 'Week 5: Model Context Protocol fundamentals.');

  it('does NOT flag a prose question whose answer asserts no concrete token', () => {
    // This is the replacement question that actually shipped for RI-11.
    const good = {
      question: "In the MCP architecture, what is the MCP server's responsibility?",
      options: [
        'Hosting the language model and running inference',
        'Exposing tools, resources and prompts that a client can discover and call',
        'Storing the conversation history on behalf of the client',
        'Authenticating end users before they reach the model',
      ],
      correct_index: 1,
    };
    const out = reviewQuestions([good], corpus);
    expect(out.review_reasons).toEqual([]);
    expect(out.review_required).toBe(false);
  });

  it('does not trip on sentence punctuation, abbreviations or hyphens', () => {
    const fussy = [
      { question: 'q', options: ['Run it end to end, e.g. once per week.', 'No'], correct_index: 0 },
      { question: 'q', options: ['A client-server split, i.e. two processes.', 'No'], correct_index: 0 },
      { question: 'q', options: ['It finishes. The next step begins.', 'No'], correct_index: 0 },
    ];
    expect(reviewQuestions(fussy, corpus).review_required).toBe(false);
  });

  it('does not read a CLI tool followed by an English word as a command', () => {
    // Measured false positives: "git before", "curl request". A tool name plus
    // a bare English word is prose, not an invocation.
    expect(extractAssertedTokens('Commit the change with git before you open the pull request'))
      .toEqual([]);
    expect(extractAssertedTokens('The curl request returns the JSON body')).toEqual([]);
    expect(extractAssertedTokens('We use docker because it is reproducible')).toEqual([]);

    // ...but a real invocation is still a real invocation.
    expect(extractAssertedTokens('Run docker compose up')).toContain('docker compose');
    expect(extractAssertedTokens('Run pip install mcp')).toContain('pip install');
    expect(extractAssertedTokens('Run npx create-mcp-server now')).toContain('npx create-mcp-server');
    expect(extractAssertedTokens('Then git commit the result')).toContain('git commit');
  });

  it('does not flag a concrete token the week DID teach', () => {
    const taught = buildTaughtCorpus([
      { title: 'Transports', description: 'Start it with `npx mcp-inspector` and pass --transport stdio.' },
    ], null);
    const q = {
      question: 'Which flag selects the transport?',
      options: ['--transport', '--mode'],
      correct_index: 0,
    };
    expect(reviewQuestions([q], taught).review_required).toBe(false);
  });

  it('flags the WRONG answer\'s invented token only when it is the KEYED one', () => {
    // A distractor is SUPPOSED to be false. Flagging those would make every
    // well-built question suspect.
    const q = {
      question: 'Which is real?',
      options: ['Exposing tools a client can call', 'invented_thing_xyz start'],
      correct_index: 0,
    };
    expect(reviewQuestions([q], corpus).review_required).toBe(false);

    const flipped = { ...q, correct_index: 1 };
    expect(reviewQuestions([flipped], corpus).review_required).toBe(true);
  });
});

describe('the other two checks', () => {
  it('flags duplicate options — a question that cannot be answered correctly', () => {
    const q = {
      question: 'q',
      options: ['Same answer', 'Different', 'same answer ', 'Other'],
      correct_index: 1,
    };
    const out = reviewQuestions([q], '');
    expect(out.review_required).toBe(true);
    expect(out.review_reasons[0]).toContain('duplicate options');
  });

  it('flags a correct_index outside the options', () => {
    const out = reviewQuestions([{ question: 'q', options: ['a', 'b'], correct_index: 5 }], '');
    expect(out.review_required).toBe(true);
    expect(out.review_reasons[0]).toContain('outside its 2 options');

    const missing = reviewQuestions([{ question: 'q', options: ['a', 'b'] }], '');
    expect(missing.review_required).toBe(true);
  });

  it('names the question index, so a reviewer can find it', () => {
    const out = reviewQuestions([
      { question: 'fine', options: ['Exposing tools', 'No'], correct_index: 0 },
      { question: 'bad', options: ['a', 'a'], correct_index: 0 },
    ], 'exposing tools');
    expect(out.review_reasons[0]).toMatch(/^q1:/);
  });

  it('is quiet on an empty set and on an empty corpus', () => {
    expect(reviewQuestions([], 'anything')).toEqual({ review_required: false, review_reasons: [] });
    // No corpus means the untaught-token check cannot run; it must not then
    // flag everything (or nothing would ever generate).
    const out = reviewQuestions([RI11_QUESTION], '');
    expect(out.review_required).toBe(false);
  });

  it('never throws on malformed input', () => {
    expect(() => reviewQuestions(null as any, null as any)).not.toThrow();
    expect(() => reviewQuestions([null, undefined, {}] as any, 'x')).not.toThrow();
    expect(() => buildTaughtCorpus(null as any, null)).not.toThrow();
  });
});

describe('extractAssertedTokens', () => {
  it('finds commands, flags, decorators, dotted paths and snake_case', () => {
    expect(extractAssertedTokens('run npx create-mcp-server now')).toContain('npx create-mcp-server');
    expect(extractAssertedTokens('pass --no-cache please')).toContain('--no-cache');
    expect(extractAssertedTokens('use @mcp.tool() here')).toContain('@mcp.tool');
    expect(extractAssertedTokens('call client.listTools() on it')).toContain('client.listTools');
    expect(extractAssertedTokens('the mcp_server value')).toContain('mcp_server');
  });

  it('finds nothing in ordinary prose', () => {
    expect(extractAssertedTokens('The server exposes tools that a client can discover and call.'))
      .toEqual([]);
    expect(extractAssertedTokens('')).toEqual([]);
    expect(extractAssertedTokens(null as any)).toEqual([]);
  });

  it('does not leak regex state between calls', () => {
    // A /g regex reused across calls carries lastIndex and silently skips
    // matches on every other call. Same input must give the same answer twice.
    const first = extractAssertedTokens('the mcp_server value');
    const second = extractAssertedTokens('the mcp_server value');
    expect(second).toEqual(first);
    expect(second).toContain('mcp_server');
  });
});
