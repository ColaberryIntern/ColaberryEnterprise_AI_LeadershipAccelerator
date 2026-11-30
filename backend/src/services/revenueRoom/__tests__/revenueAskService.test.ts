const m = { query: jest.fn() };

jest.mock('../../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => m.query(...a) },
}));

import {
  askInitiative,
  AskRejected,
  citationsFor,
  NOT_IN_EVIDENCE,
  ungroundedNumbers,
  type AskLlmCall,
} from '../revenueAskService';
import type { Passage } from '../revenueAskRetrieval';

/**
 * R6's orchestration rules.
 *
 * The model is injected, so these run with no key and no network. `sequelize.query` is mocked
 * and routed by SQL shape, so the real retrieval and the real log module execute.
 *
 * WHAT THIS FILE IS FOR. Every test below is a way the surface could produce a confident
 * paragraph that is not supported by Colaberry's own records. That is the only failure that
 * matters here: on screen, an answer assembled from the model's background knowledge is
 * indistinguishable from one assembled from the evidence, and it would be acted on the same way.
 */

const LINK_ROW = (n: number) => [{ n }];
const PASSAGE_ROW = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  source_system: 'basecamp_todo',
  source_id: '1',
  source_url: 'https://example.invalid/1',
  title: 'Merchant Processing Revenue',
  observed_at: '2026-11-01T00:00:00Z',
  text: 'Processing fees fell to 2.4 percent in October after renegotiation.',
  rank: 0.5,
  ...over,
});

interface Wiring {
  links?: number;
  passages?: Record<string, unknown>[];
  countFails?: boolean;
  searchFails?: boolean;
  logFails?: boolean;
}

/** Route the mocked query by the SQL it is given, so tests never depend on call order. */
function wire(w: Wiring = {}): { inserts: Record<string, unknown>[] } {
  const inserts: Record<string, unknown>[] = [];
  m.query.mockReset();
  m.query.mockImplementation(async (sql: string, opts?: { replacements?: Record<string, unknown> }) => {
    if (sql.includes('count(*)::int')) {
      if (w.countFails) throw new Error('relation does not exist');
      return LINK_ROW(w.links ?? 1);
    }
    if (sql.includes('websearch_to_tsquery')) {
      if (w.searchFails) throw new Error('connection reset');
      return w.passages ?? [PASSAGE_ROW()];
    }
    if (sql.includes('INSERT INTO revenue_room_questions')) {
      if (w.logFails) throw new Error('no such table');
      inserts.push(opts?.replacements ?? {});
      return [[], 1];
    }
    throw new Error(`unexpected SQL: ${sql.slice(0, 60)}`);
  });
  return { inserts };
}

const llmSaying = (...replies: (string | null)[]): jest.Mock => {
  const fn = jest.fn();
  replies.forEach((r) => fn.mockResolvedValueOnce(r));
  fn.mockResolvedValue(replies[replies.length - 1] ?? null);
  return fn;
};

const ask = (llm: AskLlmCall, over: Partial<Parameters<typeof askInitiative>[0]> = {}) =>
  askInitiative(
    {
      initiativeType: 'hypothesis',
      initiativeKey: 'hypothesis_partner_delivered',
      question: 'what happened to processing fees',
      askedBy: 'ali@colaberry.com',
      ...over,
    },
    { llm, model: 'test-model' },
  );

describe('bad requests are rejected, not refused', () => {
  it('throws on an empty or unsearchable question', async () => {
    wire();
    const llm = llmSaying('unused');
    await expect(ask(llm, { question: '   ' })).rejects.toBeInstanceOf(AskRejected);
    await expect(ask(llm, { question: '???' })).rejects.toBeInstanceOf(AskRejected);
    await expect(ask(llm, { askedBy: '' })).rejects.toBeInstanceOf(AskRejected);
    // "You typed nothing" is the caller's mistake to fix; nothing was learned about the
    // evidence, so nothing is logged as a finding about it.
    expect(llm).not.toHaveBeenCalled();
    expect(m.query).not.toHaveBeenCalled();
  });
});

