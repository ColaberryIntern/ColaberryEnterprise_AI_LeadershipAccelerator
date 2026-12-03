import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { requesterNames } from '../board/boardPeople';
import { liveAudienceFilter } from './libraryAccess';
import { LibraryNotFound, LIBRARY_TYPES, type Audience, type CheckResult, type LibraryType, type ShareFile, type VersionStatus } from './libraryTypes';

/**
 * The Library's reads for the board (LB2.4, CC-20261201-hn2n; execution contract C8, C10, C18, T4; spec sections 5.7 and 7).
 *
 *   myShares       ONLY the person's own submissions, by their sign-in email (C18). Never another person's version. The
 *                  reason a share was sent back or rejected is shown to its sender here; nobody else reads it (a pulled
 *                  version's reason stays with the Library approver).
 *   withdrawShare  takes back the person's own share while it is waiting. Anyone else's share, or a missing one, is the
 *                  same 404. Withdrawing twice gives the same answer and records one event.
 *   listGlobal     50 items a page, each item's LIVE version only, with the audience filter INSIDE the query (C8):
 *                  nothing a person may not see is read, counted or named.
 *   readItem       one item's live version, with the same filter. Hidden and missing are the same LibraryNotFound.
 *
 * Responses carry ids, names and counts. A submitter's email is read only to look up their name, and is never returned.
 *
 * Refusals: `LibraryRefused` carries one error_class from LIBRARY_ERROR_CLASSES; the route turns it into an HTTP answer
 * (C10: never 401 or 403 after sign-in). Failure: database errors are thrown unchanged to the route, which logs only the
 * error class and SQL code; reads never write, and the one write (withdraw) is a single transaction.
 */

/** The fixed list of error classes a Library route may answer with (C10). Nothing else is ever sent. */
export const LIBRARY_ERROR_CLASSES = [
  'Invalid', 'TooLarge', 'ShareBlocked', 'NotFound', 'NotAllowed', 'OwnShare', 'IdentityUnclear', 'LibraryClosed',
  'IdempotencyConflict', 'NameTaken', 'NotWaiting', 'DailyLimit', 'LibraryUnavailable', 'LibraryBusy', 'LibraryFailed',
  // LB2.5 (C4): a decision whose sha256 is not the version's, or whose expected live version is no longer live.
  'ContentChanged', 'LiveVersionChanged',
  // LB4.1 (D11): an install report whose change number is already used by a different change id.
  'InstallConflict',
  // LB4.4 (M0 Q3 = B): a pull of a version that is not approved now (already pulled by another pull, or never approved).
  'NotPullable',
  // SYNAPSE Tool Standard gaps (2026-12-03, CC-20261201-hn2n): a share missing a required field (G1); a prompt name that
  // is not one line of 1 to 80 characters (G4); an update whose name is not its item's (G3); more than the per-minute
  // limit of Library requests (G7). A name clash at send (G2) reuses NameTaken.
  'FieldsMissing', 'NameInvalid', 'NameChanged', 'TooFast',
] as const;
export type LibraryErrorClass = (typeof LIBRARY_ERROR_CLASSES)[number];

/** A refusal the route answers with its own status (see boardLibraryRoutes.ts). `detail` holds ids, counts and rule codes only. */
export class LibraryRefused extends Error {
  constructor(public readonly errorClass: LibraryErrorClass, message: string, public readonly detail: Record<string, unknown> = {}) {
    super(message);
    this.name = 'LibraryRefused';
  }
}

export const PAGE_SIZE = 50;
export const MY_SHARES_LIMIT = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A malformed id is a missing id: the same 404, and no query runs. */
export const isLibraryId = (id: unknown): id is string => typeof id === 'string' && UUID.test(id);
const me = (email: string): string => String(email ?? '').trim().toLowerCase();
const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

type Db = typeof sequelize;
type NameLookup = (emails: readonly unknown[]) => Promise<(identity: unknown) => string | undefined>;
export interface ReadOptions { db?: Db; names?: NameLookup }

async function select<T extends object>(db: Db, sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  return db.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
}

// ---- My shares (C18) ----

