import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { liveAudienceFilter } from './libraryAccess';
import { sha256Hex } from './libraryHash';
import { isLibraryId, LibraryRefused } from './libraryRead';
import { LibraryInvalid, LibraryNotFound, type Audience, type LibraryType } from './libraryTypes';

/**
 * Add to mine on the server (LB4.1, CC-20261201-hn2n; execution contract C2, C8, C10, C12, D11, D12 rule 1, T11, T13).
 *
 *   downloadVersion  one item's LIVE, approved version that this person may see now (the audience filter is inside the
 *                    query, C8), with its exact envelope and sha256, and only when it is the version the board asked for.
 *                    The grant (person, version, device; C12) is saved and committed BEFORE any content is returned. The
 *                    version row is read FOR SHARE, so a pull waits until the grant is saved, and a version pulled before
 *                    the read is never returned (D12 rule 1). Another download of the same version uses the same grant.
 *   reportState      what is installed now on one device (D11): up to 100 changes, oldest first. In one transaction it
 *                    locks the person, item and device row (creating it if needed), skips change ids already recorded,
 *                    saves one event per new change, and moves the row only for a number higher than its own, so a late
 *                    report never replaces a newer one. A number already used by a DIFFERENT change id refuses the whole
 *                    group (409 InstallConflict) with only the row's highest number. A version with no grant for this
 *                    person and device is recorded as none, and the event keeps no version id. An item the person never
 *                    downloaded to this device (missing, hidden or never granted) gets the same success and saves nothing.
 *                    Access and pulls are not checked: neither blocks a report, and a report never returns content.
 *   pullStatus       for up to 100 version ids: 'pulled' or 'not_pulled' for each one with a grant for this person AND
 *                    device; every other id is 'unknown', exactly as if it did not exist.
 *   pullReplacements LB4.4: for those pulled versions, the item's live version now, only if this person may see it (C8)
 *
 * Emails are the sign-in email, trimmed and lower-cased. Nothing here logs; the routes log ids and counts only.
 * Failure: database errors are thrown unchanged to the route (which answers 503 or 500 and logs only the class and SQL
 * code). Every write is inside one transaction, so a failure saves nothing. Retries are the board's (D11: at the next check).
 */

export const DEVICE_ID = /^[A-Za-z0-9_-]{16,64}$/;
export const MAX_CHANGES = 100;
export const MAX_STATUS_IDS = 100;

type Db = typeof sequelize;
export interface InstallOptions { db?: Db }
const me = (email: string): string => String(email ?? '').trim().toLowerCase();
async function select<T extends object>(db: Db, sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  return db.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
}

// ---- (a) One approved version ----

export function downloadSql(filterSql: string): string {
  return `SELECT i.id, i.type, i.name, v.id AS version_id, v.version_number, v.sha256, v.envelope, v.status, v.approved_audience
            FROM library_items i JOIN library_versions v ON v.id = i.live_version_id
           WHERE i.id::text = lower(:id) AND ${filterSql}
           FOR SHARE OF v`;
}
export const GRANT_SQL = `INSERT INTO library_grants (person_email, version_id, device_id) VALUES (:me, :versionId, :device)
  ON CONFLICT (person_email, version_id, device_id) DO NOTHING`;

export interface DownloadInput { email: string; audiences: readonly Audience[]; itemId: string; versionId: string; deviceId: string }
export interface DownloadResult { itemId: string; versionId: string; versionNumber: number | null; type: LibraryType; name: string; sha256: string; envelope: string }
type DownloadRow = { id: string; type: LibraryType; name: string; version_id: string; version_number: number | null; sha256: string; envelope: string;
  status: string; approved_audience: Audience | null };

export async function downloadVersion(input: DownloadInput, opts: InstallOptions = {}): Promise<DownloadResult> {
  if (!DEVICE_ID.test(String(input.deviceId))) throw new LibraryInvalid('device id');
  if (!isLibraryId(input.itemId) || !isLibraryId(input.versionId)) throw new LibraryNotFound();
  const filter = liveAudienceFilter(input.audiences);
  if (!filter.replacements.libraryAudiences) throw new LibraryNotFound(); // sees nothing: no query, the same 404
  const db = opts.db || sequelize;
  return db.transaction(async (t) => {
    const r = (await select<DownloadRow>(db, downloadSql(filter.sql), { ...filter.replacements, id: input.itemId }, t))[0];
    // The filter already demands an approved live version in an allowed audience; this repeats it in code (T4, T11).
    if (!r || r.status !== 'approved' || !r.approved_audience || !input.audiences.includes(r.approved_audience)) throw new LibraryNotFound();
    if (String(r.version_id).toLowerCase() !== input.versionId.toLowerCase()) {
      throw new LibraryRefused('LiveVersionChanged', 'Another version of this item is in Global now. Read it again before adding it.');
    }
    // The database's CHECK rule ties sha256 to the envelope; a mismatch here means the row cannot be trusted, so nothing is sent.
    if (sha256Hex(r.envelope) !== r.sha256) throw Object.assign(new Error('library version hash mismatch'), { name: 'LibraryHashMismatch' });
    await db.query(GRANT_SQL, { replacements: { me: me(input.email), versionId: r.version_id, device: input.deviceId }, transaction: t });
    return { itemId: String(r.id), versionId: String(r.version_id), versionNumber: r.version_number ?? null, type: r.type, name: String(r.name),
      sha256: r.sha256, envelope: r.envelope };
  }); // committed here: the grant is saved before the route sends any content (C12)
}

