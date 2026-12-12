/**
 * intelCardContent — the completeness gates on the intel materialization path.
 *
 * `materializeIntelCard` had NO protection at all: it never inspected the stop
 * reason and ran at max_tokens 1600. That is the path that truncated the
 * "4-Layer Model for AI Search Readiness" Build Breakdown, and it feeds the whole
 * intel card feed. Both materializers (intelPipeline and aiNewsIngestionService)
 * create their row `visibility: 'published'` with a fresh content_at, so a
 * fragment saved here is a broken card in the live feed for 30 days.
 *
 * The invariant pinned here: an incomplete generation yields null, so the caller
 * persists nothing and the next cron run retries.
 */
jest.mock('../../openaiInstrumented', () => ({ getInstrumentedOpenAI: jest.fn() }));

import { generateIntelCardContent, INTEL_CARD_MAX_TOKENS, INTEL_CARD_MAX_TOKENS_RETRY } from '../intelCardContent';
import { getInstrumentedOpenAI } from '../../openaiInstrumented';

const mockGetClient = getInstrumentedOpenAI as jest.Mock;
let mockCreate: jest.Mock;

const ARGS = {
  slug: 'build_breakdown',
  label: 'Build Breakdown',
  resolvedPrompt: 'Break down the AI search readiness study.',
  fallbackTitle: 'The 4-Layer Model for AI Search Readiness',
  workflowId: 'build_breakdown_generate',
  model: 'gpt-4o-mini',
  guid: 'guid-1',
};

/** A complete Build Breakdown, footer and all. */
const GOOD = {
  title: 'The 4-Layer Model for AI Search Readiness',
  summary: 'Four layers decide whether an assistant can read your site at all.',
  body_html: '<div class="ip"><p>Only 24.7% of the 3,200 domains sampled cleared the crawlability floor.</p><div class="foot">Source: Ahrefs<span class="conf">Confidence: Medium</span></div></div>',
  questions: ['Which layer is weakest on your own site?'],
  reflection: 'Where would you start?',
  discussion_prompt: 'Post your own score.',
};

/** The card as it actually shipped: cut off mid-statistic, footer gone. */
const TRUNCATED = {
  title: 'The 4-Layer Model for AI Search Readiness',
  summary: 'Four layers decide whether an assistant can read your site at all.',
  body_html: '<div class="ip"><p>Only 24.7% of domains scored ',
  questions: [],
};

function chatResponse(payload: unknown, finishReason: string | null | undefined, opts: { omitFinishReason?: boolean } = {}) {
  const choice: Record<string, unknown> = { index: 0, message: { role: 'assistant', content: JSON.stringify(payload) } };
  if (!opts.omitFinishReason) choice.finish_reason = finishReason;
  return { id: 'chatcmpl_test', object: 'chat.completion', model: 'gpt-4o-mini', choices: [choice], usage: { prompt_tokens: 400, completion_tokens: 900 } };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockCreate = jest.fn();
  mockGetClient.mockReturnValue({ chat: { completions: { create: mockCreate } } });
});

afterEach(() => jest.restoreAllMocks());

