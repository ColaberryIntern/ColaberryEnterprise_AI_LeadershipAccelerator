import {
  BACKFILL_GROUP_SECONDS, HAND_MARKED_SCANNER_IDS, planBursts, runScannerBackfill,
  type BackfillCandidate, type BackfillDb, type InTransaction,
} from '../scannerBackfill';
import { formatBackfill } from '../../../scripts/backfillConnectScannerSessions';

/**
 * The scanner backfill's rule (planBursts) and its run (dry run vs apply vs rerun) against an in-memory table that
 * keeps the SQL's guards: candidates are non-internal sessions that did nothing; marks only turn is_scanner on; the
 * hand-marked move needs is_internal and zero events. The real SQL runs in cardPerformance.integration.test.ts.
 */
const CARD = 'src-card';
const SIG = 'src-sig';
const LI = 'src-li';
const T0 = new Date('2026-12-20T15:00:00.000Z').getTime();
const at = (s: number) => new Date(T0 + s * 1000);
const cand = (id: string, source: string, s: number, is_scanner = false): BackfillCandidate => ({ id, field_lead_source_id: source, slug: source, created_at: at(s), is_scanner });

describe('planBursts', () => {
  it('2+ distinct sources within 5s of the first is a burst; every session in it is marked', () => {
    const g = planBursts([cand('b', CARD, 1), cand('a', SIG, 0), cand('c', LI, 4)]);
    expect(g).toHaveLength(1);
    expect(g[0].to_mark).toEqual(['a', 'b', 'c']);
    expect(g[0].started_at).toEqual(at(0));
  });
  it('the same source repeated is not a burst', () => {
    expect(planBursts([cand('a', CARD, 0), cand('b', CARD, 1), cand('c', CARD, 2)])).toEqual([]);
  });
  it(`the edge is inclusive at ${BACKFILL_GROUP_SECONDS}s; one second later starts a new group`, () => {
    expect(planBursts([cand('a', CARD, 0), cand('b', SIG, BACKFILL_GROUP_SECONDS)])).toHaveLength(1);
    expect(planBursts([cand('a', CARD, 0), cand('b', SIG, BACKFILL_GROUP_SECONDS + 1)])).toEqual([]);
  });
  it('a group is anchored on its first session, so a slow chain does not grow into one group', () => {
    const g = planBursts([cand('a', CARD, 0), cand('b', SIG, 4), cand('c', LI, 8), cand('d', CARD, 12)]);
    expect(g.map((x) => x.to_mark)).toEqual([['a', 'b'], ['c', 'd']]);
  });
  it('already-marked sessions count toward the burst but are not marked again', () => {
    const g = planBursts([cand('a', CARD, 0, true), cand('b', SIG, 1)]);
    expect(g[0].to_mark).toEqual(['b']);
  });
  it('no candidates, no groups', () => expect(planBursts([])).toEqual([]));
});

interface Row { id: string; source: string; created_at: Date; is_internal: boolean; is_scanner: boolean; events: number; answered: boolean }

/** An in-memory table plus an InTransaction that copies it and keeps the copy only on apply. */
function world(seed: Row[]) {
  let rows = seed.map((r) => ({ ...r }));
  const inTransaction: InTransaction = async (apply, fn) => {
    const working = rows.map((r) => ({ ...r }));
    const db: BackfillDb = {
      async moveHandMarked(ids) {
        const hit = working.filter((r) => ids.includes(r.id) && r.is_internal && r.events === 0);
        hit.forEach((r) => { r.is_internal = false; r.is_scanner = true; });
        return hit.map((r) => r.id);
      },
      async candidates() {
        return working.filter((r) => !r.is_internal && !r.answered && r.events === 0)
          .map((r) => ({ id: r.id, field_lead_source_id: r.source, slug: r.source, created_at: r.created_at, is_scanner: r.is_scanner }));
      },
      async markScanner(ids) {
        const hit = working.filter((r) => ids.includes(r.id) && !r.is_scanner && !r.is_internal);
        hit.forEach((r) => { r.is_scanner = true; });
        return hit.map((r) => r.id);
      },
    };
    const out = await fn(db);
    if (apply) rows = working;
    return out;
  };
  return { inTransaction, rows: () => rows };
}

const r = (id: string, source: string, s: number, over: Partial<Row> = {}): Row => ({
  id, source, created_at: at(s), is_internal: false, is_scanner: false, events: 0, answered: false, ...over,
});

