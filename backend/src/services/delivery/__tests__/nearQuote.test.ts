/** 2026-12-29: a near-miss quote is kept as unconfirmed and shown, not dropped. Synthetic conversation. */
const mockChatJson = jest.fn();
jest.mock('../../runtime/runtimeAi', () => ({ chatJson: (...a: unknown[]) => mockChatJson(...a) }));

import { buildQuoteIndex } from '../extractionQuotes';
import { NEAR_QUOTE_REASON, nearestCustomerPassage } from '../nearQuote';
import { extractUnderstanding } from '../projectUnderstandingExtractor';

const CONVO = [
  'assistant: Would you like the assistant to email every overdue account on Friday afternoon for you?',
  'user: Honestly I lose about six hours every week, you know, cleaning up duplicate part numbers and old price lists by hand.',
  'user: Nothing should ever go out to a customer without me approving it first.',
].join('\n');
const index = buildQuoteIndex(CONVO, 'chat');

describe('nearestCustomerPassage', () => {
  it('finds the real passage when the model skipped filler words', () => {
    expect(nearestCustomerPassage('I lose about six hours every week cleaning up duplicate part numbers and old price lists', index))
      .toBe('i lose about six hours every week, you know, cleaning up duplicate part numbers and old price lists');
  });
  it.each([
    ['invented', 'We pay forty thousand dollars a year for the reporting tool'],
    ['the interviewer speaking', 'the assistant to email every overdue account on Friday afternoon'],
    ['too short to mean anything', 'about six hours weekly'],
    ['the right words in the wrong order', 'lists price old and numbers part duplicate up cleaning week every hours six about lose'],
  ])('finds nothing for a quote that is %s', (_name, quote) => {
    expect(nearestCustomerPassage(quote, index)).toBeNull();
  });
});

it('does not stitch one quote out of two separate answers', () => {
  const two = buildQuoteIndex('user: We keep the crew schedule on one page\nassistant: Who edits it?\nuser: Only the office manager', 'chat');
  expect(nearestCustomerPassage('the crew schedule on one page only the office manager', two)).toBeNull();
  const oneBreath = buildQuoteIndex('user: We keep the crew schedule on one page\nuser: Only the office manager', 'chat');
  expect(nearestCustomerPassage('the crew schedule on one page only the office manager', oneBreath)).not.toBeNull();
});

describe('the extractor', () => {
  const run = async (source_quote: string, classification = 'FACT') => {
    mockChatJson.mockResolvedValue({ runtime_ms: 1, cost_usd: 0, parsed: { title: 'Sales desk', proposed_surfaces: [], items: [
      { dimension: 'requirements', value: 'Approval before anything is sent', classification: 'FACT', provenance: 'source_message', source_quote: 'Nothing should ever go out to a customer without me approving it first.' },
      { dimension: 'pain_points', value: 'Six hours a week lost to cleanup', classification, provenance: 'source_message', source_quote },
    ] } });
    const r = await extractUnderstanding({ conversation: CONVO, source: 'chat' });
    if (!r.ok) throw new Error(r.error);
    return r;
  };

  it('keeps a near miss as our unconfirmed reading, without the quote, and lists it with what they really said', async () => {
    const r = await run('I lose about six hours every week cleaning up duplicate part numbers');
    expect(r.understanding.items[1]).toEqual({ dimension: 'pain_points', value: 'Six hours a week lost to cleanup', classification: 'ASSUMPTION', provenance: 'ai_inferred' });
    expect(r.rejected).toHaveLength(1);
    expect(r.rejected[0].reason).toContain(NEAR_QUOTE_REASON);
    expect(r.rejected[0].reason).toContain('i lose about six hours every week, you know, cleaning');
  });
  it('never lets a near miss stand as a decision', async () => {
    expect((await run('I lose about six hours every week cleaning up duplicate part numbers', 'DECISION')).understanding.items[1].classification).toBe('ASSUMPTION');
  });
  it('still drops an invented quote', async () => {
    const r = await run('We pay forty thousand dollars a year for the reporting tool');
    expect(r.understanding.items).toHaveLength(1);
    expect(r.rejected[0].reason).toBe('source_quote does not appear in the conversation');
  });
  it('leaves an exact quote exactly as it was', async () => {
    const r = await run('cleaning up duplicate part numbers and old price lists by hand');
    expect(r.understanding.items[1].provenance).toBe('source_message');
    expect(r.rejected).toEqual([]);
  });
});
