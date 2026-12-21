import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../../config/database';
import type { SnapshotItem, SnapshotRow, SnapshotTotals } from './coverageWatchTypes';

/**
 * The coverage watch's two tables. Both are created here, lazily, on first use, rather than by a
 * boot call in server.ts: a boot call would shift the line number of every timer below it, and the
 * committed timer scan records those line numbers.
 *
 *  - fleet_coverage_snapshots: one row per gap per Central day, plus one `run` marker row per day.
 *    PRIMARY KEY (snapshot_date, item_kind, item_key) makes a second snapshot on the same day a no-op.
 *    The marker and the items are written in one transaction, so a day is either fully recorded or absent.
 *  - fleet_coverage_weekly_sends: one row per Monday. Inserting it is the claim that lets exactly one of
 *    the scheduler instances send that week's email; it is deleted again if the send fails.
 *
 * Every statement is CREATE ... IF NOT EXISTS: no DROP, no ALTER, no type change.
 */
const DDL = [
  `CREATE TABLE IF NOT EXISTS fleet_coverage_snapshots (
     snapshot_date DATE NOT NULL,
     item_kind TEXT NOT NULL,
     item_key TEXT NOT NULL,
     label TEXT,
     location TEXT,
     schedule TEXT,
     detail JSONB,
     recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (snapshot_date, item_kind, item_key)
   )`,
  `CREATE TABLE IF NOT EXISTS fleet_coverage_weekly_sends (
     week_of DATE PRIMARY KEY,
     recipient TEXT NOT NULL,
     claimed_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
];

let ready: Promise<void> | null = null;

export function ensureCoverageWatchSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => { for (const sql of DDL) await sequelize.query(sql); })();
    // A failed create must not be remembered as done; the next call tries again.
    ready.catch(() => { ready = null; });
  }
  return ready;
}

/**
 * Record one day. Returns false when that day was already recorded (a rerun, or another scheduler
 * instance got there first), in which case nothing is written.
 */
export async function writeSnapshot(date: string, items: SnapshotItem[], totals: SnapshotTotals): Promise<boolean> {
  await ensureCoverageWatchSchema();
  return sequelize.transaction(async (transaction: Transaction) => {
    const marker = await sequelize.query(
      `INSERT INTO fleet_coverage_snapshots (snapshot_date, item_kind, item_key, detail)
       VALUES (:date, 'run', 'run', CAST(:detail AS jsonb))
       ON CONFLICT DO NOTHING RETURNING item_key`,
      { replacements: { date, detail: JSON.stringify(totals) }, type: QueryTypes.SELECT, transaction },
    );
    if (marker.length === 0) return false;
    for (const i of items) {
      await sequelize.query(
        `INSERT INTO fleet_coverage_snapshots (snapshot_date, item_kind, item_key, label, location, schedule)
         VALUES (:date, :kind, :key, :label, :location, :schedule)
         ON CONFLICT DO NOTHING`,
        { replacements: { date, kind: i.kind, key: i.key, label: i.label, location: i.location, schedule: i.schedule }, transaction },
      );
    }
    return true;
  });
}

/** True when a snapshot for this Central date exists. */
export async function hasSnapshot(date: string): Promise<boolean> {
  await ensureCoverageWatchSchema();
  const rows = await sequelize.query(
    "SELECT 1 FROM fleet_coverage_snapshots WHERE snapshot_date = :date AND item_kind = 'run' LIMIT 1",
    { replacements: { date }, type: QueryTypes.SELECT },
  );
  return rows.length > 0;
}

/**
 * Everything diffSince needs for a given `since`: every run marker (one small row a day), and item rows
 * from the last recorded day before `since` onward. Older item rows cannot change the answer: a gap's
 * streak only has to reach a day before `since` to be ruled "not new".
 */
export async function readHistory(since: string): Promise<{ rows: SnapshotRow[]; totalsByDate: Map<string, SnapshotTotals> }> {
  await ensureCoverageWatchSchema();
  const runs = await sequelize.query<{ snapshot_date: string; detail: SnapshotTotals | null }>(
    `SELECT to_char(snapshot_date, 'YYYY-MM-DD') AS snapshot_date, detail
       FROM fleet_coverage_snapshots WHERE item_kind = 'run' ORDER BY snapshot_date`,
    { type: QueryTypes.SELECT },
  );
  const before = runs.filter((r) => r.snapshot_date < since).pop()?.snapshot_date ?? since;
  const items = await sequelize.query<SnapshotRow>(
    `SELECT to_char(snapshot_date, 'YYYY-MM-DD') AS snapshot_date, item_kind, item_key, label, location, schedule
       FROM fleet_coverage_snapshots WHERE item_kind <> 'run' AND snapshot_date >= :before`,
    { replacements: { before }, type: QueryTypes.SELECT },
  );
  const totalsByDate = new Map<string, SnapshotTotals>();
  const rows: SnapshotRow[] = [];
  for (const r of runs) {
    if (r.detail) totalsByDate.set(r.snapshot_date, r.detail);
    rows.push({ snapshot_date: r.snapshot_date, item_kind: 'run', item_key: 'run', label: null, location: null, schedule: null });
  }
  return { rows: rows.concat(items), totalsByDate };
}

/** True for the one caller that may send this week's email. */
export async function claimWeeklySend(weekOf: string, recipient: string): Promise<boolean> {
  await ensureCoverageWatchSchema();
  const rows = await sequelize.query(
    'INSERT INTO fleet_coverage_weekly_sends (week_of, recipient) VALUES (:weekOf, :recipient) ON CONFLICT DO NOTHING RETURNING week_of',
    { replacements: { weekOf, recipient }, type: QueryTypes.SELECT },
  );
  return rows.length > 0;
}

/** Give the claim back after a failed send, so a rerun the same week can try again. */
export async function releaseWeeklySend(weekOf: string): Promise<void> {
  await sequelize.query('DELETE FROM fleet_coverage_weekly_sends WHERE week_of = :weekOf', { replacements: { weekOf } });
}
