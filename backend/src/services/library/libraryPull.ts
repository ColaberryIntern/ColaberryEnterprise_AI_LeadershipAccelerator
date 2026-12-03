import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { sequelizePeopleQuery } from './libraryAccessService';
import { isLibraryApprover, LOCK_TIMEOUT, NOTE_MAX, STATEMENT_TIMEOUT } from './libraryDecide';
import { sha256Hex } from './libraryHash';
import { createLinkedPeople, type LinkedPeople } from './libraryPeople';
import { isLibraryId, LibraryRefused } from './libraryRead';
import { LibraryInvalid, LibraryNotFound, type Audience, type VersionStatus } from './libraryTypes';

/**
 * Pulling a bad version (LB4.4, CC-20261201-hn2n; execution contract C8, C16, D1, D2, D11, D12 rule 1, T11; M0 Q3 = B:
 * only a Library approver pulls).
 *
 * ONE transaction, in the same lock order as approval (libraryDecide.ts), so a pull and a decision never wait on each
 * other in opposite orders:
 *   0  before any query: the input's shape (400 Invalid: a reason is required, with the exact sha256 the approver read)
 *      and that the puller is a Library approver (409 NotAllowed, so Kes, employees and interns are refused before any read)
 *   1  lock the item, then the version (FOR UPDATE)
 *   2  the status: a version that is already pulled is a replay of THIS pull (the same pull key, by the same approver, with
 *      the same hash and reason: the first result, nothing is written) or 409 NotPullable (two pulls at once: the one
 *      that waited sees the other's result). The same key with a different hash or reason is 409 IdempotencyConflict.
 *      Anything not approved (waiting, sent back, rejected, withdrawn) is 409 NotPullable.
 *   3  the sha256 must be the version's (409 ContentChanged)
 *   4  the version becomes `pulled` (pulled_at, and the reason on the version, which only the Library approver reads)
 *   5  only when the pulled version was the LIVE one: the newest EARLIER approved version (by version number; a pulled
 *      version is never used) goes live, if C16 and D2 allow it, with its OWN approved audience (C8: nothing is copied
 *      from the pulled version). D2: D1's lookup of the puller runs in a SAVEPOINT (a nested transaction) that is always
 *      rolled back, because it only reads; a real SQL error inside it therefore never aborts the pull. The earlier
 *      version goes live only when the lookup is clear AND neither version's submitter is in the puller's group (C16:
 *      pulling your own version never makes another one live). Otherwise nothing is live.
 *   6  one `pulled` event, with the key, a fingerprint, the hash, the outcome and the reason's LENGTH (never its text)
 *
 * Failure: anything thrown rolls back everything this pull wrote. A lost connection saves nothing (the route answers
 * 503 and the board says the pull failed; the approver presses Pull again, with the same key). lock_timeout and
 * statement_timeout cap every wait; they surface as Postgres errors the route answers with 503 LibraryBusy.
 * Not handled here: deleting anything on anyone's computer (D12 rule 3: copies stay, with a warning). Pulling cannot be
 * undone on the same version: to bring content back, it is shared again as a new version.
 */

export const PULL_OUTCOMES = ['restored', 'not_live', 'no_earlier', 'own_version', 'own_replacement', 'lookup_unclear'] as const;
export type PullOutcome = (typeof PULL_OUTCOMES)[number];
const KEY = /^[A-Za-z0-9._:-]{8,64}$/;
const SHA = /^[0-9a-f]{64}$/;

export interface PullInput {
  puller: { email: string; isApprover: boolean };
  /** librarySettings().libraryApprovers (M0 Q3 = B). */
  libraryApprovers: readonly string[];
  versionId: string;
  /** One key per pull the board makes; a retry sends the same key (step 2). */
  pullKey: string;
  /** The sha256 of the version the approver read: they pull exactly what they saw. */
  sha256: string;
  /** Why it is pulled (required, at most NOTE_MAX characters). */
  reason: string;
}

export interface PullResult {
  versionId: string; itemId: string; status: 'pulled'; liveVersionId: string | null;
  replacement: { versionId: string; versionNumber: number | null; audience: Audience | null } | null;
  outcome: PullOutcome; replayed: boolean;
}

export type PullStep = 'item_locked' | 'version_locked' | 'pulled';
type Db = typeof sequelize;
export interface PullOptions {
  db?: Db;
  /** Test hook: runs at each step, inside the transaction. */
  step?: (s: PullStep) => void | Promise<void>;
  /** D1's lookup; defaults to linkedPeople on this database. It is given the SAVEPOINT's transaction. */
  linkedPeople?: (email: string, transaction?: Transaction | null) => Promise<LinkedPeople>;
  log?: (line: string) => void;
  correlationId?: string;
}

const norm = (s: unknown): string => String(s ?? '').trim().toLowerCase();

