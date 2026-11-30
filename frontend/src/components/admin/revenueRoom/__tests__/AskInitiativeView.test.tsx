import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AnswerBody,
  AskHistory,
  AskHistoryEntry,
  AskResult,
  AskResultCard,
  Citation,
  MAX_QUESTION_CHARS,
  outcomeCopy,
  questionProblem,
  splitCitations,
} from '../AskInitiativeView';

/**
 * R6's reader-facing rules.
 *
 * The suite renders to static markup, where effects never run and an input cannot be typed
 * into. That constraint is the reason every rule below lives in the pure view rather than in
 * the panel: here they can be asserted directly, and in the panel they could only be reached
 * by driving a browser.
 *
 * What these protect is one failure: an answer that reads as a finding about the business while
 * being neither drawn from the evidence nor marked as not drawn from it.
 */

const cite = (over: Partial<Citation> = {}): Citation => ({
  n: 1,
  linkId: 'l1',
  title: 'Merchant Processing Revenue',
  sourceSystem: 'basecamp_todo',
  sourceUrl: 'https://example.invalid/1',
  observedAt: '2026-11-01T00:00:00.000Z',
  ...over,
});

const result = (over: Partial<AskResult> = {}): AskResult => ({
  outcome: 'answered',
  answer: 'Processing fees fell to 2.4 percent [1].',
  citations: [cite()],
  linksInScope: 199,
  passagesUsed: 12,
  model: 'gpt-4o-mini',
  runtimeMs: 2100,
  logged: true,
  ...over,
});

describe('outcomeCopy keeps the five outcomes distinct', () => {
  it('gives every outcome its own label and meaning', () => {
    const outcomes: AskResult['outcome'][] = [
      'answered', 'refused_no_evidence', 'refused_no_match', 'refused_ungrounded', 'unavailable',
    ];
    const labels = outcomes.map((o) => outcomeCopy(o, 5).label);
    const meanings = outcomes.map((o) => outcomeCopy(o, 5).meaning);
    // The whole point of five outcomes rather than "no answer" is that they are different
    // facts with different remedies. Two sharing a sentence would undo that on screen.
    expect(new Set(labels).size).toBe(5);
    expect(new Set(meanings).size).toBe(5);
  });

  it('separates an empty spine from evidence that does not answer', () => {
    const empty = outcomeCopy('refused_no_evidence', 0);
    const noMatch = outcomeCopy('refused_no_match', 199);
    expect(empty.remedy).toMatch(/[Dd]eclare/);
    expect(noMatch.meaning).toContain('199');
    // One is fixed by declaring a container; the other is a fact about the work.
    expect(noMatch.remedy).not.toMatch(/[Dd]eclare/);
  });

  it('counts documents in correct English for a single document', () => {
    expect(outcomeCopy('refused_no_match', 1).meaning).toContain('1 linked document,');
    expect(outcomeCopy('refused_no_match', 2).meaning).toContain('2 linked documents,');
  });

  it('is the only outcome drawn as a fault when the upstream is unreachable', () => {
    const tones = (['answered', 'refused_no_evidence', 'refused_no_match', 'refused_ungrounded'] as const)
      .map((o) => outcomeCopy(o, 5).tone);
    // A refusal is a finding about the evidence. A timeout is not, and must never read as one.
    expect(tones).not.toContain('bad');
    expect(outcomeCopy('unavailable', 5).tone).toBe('bad');
    expect(outcomeCopy('unavailable', 5).meaning).toMatch(/could not be reached/i);
  });

  it('never offers to retry an answer that failed grounding', () => {
    // Showing the discarded draft, or inviting a retry until one slips through, would defeat
    // the check that discarded it.
    expect(outcomeCopy('refused_ungrounded', 5).remedy).not.toMatch(/try again/i);
    expect(outcomeCopy('unavailable', 5).remedy).toMatch(/try again/i);
  });
});

