import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { sequelizePeopleQuery } from './libraryAccessService';
import { sha256Hex } from './libraryHash';
import { createLinkedPeople, type LinkedPeople } from './libraryPeople';
import { isLibraryId, LibraryRefused } from './libraryRead';
import { AUDIENCES, LibraryInvalid, LibraryNotFound, type Audience, type VersionStatus } from './libraryTypes';

/**
 * Deciding a share (LB2.5, CC-20261201-hn2n; spec sections 5.5, 5.6 and 7; execution contract C1, C4, C8, C9, C10, C15,
 * D1, T5, T6; M0 Q3 = B: only a Library approver decides shares, and nobody decides their own).
 *
 * ONE transaction, in this order:
 *   0  before any query: the input's shape (400 Invalid), and that the decider is a Library approver: on the board approver
 *      list AND on BOARD_LIBRARY_APPROVERS (409 NotAllowed, so Kes and everyone else are refused before anything is read)
 *   1  lock the item, then the version, always in that order (submitShare with an itemId and, later, pull lock the item first
 *      too, so two writers never wait on each other in opposite orders)
 *   2  the decider and the submitter, each through D1's linkedPeople INSIDE this transaction. Either result unclear: 409
 *      IdentityUnclear, nothing changes, and one structured alert names the side, the link and an internal id, never an
 *      email (C15). Their groups share any email: 409 OwnShare. A submitter with no links is a clear group of one.
 *   3  the status: a version that is no longer `submitted` is a replay of this decision (the same decision key, by the same
 *      decider, with the same content: the first result, and nothing is written) or 409 NotWaiting (two decisions at once:
 *      the one that waited sees the other's result). The same key with different content is 409 IdempotencyConflict.
 *   4  the sha256 the approver read (409 ContentChanged) and the live version they compared against (409
 *      LiveVersionChanged), C4
 *   5  approve: the item's name must not be listed by another item (409 NameTaken, C1); then the next version number, the
 *      approved audience the approver confirmed (C8: saved on the version, never changed by a trigger), the live version
 *      and one `approved` event. Send back (with a note) and reject (with a reason) set the status, the note and one event.
 *      The note is stored on the version only: its sender (my shares) and the Library approver (the tracker) read it.
 *
 * Failure: anything thrown rolls back everything this decision wrote. lock_timeout and statement_timeout cap every wait;
 * they surface as Postgres errors the route answers with 503 LibraryBusy. No retry here: the board retries with the SAME
 * decision key, which step 3 makes safe. Not handled: a decision on a pulled or withdrawn share (NotWaiting, by design).
 */

export const DECISIONS = ['approve', 'send_back', 'reject'] as const;
export type Decision = (typeof DECISIONS)[number];
const STATUS_OF: Record<Decision, VersionStatus> = { approve: 'approved', send_back: 'sent_back', reject: 'rejected' };
export const NOTE_MAX = 2000;
export const LOCK_TIMEOUT = '10s';
export const STATEMENT_TIMEOUT = '15s';
const KEY = /^[A-Za-z0-9._:-]{8,64}$/;
const SHA = /^[0-9a-f]{64}$/;

export interface DecideInput {
  decider: { email: string; isApprover: boolean };
  /** librarySettings().libraryApprovers: BOARD_LIBRARY_APPROVERS, or DEFAULT_TOOL_GRANT_APPROVERS when unset. */
  libraryApprovers: readonly string[];
  versionId: string;
  decision: Decision;
  /** One key per decision the board makes; a retry sends the same key (step 3). */
  decisionKey: string;
  /** The sha256 of the envelope the approver read (C4, C9). */
  sha256: string;
  /** The item's live version when the approver read the share, or null for a new item (C4). */
  expectedLiveVersionId: string | null;
  /** Approve only: the audience the approver confirmed (C8). */
  audience?: Audience | null;
  /** Send back (a note) and reject (a reason) only. */
  note?: string | null;
}

export interface DecideResult {
  versionId: string; itemId: string; status: VersionStatus; versionNumber: number | null; liveVersionId: string | null;
  audience: Audience | null; replayed: boolean;
}