/** What is wrong with this input, or '' (400 Invalid). Pure. */
export function invalidPull(input: PullInput): string {
  if (!input || !KEY.test(String(input.pullKey ?? ''))) return 'pull key is not valid';
  if (!SHA.test(String(input.sha256 ?? ''))) return 'sha256 is not valid';
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason) return 'a pull needs a reason';
  if (reason.length > NOTE_MAX) return 'the reason is too long';
  return '';
}

/** The pull's content, so a retry with the same key can be told from a different pull with that key. */
export const pullFingerprint = (i: PullInput): string => sha256Hex(JSON.stringify(['pull', i.sha256, String(i.reason).trim()]));

export const PULL_SQL = {
  head: 'SELECT item_id FROM library_versions WHERE id::text = lower(:id)',
  lockItem: 'SELECT id, live_version_id FROM library_items WHERE id = :itemId FOR UPDATE',
  lockVersion: `SELECT id, item_id, sha256, status, submitter_email, version_number, approved_audience
                  FROM library_versions WHERE id = :id FOR UPDATE`,
  prior: `SELECT detail FROM library_events WHERE version_id = :id AND kind = 'pulled' AND actor_email = :me
           AND detail ->> 'pullKey' = :key LIMIT 1`,
  pull: `UPDATE library_versions SET status = 'pulled', pulled_at = NOW(), decision_note = :reason
           WHERE id = :id AND status = 'approved'`,
  // The newest EARLIER approved version: never a pulled one (status), never the pulled one itself (the number).
  earlier: `SELECT id, submitter_email, version_number, approved_audience FROM library_versions
              WHERE item_id = :itemId AND status = 'approved' AND version_number < :n
              ORDER BY version_number DESC LIMIT 1 FOR UPDATE`,
  setLive: 'UPDATE library_items SET live_version_id = :live WHERE id = :itemId',
  event: `INSERT INTO library_events (kind, item_id, version_id, actor_email, detail) VALUES ('pulled', :itemId, :id, :me, CAST(:detail AS jsonb))`,
};

type ItemRow = { id: string; live_version_id: string | null };
type VersionRow = { id: string; item_id: string; sha256: string; status: VersionStatus; submitter_email: string; version_number: number | null;
  approved_audience: Audience | null };
type EarlierRow = { id: string; submitter_email: string; version_number: number | null; approved_audience: Audience | null };
type Decided = { live: string | null; replacement: PullResult['replacement']; outcome: PullOutcome };

async function rows<T extends object>(db: Db, sql: string, replacements: Record<string, unknown>, t: Transaction): Promise<T[]> {
  return db.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
}

/** Carries the lookup's answer out of its savepoint, so the savepoint is always rolled back (it only reads). */
class LookupAnswer { constructor(public readonly linked: LinkedPeople) {} }

/**
 * D2: the puller's linked group, from a savepoint that is always rolled back. A thrown error (a real SQL error, or one
 * the lookup reports as query_failed) leaves the outer transaction usable, and gives `clear: false`.
 */
async function groupInSavepoint(db: Db, me: string, t: Transaction, lookup: NonNullable<PullOptions['linkedPeople']>): Promise<LinkedPeople> {
  try {
    await db.transaction({ transaction: t }, async (sp) => { throw new LookupAnswer(await lookup(me, sp)); });
  } catch (err) {
    if (err instanceof LookupAnswer) return err.linked;
    const e = (typeof err === 'object' && err !== null ? err : {}) as { parent?: { code?: string }; original?: { code?: string } };
    return { clear: false, reason: 'query_failed', detail: { link: 'pull_savepoint', sqlCode: String(e.parent?.code ?? e.original?.code ?? 'unknown').slice(0, 8) } };
  }
  return { clear: false, reason: 'query_failed', detail: { link: 'pull_savepoint' } }; // the callback always throws; never reached
}

/** One structured alert when the lookup is unclear during a pull: the reason, link and an internal id. Never an email. */
function alertUnclear(linked: Extract<LinkedPeople, { clear: false }>, versionId: string, opts: PullOptions): void {
  const d = linked.detail;
  const recordId = d.recordId && !d.recordId.includes('@') ? d.recordId : null;
  (opts.log ?? ((l: string) => console.warn(l)))(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
    event: 'library_pull_identity_unclear', correlation_id: opts.correlationId ?? null, outcome: 'partial', error_class: 'IdentityUnclear',
    context: { version_id: versionId, reason: linked.reason, link: d.link ?? null, record_kind: d.recordKind ?? null, record_id: recordId, sql_code: d.sqlCode ?? null } }));
}