describe('the model is never asked to answer from nothing', () => {
  it('refuses with no_evidence, without calling the model, when the spine is empty', async () => {
    const { inserts } = wire({ links: 0 });
    const llm = llmSaying('Processing fees fell. [1]');

    const out = await ask(llm);

    expect(out.outcome).toBe('refused_no_evidence');
    expect(out.answer).toBeNull();
    // An LLM handed an empty context answers anyway, from itself, and sounds no different.
    expect(llm).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ outcome: 'refused_no_evidence', linksInScope: 0 });
  });

  it('refuses with no_match, distinctly, when evidence exists but none matches', async () => {
    // "We hold nothing" and "we hold 199 documents and none mention this" are different facts
    // about the business and are fixed by different actions.
    const { inserts } = wire({ links: 199, passages: [] });
    const llm = llmSaying('anything');

    const out = await ask(llm);

    expect(out.outcome).toBe('refused_no_match');
    expect(llm).not.toHaveBeenCalled();
    expect(inserts[0]).toMatchObject({ outcome: 'refused_no_match', linksInScope: 199 });
  });

  it('records the model saying the passages do not answer the question as no_match', async () => {
    const { inserts } = wire({ links: 5 });
    const out = await ask(llmSaying(NOT_IN_EVIDENCE));
    expect(out.outcome).toBe('refused_no_match');
    expect(out.answer).toBeNull();
    expect(inserts[0].answer).toBeNull();
  });
});

describe('an unreachable dependency is never drawn as a refusal', () => {
  it('reports unavailable when the spine cannot be read', async () => {
    const { inserts } = wire({ countFails: true });
    const out = await ask(llmSaying('x [1]'));
    // A refusal is a claim about the evidence. Nothing was learned about the evidence here.
    expect(out.outcome).toBe('unavailable');
    expect(inserts[0]).toMatchObject({ outcome: 'unavailable' });
  });

  it('reports unavailable when retrieval fails', async () => {
    wire({ searchFails: true });
    const out = await ask(llmSaying('x [1]'));
    expect(out.outcome).toBe('unavailable');
  });

  it('reports unavailable when the model returns nothing', async () => {
    wire({ links: 3 });
    const out = await ask(llmSaying(null));
    expect(out.outcome).toBe('unavailable');
    expect(out.answer).toBeNull();
  });

  it('reports unavailable rather than hanging when the budget is exhausted', async () => {
    wire({ links: 3 });
    // Never resolves, rather than resolving late: a test timer would itself hold the event loop
    // open and hide whether the code under test cleans up its own.
    const slow: AskLlmCall = () => new Promise(() => {});
    const out = await askInitiative(
      {
        initiativeType: 'hypothesis',
        initiativeKey: 'k',
        question: 'what happened to fees',
        askedBy: 'ali@colaberry.com',
      },
      { llm: slow, budgetMs: 20, model: 'test-model' },
    );
    expect(out.outcome).toBe('unavailable');
  }, 10_000);
});

describe('an answer that is not grounded is withheld, not caveated', () => {
  it('repairs once when the first draft cites a passage that does not exist', async () => {
    const { inserts } = wire({ links: 1 });
    const llm = llmSaying('Fees fell to 2.4 percent [7].', 'Fees fell to 2.4 percent [1].');

    const out = await ask(llm);

    expect(llm).toHaveBeenCalledTimes(2);
    expect(out.outcome).toBe('answered');
    expect(out.answer).toContain('[1]');
    // The repair prompt names the problem, so the second attempt is not a blind retry.
    expect(String(llm.mock.calls[1][1])).toContain('do not exist');
    expect(inserts[0]).toMatchObject({ outcome: 'answered' });
  });

  it('refuses as ungrounded when the repair also fails', async () => {
    const { inserts } = wire({ links: 1 });
    const llm = llmSaying('Fees fell [7].', 'Fees fell [9].');

    const out = await ask(llm);

    expect(out.outcome).toBe('refused_ungrounded');
    // A caveat under a paragraph is read as modesty; the paragraph is read as fact.
    expect(out.answer).toBeNull();
    expect(out.citations).toEqual([]);
    expect(inserts[0]).toMatchObject({ outcome: 'refused_ungrounded', answer: null });
  });

  it('refuses an answer that cites nothing, however plausible it reads', async () => {
    wire({ links: 1 });
    const llm = llmSaying(
      'Processing fees fell in October.',
      'Processing fees fell in October.',
    );
    const out = await ask(llm);
    expect(out.outcome).toBe('refused_ungrounded');
  });

  it('refuses an answer carrying a figure the evidence does not contain', async () => {
    const { inserts } = wire({ links: 1 });
    // 2.4 is in the passage; 18,500 is not. One invented number is enough.
    const llm = llmSaying('Fees fell to 2.4 percent, saving 18,500 dollars [1].', NOT_IN_EVIDENCE);

    const out = await ask(llm);

    expect(String(llm.mock.calls[1][1])).toContain('18,500');
    expect(out.outcome).toBe('refused_no_match');
    expect(inserts[0].answer).toBeNull();
  });
});