export type DecideStep = 'item_locked' | 'version_locked' | 'identity_checked';
type Db = typeof sequelize;
export interface DecideOptions {
  db?: Db;
  /** Test hook: runs at each step, inside the transaction. */
  step?: (s: DecideStep) => void | Promise<void>;
  /** D1's lookup; defaults to linkedPeople on this database. */
  linkedPeople?: (email: string, transaction?: Transaction | null) => Promise<LinkedPeople>;
  log?: (line: string) => void;
  correlationId?: string;
}

const norm = (s: unknown): string => String(s ?? '').trim().toLowerCase();

/** Q3 = B: on the board approver list AND on the Library approver list. Pure. */
export function isLibraryApprover(who: { email: string; isApprover: boolean }, libraryApprovers: readonly string[]): boolean {
  return Boolean(who && who.isApprover) && libraryApprovers.map(norm).includes(norm(who.email));
}

/** What is wrong with this input, or '' (400 Invalid). Pure. */
export function invalidDecision(input: DecideInput): string {
  if (!input || !(DECISIONS as readonly string[]).includes(input.decision)) return 'decision is not valid';
  if (!KEY.test(String(input.decisionKey ?? ''))) return 'decision key is not valid';
  if (!SHA.test(String(input.sha256 ?? ''))) return 'sha256 is not valid';
  if (input.expectedLiveVersionId !== null && !isLibraryId(input.expectedLiveVersionId)) return 'expected live version is not valid';
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (input.decision === 'approve') {
    if (!(AUDIENCES as readonly string[]).includes(String(input.audience))) return 'approve needs the audience the approver confirmed';
    if (input.note !== undefined && input.note !== null) return 'approve takes no note';
  } else {
    if (input.audience !== undefined && input.audience !== null) return 'only approve takes an audience';
    if (!note) return input.decision === 'send_back' ? 'send back needs a note' : 'reject needs a reason';
    if (note.length > NOTE_MAX) return 'the note is too long';
  }
  return '';
}

/** The decision's content, so a retry with the same key can be told from a different decision with that key. */
export const fingerprint = (i: DecideInput): string =>
  sha256Hex(JSON.stringify([i.decision, i.sha256, i.expectedLiveVersionId ?? null, i.audience ?? null, typeof i.note === 'string' ? i.note.trim() : null]));

export const SQL = {
  head: 'SELECT item_id FROM library_versions WHERE id::text = lower(:id)',
  lockItem: 'SELECT id, type, name, live_version_id FROM library_items WHERE id = :itemId FOR UPDATE',
  lockVersion: `SELECT id, item_id, sha256, status, submitter_email, version_number, approved_audience
                  FROM library_versions WHERE id = :id FOR UPDATE`,
  prior: `SELECT kind, detail FROM library_events WHERE version_id = :id AND kind IN ('approved', 'sent_back', 'rejected')
           AND actor_email = :me AND detail ->> 'decisionKey' = :key LIMIT 1`,
  nameTaken: `SELECT id FROM library_items WHERE type = :type AND lower(name) = lower(:name) AND live_version_id IS NOT NULL AND id <> :itemId LIMIT 1`,
  nextNumber: 'SELECT COALESCE(max(version_number), 0) + 1 AS n FROM library_versions WHERE item_id = :itemId',
  approve: `UPDATE library_versions SET status = 'approved', approved_audience = :audience, version_number = :n, decided_by_email = :me,
              decided_at = NOW() WHERE id = :id AND status = 'submitted'`,
  makeLive: 'UPDATE library_items SET live_version_id = :id WHERE id = :itemId',
  close: `UPDATE library_versions SET status = :status, decision_note = :note, decided_by_email = :me, decided_at = NOW()
            WHERE id = :id AND status = 'submitted'`,
  event: `INSERT INTO library_events (kind, item_id, version_id, actor_email, detail) VALUES (:kind, :itemId, :id, :me, CAST(:detail AS jsonb))`,
};

type ItemRow = { id: string; type: string; name: string; live_version_id: string | null };
type VersionRow = { id: string; item_id: string; sha256: string; status: VersionStatus; submitter_email: string; version_number: number | null;
  approved_audience: Audience | null };

