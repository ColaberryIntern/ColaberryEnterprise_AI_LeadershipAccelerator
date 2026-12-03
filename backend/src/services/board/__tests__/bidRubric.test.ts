/** Bid rubric (2026-12-03): the one accepted shape, the upsert, and a read that never throws. */
import { BidRubricIn, loadRubric, rubricProblems, saveRubric } from '../bidRubric';
import debtbook from './fixtures/debtbookRubric.json';

const clone = () => JSON.parse(JSON.stringify(debtbook));

describe('BidRubricIn', () => {
  it('accepts the TxDOT DebtBook rubric Ali pointed to', () => {
    const r = BidRubricIn.safeParse(debtbook);
    expect(r.success).toBe(true);
    if (r.success) { expect(r.data.call).toBe('pass'); expect(r.data.gates[0].rows).toHaveLength(3); }
  });

  it('rejects unknown fields, a bad tone, no gates, no actions, and over-long text, naming where', () => {
    const extra = { ...clone(), price: 1 };
    expect(BidRubricIn.safeParse(extra).success).toBe(false);
    const tone = clone(); tone.gates[0].rows[1].tone = 'red';
    const bad = BidRubricIn.safeParse(tone);
    expect(bad.success).toBe(false);
    if (!bad.success) expect(rubricProblems(bad.error).join(' ')).toMatch(/gates\.0\.rows\.1\.tone/);
    expect(BidRubricIn.safeParse({ ...clone(), gates: [] }).success).toBe(false);
    expect(BidRubricIn.safeParse({ ...clone(), actions: [] }).success).toBe(false);
    expect(BidRubricIn.safeParse({ ...clone(), headline: 'x'.repeat(401) }).success).toBe(false);
    expect(BidRubricIn.safeParse({ ...clone(), headline: '   ' }).success).toBe(false);
    expect(BidRubricIn.safeParse({ ...clone(), call: 'maybe' }).success).toBe(false);
  });

  it('fills the optional parts with empty defaults', () => {
    const min = { call: 'bid', callLabel: 'Bid', headline: 'We can build it.', gates: [{ title: 'Gate 1', rows: [{ test: 't', result: 'YES', tone: 'pass', evidence: 'e' }] }],
      actions: ['Approve it.'], sources: 'The ZIP.' };
    const r = BidRubricIn.parse(min);
    expect(r).toMatchObject({ summary: '', aiNote: null, facts: [], hardStops: [], triggers: [], notRead: null });
    expect(r.gates[0].rows[0].quote).toBeNull();
  });
});

describe('saveRubric / loadRubric', () => {
  it('saves with an upsert (a newer rubric replaces the old one) and returns when it was written', async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const rows = (async (sql: string, r: Record<string, unknown>) => { calls.push([sql, r]); return [{ written_at: new Date('2026-12-03T12:00:00Z') }]; }) as any;
    const at = await saveRubric('bid-1', BidRubricIn.parse(debtbook), 'ali@colaberry.com', rows);
    expect(at).toBe('2026-12-03T12:00:00.000Z');
    expect(calls[0][0]).toMatch(/ON CONFLICT \(bid_id\) DO UPDATE/);
    expect(calls[0][1]).toMatchObject({ bidId: 'bid-1', by: 'ali@colaberry.com' });
    expect(JSON.parse(String(calls[0][1].rubric)).headline).toMatch(/^TxDOT is buying/);
  });

  it('reads a stored rubric back (JSON object or string), with who wrote it and when', async () => {
    const stored = BidRubricIn.parse(debtbook);
    for (const rubric of [stored, JSON.stringify(stored)]) {
      const rows = (async () => [{ rubric, written_by: 'ali@colaberry.com', written_at: new Date('2026-12-03T12:00:00Z') }]) as any;
      const r = await loadRubric('bid-1', rows);
      expect(r).toMatchObject({ call: 'pass', writtenBy: 'ali@colaberry.com', writtenAt: '2026-12-03T12:00:00.000Z' });
    }
  });

  it('gives null, never throws: none stored, a stored row that no longer validates, or a database error', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(await loadRubric('bid-1', (async () => []) as any)).toBeNull();
      expect(await loadRubric('bid-1', (async () => [{ rubric: { call: 'maybe' }, written_by: 'x', written_at: 'y' }]) as any)).toBeNull();
      expect(await loadRubric('bid-1', (async () => { throw Object.assign(new Error('relation does not exist'), { name: 'SequelizeDatabaseError' }); }) as any)).toBeNull();
      expect(warn.mock.calls.map((c) => JSON.parse(String(c[0])).event)).toEqual(['board_bid_rubric_invalid', 'board_bid_rubric_read_failed']);
    } finally { warn.mockRestore(); }
  });
});