/** Step 5: what goes live after the pull (C8, C16, D2). Writes the item's live version. */
async function replace(db: Db, me: string, item: ItemRow, version: VersionRow, t: Transaction, opts: PullOptions): Promise<Decided> {
  const wasLive = norm(item.live_version_id) === norm(version.id);
  if (!wasLive) return { live: item.live_version_id ? String(item.live_version_id) : null, replacement: null, outcome: 'not_live' };
  const none = async (outcome: PullOutcome): Promise<Decided> => {
    await db.query(PULL_SQL.setLive, { replacements: { live: null, itemId: item.id }, transaction: t });
    return { live: null, replacement: null, outcome };
  };
  const earlier = Number.isInteger(version.version_number)
    ? (await rows<EarlierRow>(db, PULL_SQL.earlier, { itemId: item.id, n: version.version_number }, t))[0] : undefined;
  if (!earlier) return none('no_earlier');
  const lookup = opts.linkedPeople ?? createLinkedPeople(sequelizePeopleQuery(db));
  const group = await groupInSavepoint(db, me, t, lookup);
  if (!group.clear) { alertUnclear(group, version.id, opts); return none('lookup_unclear'); }
  const mine = new Set(group.emails.map(norm));
  if (mine.has(norm(version.submitter_email))) return none('own_version'); // C16
  if (mine.has(norm(earlier.submitter_email))) return none('own_replacement'); // D2: neither version may be the puller's
  await db.query(PULL_SQL.setLive, { replacements: { live: earlier.id, itemId: item.id }, transaction: t });
  return { live: String(earlier.id), outcome: 'restored',
    replacement: { versionId: String(earlier.id), versionNumber: earlier.version_number ?? null, audience: earlier.approved_audience ?? null } };
}

/** Step 2: the version is already pulled. The same key and content is a replay; anything else is refused. */
async function replayOrRefuse(db: Db, input: PullInput, me: string, version: VersionRow, item: ItemRow, t: Transaction): Promise<PullResult> {
  type Detail = { fingerprint?: string; outcome?: PullOutcome; replacement?: PullResult['replacement'] };
  const prior = (await rows<{ detail: Detail }>(db, PULL_SQL.prior, { id: version.id, me, key: input.pullKey }, t))[0];
  if (!prior) throw new LibraryRefused('NotPullable', 'This version is not approved and live now, so it cannot be pulled. It may already be pulled.', { status: version.status });
  if (prior.detail?.fingerprint !== pullFingerprint(input)) throw new LibraryRefused('IdempotencyConflict', 'This pull key was already used for a different pull.');
  return { versionId: String(version.id), itemId: String(item.id), status: 'pulled', liveVersionId: item.live_version_id ? String(item.live_version_id) : null,
    replacement: prior.detail.replacement ?? null, outcome: prior.detail.outcome ?? 'not_live', replayed: true };
}

export async function pullVersion(input: PullInput, opts: PullOptions = {}): Promise<PullResult> {
  const bad = invalidPull(input);
  if (bad) throw new LibraryInvalid(bad);
  if (!isLibraryApprover(input.puller, input.libraryApprovers)) throw new LibraryRefused('NotAllowed', 'Only the Library approver pulls a version.');
  if (!isLibraryId(input.versionId)) throw new LibraryNotFound();
  const db = opts.db || sequelize;
  const me = norm(input.puller.email);
  const reason = input.reason.trim();
  return db.transaction(async (t) => {
    await db.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`, { transaction: t });
    await db.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`, { transaction: t });
    const head = (await rows<{ item_id: string }>(db, PULL_SQL.head, { id: input.versionId }, t))[0];
    if (!head) throw new LibraryNotFound();
    const item = (await rows<ItemRow>(db, PULL_SQL.lockItem, { itemId: head.item_id }, t))[0];
    if (!item) throw new LibraryNotFound();
    if (opts.step) await opts.step('item_locked');
    const version = (await rows<VersionRow>(db, PULL_SQL.lockVersion, { id: input.versionId.toLowerCase() }, t))[0];
    if (!version) throw new LibraryNotFound();
    if (opts.step) await opts.step('version_locked');
    if (version.status === 'pulled') return replayOrRefuse(db, input, me, version, item, t);
    if (version.status !== 'approved') throw new LibraryRefused('NotPullable', 'Only an approved version can be pulled.', { status: version.status });
    if (version.sha256 !== input.sha256) throw new LibraryRefused('ContentChanged', 'This is not the version you read. Open it again.');
    await db.query(PULL_SQL.pull, { replacements: { id: version.id, reason }, transaction: t });
    if (opts.step) await opts.step('pulled');
    const d = await replace(db, me, item, version, t, opts);
    await db.query(PULL_SQL.event, { replacements: { itemId: item.id, id: version.id, me, detail: JSON.stringify({
      pullKey: input.pullKey, fingerprint: pullFingerprint(input), sha256: version.sha256, reasonLength: reason.length, outcome: d.outcome,
      previousLiveVersionId: item.live_version_id ?? null, replacement: d.replacement }) }, transaction: t });
    return { versionId: String(version.id), itemId: String(item.id), status: 'pulled', liveVersionId: d.live, replacement: d.replacement, outcome: d.outcome, replayed: false };
  });
}