describe('an accepted answer carries real pointers', () => {
  it('returns only the citations the answer actually used', async () => {
    const { inserts } = wire({
      links: 2,
      passages: [
        PASSAGE_ROW({ id: 'first', title: 'Merchant Processing' }),
        PASSAGE_ROW({ id: 'second', title: 'Sales Accountability', source_id: '2' }),
      ],
    });

    const out = await ask(llmSaying('Fees fell to 2.4 percent [2].'));

    expect(out.outcome).toBe('answered');
    expect(out.citations).toHaveLength(1);
    expect(out.citations[0]).toMatchObject({ n: 2, linkId: 'second', title: 'Sales Accountability' });
    expect(out.passagesUsed).toBe(2);
    // Pointers, never passage text — the evidence lives in the spine, not in the log.
    expect(JSON.stringify(out.citations)).not.toContain('renegotiation');
    expect(String(inserts[0].citations)).toContain('second');
  });

  it('stands even when the log cannot be written, and says so', async () => {
    wire({ links: 1, logFails: true });
    const out = await ask(llmSaying('Fees fell to 2.4 percent [1].'));
    // Losing the log must never cost the answer; a lost log must never pass for nobody asking.
    expect(out.outcome).toBe('answered');
    expect(out.logged).toBe(false);
  });

  it('logs the question as stored, trimmed and bounded', async () => {
    const { inserts } = wire({ links: 1 });
    await ask(llmSaying('Fees fell to 2.4 percent [1].'), { question: '  what   about fees?  ' });
    expect(inserts[0]).toMatchObject({ question: 'what about fees?', askedBy: 'ali@colaberry.com' });
  });
});

describe('ungroundedNumbers', () => {
  const ctx = '[1] Title\nProcessing fees fell to 2.4 percent, a saving of $18,500 in October 2026.';

  it('ignores citation markers so [2] is not read as the number two', () => {
    expect(ungroundedNumbers('Fees fell [2].', ctx)).toEqual([]);
  });

  it('matches across the formatting the model chose, not the evidence', () => {
    // "$18,500" in an answer matches "18500" in the evidence: the formatting is the model's,
    // the quantity is the evidence's, and only the quantity is being checked.
    expect(ungroundedNumbers('A saving of 18500 dollars [1].', ctx)).toEqual([]);
    expect(ungroundedNumbers('A saving of 18,500 dollars [1].', ctx)).toEqual([]);
  });

  it('names every figure the evidence does not contain', () => {
    expect(ungroundedNumbers('Fees fell to 1.9 percent, saving 40,000 [1].', ctx))
      .toEqual(['1.9', '40,000']);
  });

  it('reports each invented figure once', () => {
    expect(ungroundedNumbers('999 and 999 again [1].', ctx)).toEqual(['999']);
  });
});

describe('citationsFor', () => {
  const p = (id: string): Passage => ({
    linkId: id, sourceSystem: 'basecamp_todo', sourceId: id, sourceUrl: null,
    title: `T${id}`, observedAt: '2026-11-01T00:00:00.000Z', text: 't', rank: 1,
  });

  it('keeps the passage numbering the model was given', () => {
    const out = citationsFor('a [1] b [3]', [p('x'), p('y'), p('z')]);
    expect(out.map((c) => [c.n, c.linkId])).toEqual([[1, 'x'], [3, 'z']]);
  });

  it('ignores a citation number with no passage behind it', () => {
    expect(citationsFor('a [9]', [p('x')])).toEqual([]);
  });
});