describe('an answer is only ever drawn with its sources', () => {
  it('shows the answer and its citation list when answered', () => {
    const html = renderToStaticMarkup(<AskResultCard result={result()} />);
    expect(html).toContain('Processing fees fell to 2.4 percent');
    expect(html).toContain('ask-citations');
    expect(html).toContain('Merchant Processing Revenue');
    expect(html).toContain('https://example.invalid/1');
  });

  it('draws no answer text on any refusal, even if one is somehow attached', () => {
    // The service withholds the draft, and this is the second line of defence: a refusal
    // carrying text must still render as a refusal, never as an answer with a caveat.
    for (const outcome of ['refused_no_evidence', 'refused_no_match', 'refused_ungrounded', 'unavailable'] as const) {
      const html = renderToStaticMarkup(
        <AskResultCard result={result({ outcome, answer: 'Fees fell to 2.4 percent [1].' })} />,
      );
      expect(html).not.toContain('Fees fell to 2.4 percent');
      expect(html).not.toContain('ask-citations');
      expect(html).toContain(`ask-outcome-${outcome}`);
    }
  });

  it('says so when the question could not be logged, and keeps the answer', () => {
    const html = renderToStaticMarkup(<AskResultCard result={result({ logged: false })} />);
    expect(html).toMatch(/could not be recorded/i);
    expect(html).toContain('Processing fees fell to 2.4 percent');
  });

  it('reports how much of the evidence was actually read', () => {
    const html = renderToStaticMarkup(<AskResultCard result={result()} />);
    // 12 of 199 is the honest frame: ranked retrieval read a slice, not the whole corpus.
    expect(html).toContain('12 of 199 documents read');
  });
});

describe('splitCitations / AnswerBody', () => {
  it('separates text from citation markers, keeping order', () => {
    expect(splitCitations('a [1] b [2]')).toEqual([
      { text: 'a ' }, { cite: 1 }, { text: ' b ' }, { cite: 2 },
    ]);
  });

  it('handles an answer that is nothing but a citation', () => {
    expect(splitCitations('[3]')).toEqual([{ cite: 3 }]);
  });

  it('links each marker to the document behind it', () => {
    const html = renderToStaticMarkup(
      <AnswerBody answer="Fees fell [2]." citations={[cite({ n: 2, sourceUrl: 'https://example.invalid/2' })]} />,
    );
    expect(html).toContain('https://example.invalid/2');
    expect(html).toContain('[2]');
  });

  it('renders a marker with no source behind it as plain text, not a dead link', () => {
    const html = renderToStaticMarkup(<AnswerBody answer="Fees fell [9]." citations={[cite()]} />);
    expect(html).toContain('[9]');
    expect(html).not.toContain('<a');
  });

  it('does not require a URL to show a source', () => {
    const html = renderToStaticMarkup(
      <AnswerBody answer="Fees fell [1]." citations={[cite({ sourceUrl: null })]} />,
    );
    expect(html).toContain('[1]');
    expect(html).toContain('Merchant Processing Revenue');
  });
});

describe('the question log is shown with its refusals', () => {
  const entry = (over: Partial<AskHistoryEntry> = {}): AskHistoryEntry => ({
    id: 'q1',
    question: 'what happened to processing fees',
    answer: null,
    outcome: 'refused_no_match',
    citations: [],
    passagesUsed: 0,
    askedBy: 'ram@colaberry.com',
    createdAt: '2026-11-30T05:00:00.000Z',
    ...over,
  });

  it('lists refusals, which are the more useful half', () => {
    const html = renderToStaticMarkup(
      <AskHistory available entries={[entry(), entry({ id: 'q2', outcome: 'answered' })]} />,
    );
    expect(html).toContain('ask-outcome-refused_no_match');
    expect(html).toContain('ask-outcome-answered');
    expect(html).toContain('ram@colaberry.com');
  });

  it('separates an unreadable log from a log nobody has written to', () => {
    // As an empty table these look identical, and only one of them means it is working.
    const unreadable = renderToStaticMarkup(<AskHistory available={false} entries={[]} />);
    const empty = renderToStaticMarkup(<AskHistory available entries={[]} />);
    expect(unreadable).toMatch(/could not be read/i);
    expect(empty).toMatch(/No questions asked/i);
    expect(unreadable).not.toMatch(/No questions asked/i);
  });
});

describe('questionProblem', () => {
  it('asks for a question before sending an empty one', () => {
    // Told here rather than by the server, so the reader never sees a refusal — which would
    // read as a statement about the evidence — in answer to typing nothing.
    expect(questionProblem('')).toMatch(/Type a question/);
    expect(questionProblem('   ')).toMatch(/Type a question/);
  });

  it('rejects a question with no searchable word', () => {
    expect(questionProblem('???')).toMatch(/at least one word/);
    expect(questionProblem('a')).toMatch(/at least one word/);
  });

  it('accepts a real question', () => {
    expect(questionProblem('what happened to processing fees')).toBeNull();
    expect(questionProblem('Q3?')).toBeNull();
  });

  it('bounds the length at the same limit the service enforces', () => {
    expect(questionProblem('x'.repeat(MAX_QUESTION_CHARS))).toBeNull();
    expect(questionProblem('x'.repeat(MAX_QUESTION_CHARS + 1))).toMatch(/limited to 400/);
  });
});
