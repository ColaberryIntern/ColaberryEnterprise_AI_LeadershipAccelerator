const m = { query: jest.fn() };

jest.mock('../../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => m.query(...a) },
}));

import {
  buildContext,
  citationsValid,
  citedNumbers,
  countLinksInScope,
  isSearchable,
  retrievePassages,
  RetrievalFailed,
  toSearchText,
  type Passage,
} from '../revenueAskRetrieval';

/**
 * R6 retrieval. `sequelize.query` is mocked, so these prove the decision logic and the SHAPE of
 * the SQL issued — the scope predicates, the refusal boundaries, the context budget and the
 * citation contract. They do not prove the SQL executes; that was proven separately against
 * live production data on 2026-11-30 (ranking, zero-match, no scope leak, malformed input).
 *
 * The contract most worth protecting here is that `buildContext`'s numbering and
 * `citationsValid`'s validation agree. They are two halves of one promise — "[2] means the
 * second passage" — and a test of either alone would pass while the pair disagreed.
 */

const passage = (over: Partial<Passage> = {}): Passage => ({
  linkId: 'a1',
  sourceSystem: 'basecamp_todo',
  sourceId: '1',
  sourceUrl: 'https://example.invalid/1',
  title: 'Merchant Processing Revenue',
  observedAt: '2026-11-01T00:00:00.000Z',
  text: 'Processing fees were renegotiated in October.',
  score: 0.5,
  ...over,
});

beforeEach(() => m.query.mockReset());

/**
 * Assert a query is scoped to exactly one initiative's live evidence.
 *
 * A plain `toContain('unlinked_at IS NULL')` is NOT enough, and a mutation check proved it:
 * widening the predicate to `(l.unlinked_at IS NULL OR TRUE)` keeps the substring intact and
 * left the suite green while every unlinked document flowed back into answers. So the clause is
 * also asserted to carry no disjunction — this query legitimately has none, and any `OR` or
 * `TRUE` added to it is a widening of scope that must break a test.
 */
function expectScopedToOneInitiative(sql: string, prefix: '' | 'l.'): void {
  expect(sql).toContain(`${prefix}initiative_type = :initiativeType`);
  expect(sql).toContain(`${prefix}initiative_key = :initiativeKey`);
  expect(sql).toContain(`${prefix}unlinked_at IS NULL`);
  const where = sql.slice(sql.indexOf('WHERE'));
  expect(where).not.toMatch(/\bOR\b/i);
  expect(where).not.toMatch(/\bTRUE\b/i);
}

describe('toSearchText / isSearchable', () => {
  it('collapses whitespace, strips control characters and caps length', () => {
    expect(toSearchText('  what   happened\tin\nOctober ')).toBe('what happened in October');
    expect(toSearchText(`bad\u0000input`)).toBe('bad input');
    expect(toSearchText('x'.repeat(900))).toHaveLength(400);
  });

  it('rejects a question with no searchable term', () => {
    // Checked before the database is touched, so "ask something with words in it" is never
    // reported to the reader as "no evidence found".
    expect(isSearchable('???')).toBe(false);
    expect(isSearchable('   ')).toBe(false);
    expect(isSearchable('a')).toBe(false);
    expect(isSearchable('revenue')).toBe(true);
    expect(isSearchable('Q3')).toBe(true);
  });
});

describe('countLinksInScope', () => {
  it('counts only live links for the one initiative', async () => {
    m.query.mockResolvedValueOnce([{ n: 199 }]);
    await expect(countLinksInScope('hypothesis', 'hypothesis_partner_delivered')).resolves.toBe(199);

    const [sql, opts] = m.query.mock.calls[0] as [string, { replacements: Record<string, unknown> }];
    expectScopedToOneInitiative(sql, '');
    expect(opts.replacements).toEqual({
      initiativeType: 'hypothesis',
      initiativeKey: 'hypothesis_partner_delivered',
    });
  });

  it('throws rather than reporting zero when the table cannot be read', async () => {
    // R3's third rule: a missing table is not an empty one. Returning 0 here would render as
    // "nothing is linked to this initiative" — a claim about the business made from a fault.
    m.query.mockRejectedValueOnce(new Error('relation does not exist'));
    await expect(countLinksInScope('hypothesis', 'k')).rejects.toBeInstanceOf(RetrievalFailed);
  });
});

