/**
 * RI-13's wiring: does ensureQuestions() record a finding, and does it SERVE
 * THE CARD ANYWAY?
 *
 * The second half is the one that matters. Ali's decision was "flag and report,
 * never block serving", so every failure mode in the review path — a database
 * read that throws, a card with no week, an empty corpus — has to degrade to
 * serving the questions untouched. A student must never meet an empty
 * assessment because a heuristic could not reach the database.
 */

const createMock = jest.fn();
const findAllMock = jest.fn();
const blueprintMock = jest.fn();

jest.mock('../../openaiInstrumented', () => ({
  getInstrumentedOpenAI: () => ({ chat: { completions: { create: createMock } } }),
}));
jest.mock('../../timeline/blueprintContext', () => ({
  getBlueprintContext: (...args: any[]) => blueprintMock(...args),
}));
jest.mock('../../timeline/typeRegistry', () => ({
  resolve: () => ({ competencies: ['mcp_server'] }),
}));
// Start from the REAL model and override only the one method asserted here.
// A bare `{ findAll }` stub breaks models/index.ts, which calls
// TimelineCard.hasMany() at import time — the same failure mode
// `__tests__/testSupport/configMocks.ts` documents for config/database.
jest.mock('../../../models/TimelineCard', () => {
  const actual = jest.requireActual('../../../models/TimelineCard');
  const model = actual.default || actual;
  model.findAll = (...args: any[]) => findAllMock(...args);
  return { ...actual, __esModule: true, default: model };
});

import { ensureQuestions } from '../assessmentService';

/** The real pre-fix RI-11 question: keys an invented command. */
const INVENTED = {
  question: 'Which command is used to start an MCP server?',
  options: ['mcp start', 'mcp_server run', 'mcp_server start', 'mcp launch'],
  correct_index: 2,
  explanation: 'It initializes the server environment.',
  competency: 'mcp_server',
};

/** Prose answers, nothing concrete asserted. */
const CLEAN = Array.from({ length: 4 }, (_, i) => ({
  question: `What is responsibility ${i}?`,
  options: [
    'Hosting the language model and running inference',
    'Exposing tools, resources and prompts a client can discover and call',
    'Storing the conversation history for the client',
    'Authenticating end users',
  ],
  correct_index: 1,
  explanation: 'The server exposes capabilities.',
  competency: 'mcp_server',
}));

const WEEK_CARDS = [
  {
    id: 'sibling-1',
    title: 'What the Model Context Protocol is',
    description: 'A client discovers and calls tools, resources and prompts that a server exposes. '
      + 'Hosting the language model and running inference happens on the client side. '
      + 'Storing the conversation history for the client, and authenticating end users, are covered too.',
    metadata: { content: { summary: 'Clients, servers, tools, resources, prompts.' } },
  },
];

function payload(questions: any[]) {
  return { choices: [{ message: { content: JSON.stringify({ questions }) } }] };
}

function fakeCard() {
  return {
    id: 'card-under-test',
    type: 'knowledge_check',
    program_id: 'p1',
    week: 5,
    metadata: { authored: true },
    update: jest.fn().mockResolvedValue(undefined),
  };
}

const writtenAssessment = (card: any) =>
  (card.update as jest.Mock).mock.calls[0][0].metadata.assessment;

let warnSpy: jest.SpyInstance;

beforeEach(() => {
  createMock.mockReset();
  findAllMock.mockReset();
  blueprintMock.mockReset().mockResolvedValue(null);
  findAllMock.mockResolvedValue(WEEK_CARDS);
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
});

