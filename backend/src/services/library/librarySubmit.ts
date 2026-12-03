import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { liveAudienceFilter } from './libraryAccess';
import { checkShare } from './libraryCheck';
import { buildEnvelope, sha256Hex } from './libraryHash';
import { LibraryRefused } from './libraryRead';
import { assertShareContract } from './libraryShareContract';
import { submitShare } from './libraryStore';
import { LibraryConflict, LibraryNotFound, type Audience, type CheckResult, type ShareInput, type SubmitShareResult } from './libraryTypes';

/**
 * Submitting a share from the board (LB2.4, CC-20261201-hn2n; spec sections 5.4 and 7; execution contract C5, C9, T13, T14).
 *
 * Order, all in ONE transaction that holds a per-person database lock (pg_advisory_xact_lock on the sign-in email):
 *   1  the server's own safety check (checkShare), whatever the board says it found. A blocked share is refused before
 *      the database is touched, and the refusal names files, lines and rule codes only.
 *   1b the share contract (libraryShareContract.ts): the fields the board requires, and a prompt name of one line and 1 to 80
 *      characters. 400 FieldsMissing / NameInvalid, before the database is touched.
 *   2  the lock: two shares from one person never interleave, so the limit holds when six are sent at once.
 *   3  the idempotency key, BEFORE the limit: a retry of an accepted share returns the first result and never uses up the
 *      limit. The same key with different content (any form field, even with the same files) is 409 (C9).
 *   4  the daily limit: DAILY_SHARE_LIMIT shares per person per Central (America/Chicago) day. The day is computed in that
 *      zone, so it is 23 or 25 hours long on daylight-saving days.
 *   5  an `itemId` (C5) must name an item the person can see (its live version's audience, or their own item). Anything
 *      else is the normal 404, the same as a missing item. An update must carry that item's exact name (G3: 409
 *      NameChanged). A new item's name must not be listed by another person's item this person can see (G2: 409
 *      NameTaken at send; approval still checks every item, C1).
 *   6  the insert, through libraryStore.submitShare (LB2.1), run as a SAVEPOINT inside this transaction.
 *
 * Failure: anything thrown rolls back everything this request wrote. Waiting for the lock is capped by lock_timeout and
 * every statement by statement_timeout; both surface as Postgres errors the route answers with 503 LibraryBusy. No retry
 * here: the board retries with the SAME key, which is safe by step 3.
 * Known limit: the day window uses this server's clock when the count runs; the row's created_at is the transaction's
 * start. They differ by at most the lock wait (lock_timeout), which matters only within seconds of Central midnight.
 */

export const DAILY_SHARE_LIMIT = 5;
export const LIBRARY_TIME_ZONE = 'America/Chicago';
export const LOCK_TIMEOUT = '10s';
export const STATEMENT_TIMEOUT = '15s';

const dayParts = new Intl.DateTimeFormat('en-US', { timeZone: LIBRARY_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function central(d: Date): { y: number; m: number; d: number; h: number; min: number } {
  const p = Object.fromEntries(dayParts.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute) };
}
/** The instant of local midnight on that Central date. Chicago is UTC-5 or UTC-6, and changes clocks at 2 AM, never midnight. */
function centralMidnight(y: number, m: number, d: number): Date {
  for (const offset of [5, 6]) {
    const t = new Date(Date.UTC(y, m - 1, d, offset));
    const p = central(t);
    if (p.y === y && p.m === m && p.d === d && p.h === 0 && p.min === 0) return t;
  }
  throw new Error('centralDay: no local midnight found');
}
/** The Central day that holds `now`: [start, end). Pure. */
export function centralDay(now: Date): { start: Date; end: Date } {
  const p = central(now);
  const next = new Date(Date.UTC(p.y, p.m - 1, p.d + 1));
  return { start: centralMidnight(p.y, p.m, p.d), end: centralMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()) };
}

export interface SubmitRequest {
  /** The signed-in board email. */
  email: string;
  /** What this person may see now (libraryAccessFor). Used only for an itemId (C5). */
  audiences: readonly Audience[];
  idempotencyKey: string;
  itemId?: string | null;
  share: ShareInput;
}
export interface SubmitOutcome extends SubmitShareResult { check: CheckResult; sharesToday: number; resetsAt: string }

type Db = typeof sequelize;
export interface SubmitOptions { db?: Db; now?: () => Date; limit?: number }

/**
 * libraryStore.submitShare opens its own transaction. This adapter runs it as a SAVEPOINT inside ours (Sequelize v6 nests
 * a transaction given `transaction`), and sends its other queries through ours, so the lock, the key check, the limit and
 * the insert are one unit. The cast is the only way to hand submitShare a Db-shaped object; it implements the two
 * methods submitShare calls (query, transaction).
 */
export function inTransaction(db: Db, outer: Transaction): Db {
  const query = db.query.bind(db) as (sql: string, options?: Record<string, unknown>) => Promise<unknown>;
  const bound = {
    query: (sql: string, options: Record<string, unknown> = {}) => query(sql, { ...options, transaction: options.transaction ?? outer }),
    transaction: <T>(work: (t: Transaction) => Promise<T>) => db.transaction({ transaction: outer }, work),
  };
  return bound as unknown as Db;
}

async function rows<T extends object>(db: Db, sql: string, replacements: Record<string, unknown>, t: Transaction): Promise<T[]> {
  return db.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
}