describe('generateIntelCardContent — stop-reason gate', () => {
  it('HAPPY PATH: one call, clean stop, complete card', async () => {
    mockCreate.mockResolvedValue(chatResponse(GOOD, 'stop'));

    const out = await generateIntelCardContent(ARGS);

    expect(out).not.toBeNull();
    expect(out!.title).toBe(GOOD.title);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0].max_tokens).toBe(INTEL_CARD_MAX_TOKENS);
  });

  it('recovers: a length stop retries ONCE with double the headroom', async () => {
    mockCreate
      .mockResolvedValueOnce(chatResponse(TRUNCATED, 'length'))
      .mockResolvedValueOnce(chatResponse(GOOD, 'stop'));

    const out = await generateIntelCardContent(ARGS);

    expect(out).not.toBeNull();
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[1][0].max_tokens).toBe(INTEL_CARD_MAX_TOKENS_RETRY);
  });

  it('FAILURE PATH: a length stop on EVERY attempt yields null — persist nothing', async () => {
    mockCreate.mockResolvedValue(chatResponse(TRUNCATED, 'length'));

    expect(await generateIntelCardContent(ARGS)).toBeNull();
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('BOUNDARY: a response with NO finish_reason field is not success', async () => {
    mockCreate.mockResolvedValue(chatResponse(GOOD, undefined, { omitFinishReason: true }));
    expect(await generateIntelCardContent(ARGS)).toBeNull();
  });

  it('BOUNDARY: an explicitly null finish_reason is not success either', async () => {
    mockCreate.mockResolvedValue(chatResponse(GOOD, null));
    expect(await generateIntelCardContent(ARGS)).toBeNull();
  });

  it('a content_filter stop fails immediately without burning a retry', async () => {
    mockCreate.mockResolvedValue(chatResponse(GOOD, 'content_filter'));

    expect(await generateIntelCardContent(ARGS)).toBeNull();
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('an API failure yields null without a retry storm', async () => {
    mockCreate.mockRejectedValue(Object.assign(new Error('upstream 503'), { status: 503 }));

    expect(await generateIntelCardContent(ARGS)).toBeNull();
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });
});

describe('generateIntelCardContent — structural gate', () => {
  it('THE INVARIANT: a finish_reason "stop" response with structurally unfinished content is REJECTED', async () => {
    mockCreate.mockResolvedValue(chatResponse(TRUNCATED, 'stop'));

    expect(await generateIntelCardContent(ARGS)).toBeNull();
    // It still spends the one retry, because this path is a nightly cron with
    // nobody waiting and the alternative is no card until tomorrow.
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('recovers: a clean-stop-but-unfinished first attempt, complete on the retry', async () => {
    mockCreate
      .mockResolvedValueOnce(chatResponse(TRUNCATED, 'stop'))
      .mockResolvedValueOnce(chatResponse(GOOD, 'stop'));

    const out = await generateIntelCardContent(ARGS);
    expect(out).not.toBeNull();
    expect(out!.body_html).toContain('Confidence:');
  });

  it('FAILURE PATH: unparseable JSON is an incomplete generation, never an empty card', async () => {
    mockCreate.mockResolvedValue({
      choices: [{ index: 0, message: { role: 'assistant', content: '{"title":"Half","body_html":"<p>cut' }, finish_reason: 'stop' }],
      usage: {},
    });

    expect(await generateIntelCardContent(ARGS)).toBeNull();
  });

  it('FAILURE PATH: an empty JSON object never becomes a title-only blank card', async () => {
    mockCreate.mockResolvedValue(chatResponse({}, 'stop'));

    // Before the gate this produced { title: item.title } and was published as a
    // real card with no body at all.
    expect(await generateIntelCardContent(ARGS)).toBeNull();
  });

  it('per-type: an intel card that dropped its Source/Confidence footer is rejected', async () => {
    const noFooter = { ...GOOD, body_html: '<div class="ip"><p>The four layer model describes how crawler, parser, ranker and renderer each see a page.</p></div>' };
    mockCreate.mockResolvedValue(chatResponse(noFooter, 'stop'));

    expect(await generateIntelCardContent(ARGS)).toBeNull();
  });
});

/**
 * RND-28. The retry used to be the identical request with double the budget, which is the
 * right remedy for a truncation and the wrong one for a card that finished cleanly and
 * left out its footer. Production logged 7 structure retries and 6 hard failures in 48
 * hours, every one `stop_reason: "stop"` with `missing_marker:confidence`.
 *
 * What is asserted here is that the SECOND REQUEST DIFFERS, and differs only for the
 * failure class where a different request is the remedy.
 */
describe('generateIntelCardContent - the structure retry is corrected, not repeated (RND-28)', () => {
  /** The exact production failure: a whole, well-formed card with no footer. */
  const NO_FOOTER = {
    ...GOOD,
    body_html: '<div class="ip"><p>Only 24.7% of the 3,200 domains sampled cleared the crawlability floor, which is the figure the four-layer model turns on.</p></div>',
  };
  const messagesOf = (call: number) => mockCreate.mock.calls[call][0].messages as Array<{ role: string; content: string }>;

  it('tells the model WHAT it left out, in the words the gate uses', async () => {
    mockCreate.mockResolvedValue(chatResponse(NO_FOOTER, 'stop'));

    await generateIntelCardContent(ARGS);

    expect(mockCreate).toHaveBeenCalledTimes(2);
    const retry = messagesOf(1);
    const note = retry[retry.length - 1].content;
    expect(note).toContain('Confidence:');
    expect(note).toContain('incomplete');
  });

  it('hands back the model\'s OWN prior output, so the retry is a revision not a re-roll', async () => {
    mockCreate.mockResolvedValue(chatResponse(NO_FOOTER, 'stop'));

    await generateIntelCardContent(ARGS);

    const retry = messagesOf(1);
    const assistantTurns = retry.filter((m) => m.role === 'assistant');
    expect(assistantTurns).toHaveLength(1);
    expect(JSON.parse(assistantTurns[0].content).body_html).toBe(NO_FOOTER.body_html);
    // The original instruction is still there; the correction is additive.
    expect(retry[0].content).toBe(messagesOf(0)[0].content);
    expect(retry[1].content).toBe(messagesOf(0)[1].content);
  });

  it('THE POINT: the first request is NOT repeated verbatim', async () => {
    mockCreate.mockResolvedValue(chatResponse(NO_FOOTER, 'stop'));

    await generateIntelCardContent(ARGS);

    expect(messagesOf(1)).not.toEqual(messagesOf(0));
  });

  it('recovers when the corrected attempt supplies the footer', async () => {
    mockCreate
      .mockResolvedValueOnce(chatResponse(NO_FOOTER, 'stop'))
      .mockResolvedValueOnce(chatResponse(GOOD, 'stop'));

    const out = await generateIntelCardContent(ARGS);

    expect(out).not.toBeNull();
    expect(out!.body_html).toContain('Confidence:');
  });

  it('a TRUNCATION retry is still the same request, because more room IS the remedy', async () => {
    // The discipline the correction must not break: telling a model that ran out of
    // tokens to "add the footer" invites it to write the footer and drop the body.
    mockCreate.mockResolvedValue(chatResponse(TRUNCATED, 'length'));

    await generateIntelCardContent(ARGS);

    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(messagesOf(1)).toEqual(messagesOf(0));
  });

  it('a corrected retry still gets the doubled budget, since a fixed card is LONGER', async () => {
    mockCreate.mockResolvedValue(chatResponse(NO_FOOTER, 'stop'));

    await generateIntelCardContent(ARGS);

    expect(mockCreate.mock.calls[0][0].max_tokens).toBe(INTEL_CARD_MAX_TOKENS);
    expect(mockCreate.mock.calls[1][0].max_tokens).toBe(INTEL_CARD_MAX_TOKENS_RETRY);
  });

  it('still bounded: a card that fails twice yields null and never a third call', async () => {
    mockCreate.mockResolvedValue(chatResponse(NO_FOOTER, 'stop'));

    expect(await generateIntelCardContent(ARGS)).toBeNull();
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('logs whether the retry was informed, so a blind one is visible without reading the code', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockCreate.mockResolvedValue(chatResponse(NO_FOOTER, 'stop'));

    await generateIntelCardContent(ARGS);

    const structureLines = warn.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.includes('intel_card_incomplete_retrying') && l.includes('structure'));
    expect(structureLines).toHaveLength(1);
    expect(JSON.parse(structureLines[0]).context.retry_corrected).toBe(true);
  });
});