// ---- (b) What is installed now (D11) ----

export interface InstallChange { changeId: string; number: number; versionId: string | null }
export interface StateInput { email: string; itemId: string; deviceId: string; changes: readonly InstallChange[] }
export interface StateResult { received: number }

/** An item counts for this person and device only once a version of it was granted to them there (C12). */
export const KNOWN_ITEM_SQL = `SELECT i.id FROM library_items i
  WHERE i.id::text = lower(:item) AND EXISTS (SELECT 1 FROM library_grants g JOIN library_versions v ON v.id = g.version_id
    WHERE v.item_id = i.id AND g.person_email = :me AND g.device_id = :device)`;
export const ENSURE_ROW_SQL = `INSERT INTO library_installs (person_email, item_id, device_id) VALUES (:me, :item, :device)
  ON CONFLICT (person_email, item_id, device_id) DO NOTHING`;
export const LOCK_ROW_SQL = 'SELECT id, last_change_number FROM library_installs WHERE person_email = :me AND item_id = :item AND device_id = :device FOR UPDATE';
export const SEEN_SQL = `SELECT change_id::text AS change_id, change_number FROM library_events
  WHERE kind = 'install_change' AND person_email = :me AND item_id = :item AND device_id = :device
    AND (change_id::text IN (:ids) OR change_number IN (:numbers))`;
export const GRANTED_SQL = `SELECT g.version_id::text AS version_id FROM library_grants g JOIN library_versions v ON v.id = g.version_id
  WHERE g.person_email = :me AND g.device_id = :device AND v.item_id = :item AND g.version_id::text IN (:versions)`;
export const EVENT_SQL = `INSERT INTO library_events (kind, item_id, version_id, person_email, device_id, change_id, change_number, detail)
  VALUES ('install_change', :item, :versionId, :me, :device, :changeId, :number, CAST(:detail AS jsonb))`;
export const MOVE_ROW_SQL = 'UPDATE library_installs SET version_id = :versionId, last_change_number = :number, updated_at = NOW() WHERE id = :id';

/** Pure: a group the server can take, or why not (400). Numbers go up in the order sent; ids and numbers are unique. */
export function changesProblem(changes: readonly InstallChange[]): string {
  if (!Array.isArray(changes) || changes.length > MAX_CHANGES) return 'too many changes';
  const ids = new Set<string>();
  let last = 0;
  for (const c of changes) {
    if (!c || !isLibraryId(c.changeId) || !Number.isInteger(c.number) || c.number < 1) return 'malformed change';
    if (c.versionId !== null && !isLibraryId(c.versionId)) return 'malformed version id';
    if (c.number <= last) return 'numbers must go up';
    if (ids.has(c.changeId.toLowerCase())) return 'repeated change id';
    ids.add(c.changeId.toLowerCase()); last = c.number;
  }
  return '';
}

/** Pure: which changes are new, or the conflict that refuses the whole group (a number used by another change id). */
export function planChanges(changes: readonly InstallChange[], seen: ReadonlyArray<{ change_id: string; change_number: number }>):
  { conflict: boolean; fresh: InstallChange[] } {
  const byId = new Set(seen.map((s) => String(s.change_id).toLowerCase()));
  const byNumber = new Map(seen.map((s) => [Number(s.change_number), String(s.change_id).toLowerCase()]));
  const fresh: InstallChange[] = [];
  for (const c of changes) {
    const id = c.changeId.toLowerCase();
    if (byId.has(id)) continue; // already recorded: a repeated report changes nothing
    const holder = byNumber.get(c.number);
    if (holder !== undefined && holder !== id) return { conflict: true, fresh: [] };
    fresh.push(c);
  }
  return { conflict: false, fresh };
}