describe('retrievePassages', () => {
  it('scopes to the initiative, excludes unlinked evidence and ranks in SQL', async () => {
    m.query.mockResolvedValueOnce([
      {
        id: 'a1', source_system: 'basecamp_todo', source_id: '1',
        source_url: 'u', title: 'T', observed_at: '2026-11-01T00:00:00Z',
        text: ' a   b ', score: '0.42', terms_matched: 2,
      },
    ]);

    const out = await retrievePassages('hypothesis', 'hypothesis_partner_delivered', 'fees');
    const [sql, opts] = m.query.mock.calls[0] as [string, { replacements: Record<string, unknown> }];

    expectScopedToOneInitiative(sql, 'l.');
    // OUR OWN LINKING RATIONALE IS NOT EVIDENCE. `l.notes` holds why we linked a document, not
    // anything the document says. While it was retrievable, R6 answered a question by quoting
    // R5's declaration note back - "the project has 170 todos in progress as of 2026-11-29" -
    // with a citation that correctly resolved to that note. A right-looking reference to our
    // own filing decision is the exact failure this feature exists to prevent, so the absence
    // is asserted rather than assumed.
    expect(sql).not.toMatch(/l\.notes/);
    expect(sql).toContain("concat_ws(' ', l.title, t.description)");
    // IDF, not ts_rank. Asserted structurally because the production failure this replaced was
    // invisible to a mocked query: ts_rank has no corpus-level IDF, so it ranked a
    // certification-exam todo above the delivery work actually asked about.
    expect(sql).toContain('tsvector_to_array');
    expect(sql).toMatch(/ln\(1 \+ \(SELECT n FROM corpus\) \/ d\.df\)/);
    expect(sql).toContain('ORDER BY score DESC');
    // No tsquery form may come back. websearch_to_tsquery ANDs every term, which returned 0 of
    // 199 documents for a question the evidence could answer; plainto_ and to_ do the same or
    // throw. The negative assertion is the guard, because the positive one above would still
    // pass alongside a resurrected tsquery filter.
    expect(sql).not.toMatch(/to_tsquery/);
    expect(opts.replacements).toMatchObject({ searchText: 'fees', limit: 12 });

    // score arrives from pg as a string on some driver paths; whitespace is normalized.
    expect(out[0].score).toBe(0.42);
    expect(out[0].text).toBe('a b');
  });

  it('returns nothing without querying when the question has no searchable term', async () => {
    await expect(retrievePassages('hypothesis', 'k', '???')).resolves.toEqual([]);
    expect(m.query).not.toHaveBeenCalled();
  });

  it('fails loudly instead of returning an empty result set', async () => {
    // An outage must never be drawn as a quiet quarter.
    m.query.mockRejectedValue(new Error('connection reset'));
    await expect(retrievePassages('hypothesis', 'k', 'fees')).rejects.toBeInstanceOf(RetrievalFailed);
    await expect(retrievePassages('hypothesis', 'k', 'fees')).rejects.toMatchObject({
      error_class: 'UpstreamUnavailable',
    });
  });

  it('falls back to a synthetic title when the link carries none', async () => {
    m.query.mockResolvedValueOnce([
      {
        id: 'a1', source_system: 'basecamp_todo', source_id: '77',
        source_url: null, title: '   ', observed_at: '2026-11-01T00:00:00Z',
        text: 'body', score: 0.1, terms_matched: 1,
      },
    ]);
    const out = await retrievePassages('hypothesis', 'k', 'fees');
    expect(out[0].title).toBe('basecamp_todo 77');
  });
});

describe('buildContext', () => {
  it('numbers passages from 1 in the order they are used', () => {
    const { context, used } = buildContext([
      passage({ linkId: 'a', title: 'First' }),
      passage({ linkId: 'b', title: 'Second' }),
    ]);
    expect(context).toContain('[1] First');
    expect(context).toContain('[2] Second');
    expect(used.map((p) => p.linkId)).toEqual(['a', 'b']);
  });

  it('truncates a long passage rather than dropping it', () => {
    // Dropping it silently would make the citation numbers depend on document length.
    const { context, used } = buildContext([passage({ text: 'x'.repeat(5000) })], 12_000, 100);
    expect(used).toHaveLength(1);
    expect(context).toContain('…');
    expect(context.length).toBeLessThan(400);
  });

  it('always keeps the first passage even when it alone exceeds the budget', () => {
    // An empty context from a non-empty result set would be reported as "nothing matched",
    // which is false and unfixable by the person reading it.
    const { context, used } = buildContext([passage({ text: 'y'.repeat(900) })], 50, 1_000);
    expect(used).toHaveLength(1);
    expect(context).not.toBe('');
  });

  it('stops at the budget and reports only the passages that fit', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      passage({ linkId: `p${i}`, text: 'z'.repeat(300) }));
    const { used } = buildContext(many, 700, 1_000);
    expect(used.length).toBeGreaterThan(0);
    expect(used.length).toBeLessThan(10);
  });
});

describe('citedNumbers / citationsValid', () => {
  it('reads grouped and repeated citations once each, in order', () => {
    expect(citedNumbers('a [2] b [1][2] c [3]')).toEqual([2, 1, 3]);
    expect(citedNumbers('none here')).toEqual([]);
  });

  it('rejects an answer that cites a passage which does not exist', () => {
    // A reference on screen that leads nowhere is a model inventing a source.
    expect(citationsValid('Fees fell [7].', [passage(), passage()])).toBe(false);
    expect(citationsValid('Fees fell [0].', [passage()])).toBe(false);
  });

  it('rejects an answer that cites nothing at all', () => {
    // Worse than a bad citation: indistinguishable from general knowledge, which is the exact
    // thing this feature exists to make impossible.
    expect(citationsValid('Fees fell in October.', [passage()])).toBe(false);
  });

  it('accepts an answer whose every citation exists', () => {
    expect(citationsValid('Fees fell [1]. Volume rose [2].', [passage(), passage()])).toBe(true);
  });

  it('agrees with buildContext numbering on the same passages', () => {
    // The two halves of one promise, tested against each other rather than separately.
    const list = [passage({ linkId: 'a' }), passage({ linkId: 'b' }), passage({ linkId: 'c' })];
    const { used } = buildContext(list);
    expect(citationsValid(`x [${used.length}]`, used)).toBe(true);
    expect(citationsValid(`x [${used.length + 1}]`, used)).toBe(false);
  });
});