function seed(): Row[] {
  const [h1, h2, h3, h4] = HAND_MARKED_SCANNER_IDS;
  return [
    r('burst-sig', SIG, 0), r('burst-card', CARD, 1), r('burst-li', LI, 2),
    r('person', CARD, 3, { events: 2 }), // tapped: never a candidate, even inside a burst window
    r('answered', SIG, 3, { answered: true }),
    r('alone', CARD, 600),
    r(h1, SIG, 1200, { is_internal: true }), r(h2, CARD, 1200, { is_internal: true }),
    r(h3, LI, 1201, { is_internal: true }),
    r(h4, CARD, 1300, { is_internal: true, events: 1 }), // tapped since: stays internal
    r('ours', SIG, 2000, { is_internal: true }), r('ours-2', CARD, 2001, { is_internal: true }), // not hand-marked: untouched
  ];
}

describe('runScannerBackfill', () => {
  it('dry run reports exactly what apply writes, and writes nothing', async () => {
    const w = world(seed());
    const before = JSON.stringify(w.rows());
    const dry = await runScannerBackfill(false, w.inTransaction);
    expect(JSON.stringify(w.rows())).toBe(before);
    const [h1, h2, h3] = HAND_MARKED_SCANNER_IDS;
    const sorted = (a: string[]) => [...a].sort();
    expect(sorted(dry.moved)).toEqual(sorted([h1, h2, h3]));
    expect(sorted(dry.marked)).toEqual(['burst-card', 'burst-li', 'burst-sig']);
    const applied = await runScannerBackfill(true, w.inTransaction);
    expect(applied.moved).toEqual(dry.moved);
    expect(applied.marked).toEqual(dry.marked);
  });

  it('apply: bursts marked, three hand-marked moved, the tapped one and our own visits untouched', async () => {
    const w = world(seed());
    await runScannerBackfill(true, w.inTransaction);
    const by = new Map(w.rows().map((x) => [x.id, x]));
    for (const id of ['burst-sig', 'burst-card', 'burst-li']) expect(by.get(id)).toMatchObject({ is_scanner: true, is_internal: false });
    for (const id of ['person', 'answered', 'alone']) expect(by.get(id)?.is_scanner).toBe(false);
    for (const id of HAND_MARKED_SCANNER_IDS.slice(0, 3)) expect(by.get(id)).toMatchObject({ is_internal: false, is_scanner: true });
    expect(by.get(HAND_MARKED_SCANNER_IDS[3])).toMatchObject({ is_internal: true, is_scanner: false });
    for (const id of ['ours', 'ours-2']) expect(by.get(id)).toMatchObject({ is_internal: true, is_scanner: false });
  });

  it('a second apply marks 0 and moves 0 (idempotent), with the same end state', async () => {
    const w = world(seed());
    await runScannerBackfill(true, w.inTransaction);
    const after = JSON.stringify(w.rows());
    const again = await runScannerBackfill(true, w.inTransaction);
    expect([again.moved.length, again.marked.length]).toEqual([0, 0]);
    expect(JSON.stringify(w.rows())).toBe(after);
  });

  it('an empty table is a clean no-op', async () => {
    const res = await runScannerBackfill(true, world([]).inTransaction);
    expect(res).toMatchObject({ moved: [], groups: [], marked: [] });
  });

  it('a failing statement propagates (the runner rolls back) and nothing is kept', async () => {
    const w = world(seed());
    const before = JSON.stringify(w.rows());
    const failing: InTransaction = (apply, fn) => w.inTransaction(apply, (db) => fn({ ...db, markScanner: async () => { throw new Error('statement timeout'); } }));
    await expect(runScannerBackfill(true, failing)).rejects.toThrow('statement timeout');
    expect(JSON.stringify(w.rows())).toBe(before);
  });

  it('the printout names the mode, the counts, and marks already-flagged sessions with *', async () => {
    const out = formatBackfill(await runScannerBackfill(false, world(seed()).inTransaction));
    expect(out).toContain('DRY RUN, rolled back');
    expect(out).toContain('Sessions that would be marked scanner: 3');
    expect(out).toContain('3 sessions, 3 new: src-sig, src-card, src-li');
    expect(out).toContain('3 sessions, 0 new: src-card*, src-sig*, src-li*');
  });
});