async function rows<T extends object>(db: Db, sql: string, replacements: Record<string, unknown>, t: Transaction): Promise<T[]> {
  return db.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
}

/** One structured alert for an unclear identity: the side, the reason, the link and an internal id. Never an email. */
function alertUnclear(side: 'decider' | 'submitter', linked: Extract<LinkedPeople, { clear: false }>, versionId: string, opts: DecideOptions): void {
  const d = linked.detail;
  // A stored id column can hold anything, even an address typed into it: an id with an @ is never logged.
  const recordId = d.recordId && !d.recordId.includes('@') ? d.recordId : null;
  (opts.log ?? ((l: string) => console.error(l)))(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend',
    event: 'library_decision_identity_unclear', correlation_id: opts.correlationId ?? null, outcome: 'failure', error_class: 'IdentityUnclear',
    context: { version_id: versionId, side, reason: linked.reason, link: d.link ?? null, record_kind: d.recordKind ?? null,
      record_id: recordId, sql_code: d.sqlCode ?? null } }));
}

const UNCLEAR_MESSAGE = 'Nothing was changed: the records for who shared this, or who is deciding, are unclear, so no one can decide it yet. '
  + 'Run libraryIdentityDiagnosis for this share; it names the record that needs a repair.';

/** Step 2 (C15, D1): both sides, inside the transaction. Throws IdentityUnclear or OwnShare. */
async function checkIdentity(deciderEmail: string, version: VersionRow, t: Transaction, lookup: NonNullable<DecideOptions['linkedPeople']>, opts: DecideOptions): Promise<void> {
  const decider = await lookup(deciderEmail, t);
  if (!decider.clear) { alertUnclear('decider', decider, version.id, opts); throw new LibraryRefused('IdentityUnclear', UNCLEAR_MESSAGE); }
  const submitter = await lookup(version.submitter_email, t);
  if (!submitter.clear) { alertUnclear('submitter', submitter, version.id, opts); throw new LibraryRefused('IdentityUnclear', UNCLEAR_MESSAGE); }
  const mine = new Set(decider.emails.map(norm));
  if (submitter.emails.some((e) => mine.has(norm(e)))) throw new LibraryRefused('OwnShare', 'You shared this (or one of your linked emails did), so someone else decides it.');
}

const result = (v: { id: string; item_id: string; status: VersionStatus; version_number: number | null; approved_audience: Audience | null },
  liveVersionId: string | null, replayed: boolean): DecideResult => ({
  versionId: String(v.id), itemId: String(v.item_id), status: v.status, versionNumber: v.version_number ?? null,
  liveVersionId: liveVersionId ? String(liveVersionId) : null, audience: v.approved_audience ?? null, replayed,
});

/** Step 3: the version was already decided. The same key and content is a replay; anything else is refused. */
async function replayOrRefuse(db: Db, input: DecideInput, me: string, version: VersionRow, item: ItemRow, t: Transaction): Promise<DecideResult> {
  const prior = (await rows<{ kind: string; detail: { fingerprint?: string } }>(db, SQL.prior, { id: version.id, me, key: input.decisionKey }, t))[0];
  if (!prior) throw new LibraryRefused('NotWaiting', 'This share is no longer waiting for a decision.', { status: version.status });
  if (prior.detail?.fingerprint !== fingerprint(input)) throw new LibraryRefused('IdempotencyConflict', 'This decision key was already used for a different decision.');
  return result(version, item.live_version_id, true);
}