describe('ensureQuestions — RI-13 review', () => {
  it('records review_required and the reasons when a keyed answer is invented', async () => {
    createMock.mockResolvedValue(payload([INVENTED]));
    const card = fakeCard();

    const served = await ensureQuestions(card);

    const written = writtenAssessment(card);
    expect(written.review_required).toBe(true);
    expect(written.review_reasons).toHaveLength(1);
    expect(written.review_reasons[0]).toContain('not taught this week');

    // AND SERVED ANYWAY — the whole decision in one assertion.
    expect(served).toHaveLength(1);
    expect(served[0].question).toBe(INVENTED.question);
  });

  it('emits one structured log event naming the card, week and reasons', async () => {
    createMock.mockResolvedValue(payload([INVENTED]));
    await ensureQuestions(fakeCard());

    const lines = warnSpy.mock.calls.map((c) => String(c[0]));
    const event = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .find((o) => o && o.event === 'assessment_review_required');

    expect(event).toBeTruthy();
    expect(event.level).toBe('warn');
    expect(event.service).toBe('assessment');
    expect(event.context.week).toBe(5);
    expect(event.context.card_id).toBe('card-under-test');
    expect(event.context.reasons[0]).toContain('not taught this week');
    // A content finding carries no student identifier.
    expect(JSON.stringify(event)).not.toMatch(/enrollment|student|email/i);
  });

  it('writes NO review keys and logs nothing when the questions are clean', async () => {
    createMock.mockResolvedValue(payload(CLEAN));
    const card = fakeCard();

    await ensureQuestions(card);

    const written = writtenAssessment(card);
    expect(written.review_required).toBeUndefined();
    expect(written.review_reasons).toBeUndefined();
    expect(written.questions).toHaveLength(4);

    const events = warnSpy.mock.calls.map((c) => String(c[0]))
      .filter((l) => l.includes('assessment_review_required'));
    expect(events).toEqual([]);
  });

  it('SERVES THE CARD when the review path throws — it must never block', async () => {
    createMock.mockResolvedValue(payload([INVENTED]));
    findAllMock.mockRejectedValue(Object.assign(new Error('connection lost'), { name: 'SequelizeConnectionError' }));
    const card = fakeCard();

    const served = await ensureQuestions(card);

    expect(served).toHaveLength(1);
    expect(card.update).toHaveBeenCalledTimes(1);
    expect(writtenAssessment(card).review_required).toBeUndefined();

    // Classified, not swallowed.
    const skipped = warnSpy.mock.calls.map((c) => String(c[0]))
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .find((o) => o && o.event === 'assessment_review_skipped');
    expect(skipped).toBeTruthy();
    expect(skipped.error_class).toBe('SequelizeConnectionError');
    expect(skipped.outcome).toBe('failure');
  });

  it('serves the card when it has no week to compare against', async () => {
    createMock.mockResolvedValue(payload([INVENTED]));
    const card = { ...fakeCard(), week: null };
    const served = await ensureQuestions(card);
    expect(served).toHaveLength(1);
    expect(findAllMock).not.toHaveBeenCalled();
    expect(writtenAssessment(card).review_required).toBeUndefined();
  });

  it('serves the card when the week taught nothing the corpus can see', async () => {
    createMock.mockResolvedValue(payload([INVENTED]));
    findAllMock.mockResolvedValue([]);
    const card = fakeCard();
    const served = await ensureQuestions(card);
    expect(served).toHaveLength(1);
    // Empty corpus must not flag everything — that would make every first-ever
    // card in a week suspect.
    expect(writtenAssessment(card).review_required).toBeUndefined();
  });

  it('excludes the card UNDER TEST from its own taught corpus', async () => {
    // Otherwise the question set being judged becomes part of the evidence for
    // judging it — the exact self-contamination this check was built around.
    createMock.mockResolvedValue(payload([INVENTED]));
    const card = fakeCard();
    findAllMock.mockResolvedValue([
      ...WEEK_CARDS,
      { id: 'card-under-test', title: 'me', metadata: { assessment: { questions: [INVENTED] } } },
    ]);

    await ensureQuestions(card);
    expect(writtenAssessment(card).review_required).toBe(true);
  });

  it('a slug-bearing prompt_text cannot silence the flag, by EITHER route', async () => {
    // Two independent guards close the slug leak: the corpus takes
    // `blueprintProse(bp)` rather than `bp.prompt_text`, AND the slug list is a
    // deny-list for crediting. Mutation-checked, with the honest result:
    // reverting the wiring alone leaves this suite green, because the deny-list
    // still catches it; dropping BOTH fails this test and the next one. So this
    // is defense in depth, and no single line is load-bearing — which is why
    // this test asserts the outcome rather than claiming to pin one line.
    // (A test pinning a line whose removal changes no behavior would be
    // pinning style, not a contract.)
    blueprintMock.mockResolvedValue({
      week: 5,
      title: 'MCP Foundations + First MCP Server',
      purpose: 'Build and run a real MCP server.',
      difficulty: 'core',
      estimated_hours: 6,
      competencies: ['mcp', 'mcp_server', 'mcp_tools', 'sdk_decorators'],
      learning_objectives: ['Explain the client-server split'],
      architect_domains: ['ai_systems_architecture'],
      success_criteria: ['A running server exposing one tool'],
      student_outcomes: ['You can run a server exposing a tool'],
      // The exact shape buildBlueprintPromptText emits — the slug list inline.
      prompt_text: 'WEEK CONTEXT — Week 5: "MCP Foundations + First MCP Server".\n'
        + 'Topics & competencies covered this week: mcp, mcp_server, mcp_tools, sdk_decorators.\n'
        + 'Learning objectives: Explain the client-server split.',
    });
    createMock.mockResolvedValue(payload([INVENTED]));
    const card = fakeCard();

    const served = await ensureQuestions(card);

    // Flagged despite the slug sitting in prompt_text.
    expect(writtenAssessment(card).review_required).toBe(true);
    expect(writtenAssessment(card).review_reasons[0]).toContain('mcp_server');
    expect(served).toHaveLength(1);
  });

  it('a generated sibling echoing the slug as prose still cannot credit it', async () => {
    // The residual leak the deny-list closes: every generator is handed the
    // prompt text containing the slug list, so a generated card's body can
    // repeat `mcp_server` as ordinary prose. Curating corpus FIELDS cannot tell
    // that from a human teaching it; refusing to credit the slug at all can.
    blueprintMock.mockResolvedValue({
      week: 5,
      title: 'MCP',
      purpose: 'Build a server.',
      difficulty: null,
      estimated_hours: null,
      competencies: ['mcp_server'],
      learning_objectives: [],
      architect_domains: [],
      success_criteria: [],
      student_outcomes: [],
      prompt_text: 'WEEK CONTEXT — Week 5.',
    });
    findAllMock.mockResolvedValue([
      {
        id: 'generated-sibling',
        title: 'Concept',
        description: 'Call mcp_server to start the process.',
        metadata: { content: { body_html: '<p>Run mcp_server to begin.</p>' } },
      },
    ]);
    createMock.mockResolvedValue(payload([INVENTED]));
    const card = fakeCard();

    await ensureQuestions(card);
    expect(writtenAssessment(card).review_required).toBe(true);
  });

  it('runs no review at all on the cached path', async () => {
    const card = {
      ...fakeCard(),
      metadata: { assessment: { questions: [INVENTED], generated_at: 'x' } },
    };
    const served = await ensureQuestions(card);
    expect(served).toHaveLength(1);
    expect(findAllMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
    expect(card.update).not.toHaveBeenCalled();
  });
});