export const KEY_SQL = 'SELECT id, item_id, sha256, status FROM library_versions WHERE submitter_email = :me AND idempotency_key = :key';
export const COUNT_SQL = 'SELECT count(*) AS n FROM library_versions WHERE submitter_email = :me AND created_at >= :start AND created_at < :end';
export const visibleSql = (filterSql: string): string =>
  `SELECT i.id, i.name FROM library_items i LEFT JOIN library_versions v ON v.id = i.live_version_id
    WHERE i.id::text = lower(:itemId) AND (i.owner_email = :me OR ${filterSql})`;
/**
 * Tool-standard G2: a LISTED item of the same type and name (case ignored) that someone else owns AND this person can see.
 * The audience filter is the same one the visibility query uses (C8): an item the sharer cannot see is never confirmed to
 * exist; approval still refuses that clash (C1). The sharer's own item is not a clash (the store attaches the share to it).
 */
export const clashSql = (filterSql: string): string =>
  `SELECT i.id FROM library_items i JOIN library_versions v ON v.id = i.live_version_id
    WHERE i.type = :type AND lower(i.name) = lower(:name) AND i.owner_email <> :me AND ${filterSql} LIMIT 1`;
export const NAME_TAKEN = 'Another item in the Library already has this name. Rename yours, then send it again.';
export const NAME_CHANGED = "An update keeps its item's name. To use a new name, share it as a new item.";

/** How many shares this person has sent in the Central day that holds `now`, and when that day ends (GET /library/me). */
export async function sharesToday(rawEmail: string, opts: SubmitOptions = {}): Promise<{ count: number; resetsAt: string }> {
  const db = opts.db || sequelize;
  const day = centralDay((opts.now || (() => new Date()))());
  const found = await db.query<{ n: string | number }>(COUNT_SQL,
    { replacements: { me: String(rawEmail ?? '').trim().toLowerCase(), start: day.start, end: day.end }, type: QueryTypes.SELECT });
  return { count: Number(found[0]?.n ?? 0), resetsAt: day.end.toISOString() };
}

export async function submitLibraryShare(req: SubmitRequest, opts: SubmitOptions = {}): Promise<SubmitOutcome> {
  const db = opts.db || sequelize;
  const limit = opts.limit ?? DAILY_SHARE_LIMIT;
  const email = String(req.email ?? '').trim().toLowerCase();
  const share: ShareInput = { ...req.share, name: String(req.share.name ?? '').trim() };
  // 1. The server's own check, on exactly what would be stored. The board's result is never read.
  const check = checkShare(share);
  if (check.blocked) throw new LibraryRefused('ShareBlocked', 'The safety check found something that cannot be shared.', { findings: check.findings });
  // 1b. The share contract (tool-standard G1, G4): the board's required fields, and one measure for a prompt's name.
  // Pure and before the transaction, so a refusal touches nothing and uses none of the daily limit.
  assertShareContract(share);
  const sha = sha256Hex(buildEnvelope(share));

  return db.transaction(async (t) => {
    await db.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`, { transaction: t });
    await db.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`, { transaction: t });
    // 2. One person at a time.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended(:lockKey, 0))', { replacements: { lockKey: `library_submit:${email}` }, transaction: t });
    const day = centralDay((opts.now || (() => new Date()))());
    const resetsAt = day.end.toISOString();
    // 3. The key, before the limit.
    const first = (await rows<{ id: string; item_id: string; sha256: string; status: SubmitShareResult['status'] }>(db, KEY_SQL,
      { me: email, key: req.idempotencyKey }, t))[0];
    if (first && first.sha256 !== sha) throw new LibraryConflict('IdempotencyConflict', 'This key was already used for a different share.');
    // 4. The daily limit. A replay is answered with the count, and the limit is never applied to it.
    const used = Number((await rows<{ n: string | number }>(db, COUNT_SQL, { me: email, start: day.start, end: day.end }, t))[0]?.n ?? 0);
    if (first) {
      return { itemId: String(first.item_id), versionId: String(first.id), sha256: first.sha256, status: first.status, replayed: true, check, sharesToday: used, resetsAt };
    }
    if (used >= limit) throw new LibraryRefused('DailyLimit', `You can share ${limit} items a day. Try again tomorrow.`, { limit, resetsAt });
    // 5. A new version of an item this person can see (C5), under that item's own name (G3). A new item's name must not
    // be one another person's listed item already uses, among the items this person can see (G2).
    const filter = liveAudienceFilter(req.audiences);
    if (req.itemId) {
      const seen = await rows<{ id: string; name: string }>(db, visibleSql(filter.sql), { ...filter.replacements, itemId: req.itemId, me: email }, t);
      if (!seen[0]) throw new LibraryNotFound();
      if (share.name !== String(seen[0].name)) throw new LibraryRefused('NameChanged', NAME_CHANGED);
    } else {
      const clash = await rows<{ id: string }>(db, clashSql(filter.sql), { ...filter.replacements, type: share.type, name: share.name, me: email }, t);
      if (clash[0]) throw new LibraryRefused('NameTaken', NAME_TAKEN);
    }
    // 6. The insert, in this transaction.
    const saved = await submitShare({ submitterEmail: email, idempotencyKey: req.idempotencyKey, itemId: req.itemId ?? null, share, checkResult: check },
      { db: inTransaction(db, t) });
    return { ...saved, check, sharesToday: used + 1, resetsAt };
  });
}