async function approve(db: Db, input: DecideInput, me: string, version: VersionRow, item: ItemRow, t: Transaction): Promise<DecideResult> {
  const taken = await rows<{ id: string }>(db, SQL.nameTaken, { type: item.type, name: item.name, itemId: item.id }, t);
  if (taken[0]) throw new LibraryRefused('NameTaken', 'Another item in the Library already has this name. Send it back and ask for a new name.');
  const n = Number((await rows<{ n: string | number }>(db, SQL.nextNumber, { itemId: item.id }, t))[0]?.n ?? 1);
  const audience = input.audience as Audience;
  await db.query(SQL.approve, { replacements: { audience, n, me, id: version.id }, transaction: t });
  await db.query(SQL.makeLive, { replacements: { id: version.id, itemId: item.id }, transaction: t });
  await db.query(SQL.event, { replacements: { kind: 'approved', itemId: item.id, id: version.id, me, detail: JSON.stringify({
    decisionKey: input.decisionKey, fingerprint: fingerprint(input), audience, versionNumber: n, previousLiveVersionId: item.live_version_id ?? null,
    sha256: version.sha256 }) }, transaction: t });
  return result({ ...version, status: 'approved', version_number: n, approved_audience: audience }, version.id, false);
}

async function close(db: Db, input: DecideInput, me: string, version: VersionRow, item: ItemRow, t: Transaction): Promise<DecideResult> {
  const status = STATUS_OF[input.decision];
  const note = String(input.note).trim();
  await db.query(SQL.close, { replacements: { status, note, me, id: version.id }, transaction: t });
  await db.query(SQL.event, { replacements: { kind: status, itemId: item.id, id: version.id, me, detail: JSON.stringify({
    decisionKey: input.decisionKey, fingerprint: fingerprint(input), noteLength: note.length, sha256: version.sha256 }) }, transaction: t });
  return result({ ...version, status }, item.live_version_id, false);
}

type DriverError = { name?: string; parent?: { code?: string; constraint?: string }; original?: { code?: string; constraint?: string } };
const isListedNameClash = (err: unknown): boolean => {
  const e = (typeof err === 'object' && err !== null ? err : {}) as DriverError;
  return (e.parent?.code === '23505' || e.original?.code === '23505') && [e.parent?.constraint, e.original?.constraint].includes('library_items_listed_name');
};

export async function decideShare(input: DecideInput, opts: DecideOptions = {}): Promise<DecideResult> {
  const bad = invalidDecision(input);
  if (bad) throw new LibraryInvalid(bad);
  if (!isLibraryApprover(input.decider, input.libraryApprovers)) throw new LibraryRefused('NotAllowed', 'Only the Library approver decides shares.');
  if (!isLibraryId(input.versionId)) throw new LibraryNotFound();
  const db = opts.db || sequelize;
  const lookup = opts.linkedPeople ?? createLinkedPeople(sequelizePeopleQuery(db));
  const me = norm(input.decider.email);
  try {
    return await db.transaction(async (t) => {
      await db.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`, { transaction: t });
      await db.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`, { transaction: t });
      const head = (await rows<{ item_id: string }>(db, SQL.head, { id: input.versionId }, t))[0];
      if (!head) throw new LibraryNotFound();
      const item = (await rows<ItemRow>(db, SQL.lockItem, { itemId: head.item_id }, t))[0];
      if (!item) throw new LibraryNotFound();
      if (opts.step) await opts.step('item_locked');
      const version = (await rows<VersionRow>(db, SQL.lockVersion, { id: input.versionId.toLowerCase() }, t))[0];
      if (!version) throw new LibraryNotFound();
      if (opts.step) await opts.step('version_locked');
      await checkIdentity(me, version, t, lookup, opts);
      if (opts.step) await opts.step('identity_checked');
      if (version.status !== 'submitted') return replayOrRefuse(db, input, me, version, item, t);
      if (version.sha256 !== input.sha256) throw new LibraryRefused('ContentChanged', 'This share is not the content you read. Open it again.');
      if ((item.live_version_id ?? null) !== (input.expectedLiveVersionId ? input.expectedLiveVersionId.toLowerCase() : null)) {
        throw new LibraryRefused('LiveVersionChanged', 'Another version of this item went live while you were reading. Open it again to compare.');
      }
      return input.decision === 'approve' ? approve(db, input, me, version, item, t) : close(db, input, me, version, item, t);
    });
  } catch (err) {
    // The unique index is the backstop for C1 when two items with one name are approved at the same moment.
    if (isListedNameClash(err)) throw new LibraryRefused('NameTaken', 'Another item in the Library already has this name. Send it back and ask for a new name.');
    throw err;
  }
}