export interface MyShare {
  id: string; itemId: string; type: LibraryType; name: string; status: VersionStatus; versionNumber: number | null;
  submittedAt: string | null; decidedAt: string | null;
  /** Why it was sent back or rejected: only for those two statuses, and only to the sender. */
  reason: string | null;
  check: CheckResult;
}
type MyShareRow = { id: string; item_id: string; type: LibraryType; name: string | null; status: VersionStatus; version_number: number | null;
  created_at: string; decided_at: string | null; decision_note: string | null; check_result: CheckResult };

// The name comes from the person's own envelope (their text), never from another person's item row.
export const MY_SHARES_SQL = `
  SELECT v.id, v.item_id, i.type, (v.envelope::jsonb ->> 'name') AS name, v.status, v.version_number, v.created_at, v.decided_at,
         v.decision_note, v.check_result
    FROM library_versions v JOIN library_items i ON i.id = v.item_id
   WHERE v.submitter_email = :me
   ORDER BY v.created_at DESC, v.id
   LIMIT ${MY_SHARES_LIMIT}`;

export async function myShares(email: string, opts: ReadOptions = {}): Promise<MyShare[]> {
  const rows = await select<MyShareRow>(opts.db || sequelize, MY_SHARES_SQL, { me: me(email) });
  return rows.map((r) => ({
    id: String(r.id), itemId: String(r.item_id), type: r.type, name: String(r.name ?? ''), status: r.status,
    versionNumber: r.version_number ?? null, submittedAt: iso(r.created_at), decidedAt: iso(r.decided_at),
    reason: r.status === 'sent_back' || r.status === 'rejected' ? (r.decision_note ?? null) : null,
    check: { blocked: Boolean(r.check_result?.blocked), findings: Array.isArray(r.check_result?.findings) ? r.check_result.findings : [] },
  }));
}

// ---- Withdraw (own, waiting) ----

export interface WithdrawResult { id: string; status: 'withdrawn'; replayed: boolean }

export async function withdrawShare(email: string, versionId: string, opts: ReadOptions = {}): Promise<WithdrawResult> {
  if (!isLibraryId(versionId)) throw new LibraryNotFound();
  const db = opts.db || sequelize;
  const submitter = me(email);
  return db.transaction(async (t) => {
    // Locks the row, so a withdrawal and a decision (LB2.5) at the same moment give one winner.
    const rows = await select<{ id: string; item_id: string; status: VersionStatus }>(db,
      'SELECT id, item_id, status FROM library_versions WHERE id::text = lower(:id) AND submitter_email = :me FOR UPDATE',
      { id: versionId, me: submitter }, t);
    const row = rows[0];
    if (!row) throw new LibraryNotFound();
    if (row.status === 'withdrawn') return { id: String(row.id), status: 'withdrawn' as const, replayed: true };
    if (row.status !== 'submitted') throw new LibraryRefused('NotWaiting', 'This share is no longer waiting, so it cannot be taken back.', { status: row.status });
    await db.query("UPDATE library_versions SET status = 'withdrawn' WHERE id = :id AND status = 'submitted'", { replacements: { id: row.id }, transaction: t });
    await db.query(
      "INSERT INTO library_events (kind, item_id, version_id, actor_email, detail) VALUES ('withdrawn', :itemId, :id, :me, CAST(:detail AS jsonb))",
      { replacements: { itemId: row.item_id, id: row.id, me: submitter, detail: JSON.stringify({ from: 'submitted' }) }, transaction: t });
    return { id: String(row.id), status: 'withdrawn' as const, replayed: false };
  });
}

// ---- Global (C8: the live version's own audience, inside the query) ----

export interface GlobalItem {
  id: string; type: LibraryType; name: string; description: string; versionId: string; versionNumber: number | null;
  audience: Audience; author: string | null; usedBy: number; mine: boolean; approvedAt: string | null;
}
export interface GlobalPage { items: GlobalItem[]; page: number; pageSize: number; total: number; pages: number }
type GlobalRow = { id: string; type: LibraryType; name: string; description: string | null; version_id: string; version_number: number | null;
  approved_audience: Audience; submitter_email: string; owner_email: string; used_by: string | number; decided_at: string | Date | null };

const typeClause = (type: LibraryType | null): string => (type ? ' AND i.type = :type' : '');

