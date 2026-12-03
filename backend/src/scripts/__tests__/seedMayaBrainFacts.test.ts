/**
 * RND-12: the four authored AI facts, and the seeding rules around them.
 *
 * The load-bearing assertion is the first one: every fact shipped in the diff must clear the
 * REAL approval gate. A fact that cannot be approved is a draft nobody can ever use, and the
 * place to find that out is here rather than on Ali's review queue. The rest covers the paths
 * a second run takes: skip what is already on the shelf, refuse what is unsourced, and store
 * nothing at all without --apply. No database and no model is touched; the query is a stub.
 */
import { seedMayaBrainFacts, SEED_FACTS } from '../seedMayaBrainFacts';
import { approvalProblems, type BrainItem, type Query } from '../../services/mayaBrain/mayaBrainItems';

function row(over: Partial<BrainItem> = {}): BrainItem {
  return {
    id: 'c0000000-0000-4000-8000-000000000001', kind: 'ai_fact', title: 'A fact', body: 'Something true.',
    source_url: 'https://example.org/p', source_label: 'Example', virality: null, signal_id: null,
    status: 'draft', test_build_status: 'pending', test_build_notes: null, approved_by: null,
    approved_at: null, expires_at: null, ...over,
  } as BrainItem;
}

/** Answers the SELECT with `existing`, and any INSERT with a stored row. Records every call. */
function stubQuery(existing: BrainItem[]): Query & jest.Mock {
  return jest.fn(async (sql: string) => {
    if (/^\s*INSERT/i.test(sql)) return [row({ id: 'c0000000-0000-4000-8000-0000000000ff' })];
    return existing;
  }) as any;
}

const inserts = (q: jest.Mock): number => q.mock.calls.filter(([sql]) => /^\s*INSERT/i.test(sql)).length;

describe('the four authored facts', () => {
  it('every shipped fact clears the real approval gate, so none is an un-approvable draft', () => {
    expect(SEED_FACTS).toHaveLength(4);
    for (const f of SEED_FACTS) {
      const problems = approvalProblems({
        kind: 'ai_fact', title: f.title, body: f.body, source_url: f.source_url,
        source_label: f.source_label, status: 'draft', test_build_status: 'pending',
      } as any);
      expect({ title: f.title, problems }).toEqual({ title: f.title, problems: [] });
    }
  });

  it('every fact records the sentence on the source page that carries its number', () => {
    for (const f of SEED_FACTS) {
      expect(f.verified.length).toBeGreaterThan(40);
      expect(f.verified).toMatch(/2026-12-03/);
      expect(f.source_url).toMatch(/^https:\/\//);
    }
  });
});

describe('seedMayaBrainFacts', () => {
  it('a dry run judges every fact and stores nothing', async () => {
    const q = stubQuery([]);
    const out = await seedMayaBrainFacts({ query: q });
    expect(out.map((o) => o.result)).toEqual(['would_store', 'would_store', 'would_store', 'would_store']);
    expect(inserts(q)).toBe(0);
  });

  it('with --apply it stores the new facts as drafts', async () => {
    const q = stubQuery([]);
    const out = await seedMayaBrainFacts({ apply: true, query: q });
    expect(out.every((o) => o.result === 'stored')).toBe(true);
    expect(inserts(q)).toBe(4);
  });

  it('a second run re-inserts nothing, matching on title whatever the case or status', async () => {
    const already = SEED_FACTS.map((f, i) => row({
      id: `c0000000-0000-4000-8000-00000000000${i}`,
      title: f.title.toUpperCase(),
      status: i === 0 ? 'retired' : 'approved',
    }));
    const q = stubQuery(already);
    const out = await seedMayaBrainFacts({ apply: true, query: q });
    expect(out.every((o) => o.result === 'already_on_shelf')).toBe(true);
    expect(inserts(q)).toBe(0);
  });

  it('refuses an unsourced fact instead of storing a draft that can never be approved', async () => {
    const q = stubQuery([]);
    const out = await seedMayaBrainFacts({
      apply: true,
      query: q,
      facts: [{
        title: 'Something plausible about AI',
        body: 'A sentence that sounds true and cites nothing at all.',
        source_url: '', source_label: '', verified: 'nowhere',
      }],
    });
    expect(out[0].result).toBe('refused');
    expect(out[0].problems.join(' ')).toMatch(/source/i);
    expect(inserts(q)).toBe(0);
  });
});