export async function reportState(input: StateInput, opts: InstallOptions = {}): Promise<StateResult> {
  if (!DEVICE_ID.test(String(input.deviceId))) throw new LibraryInvalid('device id');
  const problem = changesProblem(input.changes);
  if (problem) throw new LibraryInvalid(problem);
  const received = input.changes.length;
  if (!received || !isLibraryId(input.itemId)) return { received };
  const db = opts.db || sequelize;
  const base = { me: me(input.email), item: input.itemId.toLowerCase(), device: input.deviceId };
  return db.transaction(async (t) => {
    // Missing, hidden or never granted to this person and device: the same success, and nothing is saved (D11).
    if (!(await select<{ id: string }>(db, KNOWN_ITEM_SQL, base, t)).length) return { received };
    await db.query(ENSURE_ROW_SQL, { replacements: base, transaction: t });
    const row = (await select<{ id: string; last_change_number: number }>(db, LOCK_ROW_SQL, base, t))[0];
    if (!row) throw new Error('library install row missing after insert');
    const seen = await select<{ change_id: string; change_number: number }>(db, SEEN_SQL,
      { ...base, ids: input.changes.map((c) => c.changeId.toLowerCase()), numbers: input.changes.map((c) => c.number) }, t);
    const plan = planChanges(input.changes, seen);
    if (plan.conflict) {
      throw new LibraryRefused('InstallConflict', 'This report reuses a change number the server already has.', { lastChangeNumber: Number(row.last_change_number) || 0 });
    }
    const versions = plan.fresh.map((c) => c.versionId).filter((v): v is string => !!v).map((v) => v.toLowerCase());
    const granted = new Set(versions.length
      ? (await select<{ version_id: string }>(db, GRANTED_SQL, { ...base, versions }, t)).map((g) => String(g.version_id).toLowerCase()) : []);
    let top: { number: number; versionId: string | null } | null = null;
    for (const c of plan.fresh) {
      const v = c.versionId && granted.has(c.versionId.toLowerCase()) ? c.versionId.toLowerCase() : null; // no grant: recorded as none (C12)
      await db.query(EVENT_SQL, { replacements: { ...base, versionId: v, changeId: c.changeId.toLowerCase(), number: c.number,
        detail: JSON.stringify({ state: v ? 'version' : 'none' }) }, transaction: t });
      if (!top || c.number > top.number) top = { number: c.number, versionId: v };
    }
    if (top && top.number > Number(row.last_change_number)) {
      await db.query(MOVE_ROW_SQL, { replacements: { id: row.id, versionId: top.versionId, number: top.number }, transaction: t });
    }
    return { received };
  });
}

// ---- (c) Pull status (D11) ----

export type PullState = 'pulled' | 'not_pulled' | 'unknown';
export const STATUS_SQL = `SELECT g.version_id::text AS version_id, v.status FROM library_grants g JOIN library_versions v ON v.id = g.version_id
  WHERE g.person_email = :me AND g.device_id = :device AND g.version_id::text IN (:versions)`;

export async function pullStatus(input: { email: string; deviceId: string; versionIds: readonly string[] }, opts: InstallOptions = {}): Promise<Record<string, PullState>> {
  if (!DEVICE_ID.test(String(input.deviceId))) throw new LibraryInvalid('device id');
  if (input.versionIds.length > MAX_STATUS_IDS) throw new LibraryInvalid('too many versions');
  const out: Record<string, PullState> = {};
  for (const id of input.versionIds) out[String(id).toLowerCase()] = 'unknown';
  const ids = Object.keys(out).filter(isLibraryId);
  if (!ids.length) return out;
  const rows = await select<{ version_id: string; status: string }>(opts.db || sequelize, STATUS_SQL, { me: me(input.email), device: input.deviceId, versions: ids });
  for (const r of rows) {
    const id = String(r.version_id).toLowerCase();
    if (id in out) out[id] = r.status === 'pulled' ? 'pulled' : 'not_pulled';
  }
  return out;
}

// ---- (d) The replacement for a pulled version (LB4.4, D11; C8 and D2) ----

export interface Replacement { versionId: string; versionNumber: number | null }

/** The item's live version, for pulled versions only, through the SAME audience filter as every list and read (C8). */
export function replacementSql(filterSql: string): string {
  return `SELECT pv.id::text AS pulled_id, v.id::text AS version_id, v.version_number
            FROM library_versions pv JOIN library_items i ON i.id = pv.item_id JOIN library_versions v ON v.id = i.live_version_id
           WHERE pv.id::text IN (:pulled) AND pv.status = 'pulled' AND ${filterSql}`;
}

/**
 * For the pulled versions pullStatus already answered for this person and device (so only versions granted to them),
 * the version live in their item now, ONLY when they may see it now (`audiences` from libraryAccessFor: empty when they
 * may not use the Library, so nothing is named). A version they may not see is left out, exactly as if there were none.
 * Never content: an id and a number.
 */
export async function pullReplacements(pulledIds: readonly string[], audiences: readonly Audience[], opts: InstallOptions = {}): Promise<Record<string, Replacement>> {
  const ids = pulledIds.map((x) => String(x).toLowerCase()).filter(isLibraryId).slice(0, MAX_STATUS_IDS);
  const filter = liveAudienceFilter(audiences);
  if (!ids.length || !filter.replacements.libraryAudiences) return {};
  const rows = await select<{ pulled_id: string; version_id: string; version_number: number | null }>(opts.db || sequelize, replacementSql(filter.sql),
    { ...filter.replacements, pulled: ids });
  const out: Record<string, Replacement> = {};
  for (const r of rows) out[String(r.pulled_id).toLowerCase()] = { versionId: String(r.version_id).toLowerCase(), versionNumber: r.version_number ?? null };
  return out;
}