export function globalListSql(filterSql: string, type: LibraryType | null): { list: string; count: string } {
  const from = `FROM library_items i JOIN library_versions v ON v.id = i.live_version_id WHERE ${filterSql}${typeClause(type)}`;
  return {
    // Only the description is read from the envelope, inside the database, cut to 300 characters.
    list: `SELECT i.id, i.type, i.name, left(v.envelope::jsonb -> 'fields' ->> 'description', 300) AS description, v.id AS version_id,
                  v.version_number, v.approved_audience, v.submitter_email, i.owner_email, v.decided_at,
                  (SELECT count(DISTINCT n.person_email) FROM library_installs n WHERE n.item_id = i.id AND n.version_id IS NOT NULL) AS used_by
             ${from} ORDER BY lower(i.name), i.id LIMIT ${PAGE_SIZE} OFFSET :offset`,
    count: `SELECT count(*) AS n ${from}`,
  };
}

export async function listGlobal(viewer: { email: string; audiences: readonly Audience[] }, query: { type?: LibraryType | null; page?: number },
  opts: ReadOptions = {}): Promise<GlobalPage> {
  const db = opts.db || sequelize;
  const type = query.type && (LIBRARY_TYPES as readonly string[]).includes(query.type) ? query.type : null;
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const filter = liveAudienceFilter(viewer.audiences);
  const sql = globalListSql(filter.sql, type);
  const base = { ...filter.replacements, ...(type ? { type } : {}) };
  const counted = await select<{ n: string | number }>(db, sql.count, base);
  const total = Number(counted[0]?.n ?? 0);
  const rows = total > (page - 1) * PAGE_SIZE ? await select<GlobalRow>(db, sql.list, { ...base, offset: (page - 1) * PAGE_SIZE }) : [];
  const names = await (opts.names || requesterNames)(rows.map((r) => r.submitter_email));
  const viewerEmail = me(viewer.email);
  return {
    items: rows.map((r) => ({
      id: String(r.id), type: r.type, name: String(r.name), description: String(r.description ?? ''), versionId: String(r.version_id),
      versionNumber: r.version_number ?? null, audience: r.approved_audience, author: names(r.submitter_email) ?? null,
      usedBy: Number(r.used_by) || 0, mine: me(r.owner_email) === viewerEmail, approvedAt: iso(r.decided_at),
    })),
    page, pageSize: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

// ---- One item ----

export interface LibraryItemView {
  id: string; type: LibraryType; name: string; versionId: string; versionNumber: number | null; sha256: string; audience: Audience;
  author: string | null; usedBy: number; approvedAt: string | null; fields: Record<string, string>; files: ShareFile[];
}
type ItemRow = { id: string; type: LibraryType; name: string; version_id: string; version_number: number | null; sha256: string;
  approved_audience: Audience; submitter_email: string; envelope: string; used_by: string | number; decided_at: string | Date | null };

export function itemSql(filterSql: string): string {
  return `SELECT i.id, i.type, i.name, v.id AS version_id, v.version_number, v.sha256, v.approved_audience, v.submitter_email, v.envelope, v.decided_at,
                 (SELECT count(DISTINCT n.person_email) FROM library_installs n WHERE n.item_id = i.id AND n.version_id IS NOT NULL) AS used_by
            FROM library_items i JOIN library_versions v ON v.id = i.live_version_id
           WHERE i.id::text = lower(:id) AND ${filterSql}`;
}

export async function readItem(viewer: { audiences: readonly Audience[] }, id: string, opts: ReadOptions = {}): Promise<LibraryItemView> {
  if (!isLibraryId(id)) throw new LibraryNotFound();
  const filter = liveAudienceFilter(viewer.audiences);
  if (!filter.replacements.libraryAudiences) throw new LibraryNotFound(); // sees nothing: no query, the same 404
  const rows = await select<ItemRow>(opts.db || sequelize, itemSql(filter.sql), { ...filter.replacements, id });
  const r = rows[0];
  if (!r) throw new LibraryNotFound();
  const env = JSON.parse(r.envelope) as { fields?: Record<string, string>; files?: ShareFile[] };
  const names = await (opts.names || requesterNames)([r.submitter_email]);
  return {
    id: String(r.id), type: r.type, name: String(r.name), versionId: String(r.version_id), versionNumber: r.version_number ?? null,
    sha256: r.sha256, audience: r.approved_audience, author: names(r.submitter_email) ?? null, usedBy: Number(r.used_by) || 0, approvedAt: iso(r.decided_at),
    fields: env.fields || {}, files: (env.files || []).map((f) => ({ path: String(f.path), text: String(f.text) })),
  };
}
