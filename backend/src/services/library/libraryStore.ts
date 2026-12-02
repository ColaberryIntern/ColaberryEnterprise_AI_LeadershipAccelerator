import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { buildEnvelope, sha256Hex } from './libraryHash';
import { LIBRARY_TYPES, LibraryConflict, LibraryInvalid, LibraryNotFound, type SubmitShareInput, type SubmitShareResult, type VersionRow, type VersionStatus } from './libraryTypes';

/**
 * The Library's typed store (LB2.1, CC-20261201-hn2n). Reads and the one write LB2.1 needs: a share, its version and its
 * record, saved together or not at all.
 *
 *   - The envelope (C9) is built here from the share and stored EXACTLY as hashed; the database also checks that the
 *     sha256 is the sha256 of the stored text, and a trigger refuses any later change to it (ensureLibrarySchema.ts).
 *   - Idempotency: one key per submitter. The same key with the same content returns the first result; with different
 *     content it is a 409 IdempotencyConflict and nothing is saved. Two submissions at the same moment with one key give one
 *     row (the unique index decides) and the loser is answered from it.
 *   - An item is one per owner, type and name, ignoring case: a second share with the same name is a new version of it.
 *   - There is no function here that changes a submitted version's content: decisions (LB2.5) change only status fields.
 *   - Malformed input is a LibraryInvalid (400) before the database is touched; a blocked share is never saved.
 * Failure: any error inside the transaction rolls back everything it wrote; the error goes to the caller, classified.
 */

const EMAIL = /^[^@\s]+@[^@\s]+$/;
const KEY = /^[A-Za-z0-9._:-]{8,64}$/;
type Step = 'item' | 'version' | 'event';
type Options = { db?: typeof sequelize; step?: (s: Step) => void | Promise<void> };

function invalid(input: SubmitShareInput): string {
  if (!input || !EMAIL.test(String(input.submitterEmail || ''))) return 'submitter email is not valid';
  if (!KEY.test(String(input.idempotencyKey || ''))) return 'idempotency key is not valid';
  const s = input.share;
  if (!s || !(LIBRARY_TYPES as readonly string[]).includes(s.type)) return 'type is not valid';
  const name = String(s.name || '').trim();
  if (!name || name.length > 80) return 'name is not valid';
  if (!s.fields || typeof s.fields !== 'object' || Array.isArray(s.fields) || Object.values(s.fields).some((v) => typeof v !== 'string')) return 'fields are not valid';
  if (!Array.isArray(s.files) || s.files.some((f) => !f || typeof f.path !== 'string' || typeof f.text !== 'string')) return 'files are not valid';
  if (!input.checkResult || typeof input.checkResult.blocked !== 'boolean' || !Array.isArray(input.checkResult.findings)) return 'check result is not valid';
  if (input.checkResult.blocked) return 'a blocked share is never saved';
  return '';
}

type DriverError = { name?: string; message?: string; parent?: { code?: string; constraint?: string; detail?: string }; original?: { code?: string; constraint?: string } };
/** A unique-index violation on this index, however Sequelize wraps it (the code and the index name are on parent or original). */
function isUnique(err: unknown, index: string): boolean {
  const e = (typeof err === 'object' && err !== null ? err : {}) as DriverError;
  return (e.name === 'SequelizeUniqueConstraintError' || e.parent?.code === '23505' || e.original?.code === '23505')
    && JSON.stringify([e.parent?.constraint, e.original?.constraint, e.parent?.detail, e.message]).includes(index);
}

type KeyRow = { id: string; item_id: string; sha256: string; status: VersionStatus };
async function byKey(db: typeof sequelize, submitter: string, key: string, t?: Transaction): Promise<KeyRow | null> {
  const rows = await db.query<KeyRow>(
    'SELECT id, item_id, sha256, status FROM library_versions WHERE submitter_email = :submitter AND idempotency_key = :key',
    { replacements: { submitter, key }, type: QueryTypes.SELECT, transaction: t });
  return rows[0] || null;
}

/** The first result for a key, or a 409 if that key was used with different content. */
function replay(first: KeyRow, sha: string): SubmitShareResult {
  if (first.sha256 !== sha) throw new LibraryConflict('IdempotencyConflict', 'this key was already used for different content');
  return { itemId: first.item_id, versionId: first.id, sha256: first.sha256, status: first.status, replayed: true };
}

export async function submitShare(input: SubmitShareInput, opts: Options = {}): Promise<SubmitShareResult> {
  const db = opts.db || sequelize;
  const bad = invalid(input);
  if (bad) throw new LibraryInvalid(bad);
  const submitter = input.submitterEmail.trim().toLowerCase();
  const share = { ...input.share, name: input.share.name.trim() };
  const envelope = buildEnvelope(share);
  const sha = sha256Hex(envelope);

  const earlier = await byKey(db, submitter, input.idempotencyKey);
  if (earlier) return replay(earlier, sha);

  try {
    return await db.transaction(async (t) => {
      let itemId: string;
      if (input.itemId) {
        const found = await db.query<{ id: string; type: string }>('SELECT id, type FROM library_items WHERE id = :id FOR UPDATE',
          { replacements: { id: input.itemId }, type: QueryTypes.SELECT, transaction: t });
        if (!found[0] || found[0].type !== share.type) throw new LibraryNotFound();
        itemId = found[0].id;
      } else {
        const made = await db.query<{ id: string }>(
          `INSERT INTO library_items (type, name, owner_email) VALUES (:type, :name, :owner)
           ON CONFLICT (owner_email, type, lower(name)) DO NOTHING RETURNING id`,
          { replacements: { type: share.type, name: share.name, owner: submitter }, type: QueryTypes.SELECT, transaction: t });
        if (made[0]) itemId = made[0].id;
        else {
          const mine = await db.query<{ id: string }>('SELECT id FROM library_items WHERE owner_email = :owner AND type = :type AND lower(name) = lower(:name)',
            { replacements: { owner: submitter, type: share.type, name: share.name }, type: QueryTypes.SELECT, transaction: t });
          itemId = mine[0].id;
        }
      }
      if (opts.step) await opts.step('item');
      const version = await db.query<{ id: string; status: VersionStatus }>(
        // status and approved_audience are written, never left to column defaults: a changed default must not
        // save a share as approved or fix its audience before review.
        `INSERT INTO library_versions (item_id, envelope, sha256, check_result, submitter_email, idempotency_key, status, approved_audience)
         VALUES (:itemId, :envelope, :sha, CAST(:check AS jsonb), :submitter, :key, 'submitted', NULL) RETURNING id, status`,
        { replacements: { itemId, envelope, sha, check: JSON.stringify(input.checkResult), submitter, key: input.idempotencyKey }, type: QueryTypes.SELECT, transaction: t });
      if (opts.step) await opts.step('version');
      await db.query(
        `INSERT INTO library_events (kind, item_id, version_id, actor_email, detail) VALUES ('submitted', :itemId, :versionId, :submitter, CAST(:detail AS jsonb))`,
        { replacements: { itemId, versionId: version[0].id, submitter, detail: JSON.stringify({ sha256: sha, files: share.files.length }) }, transaction: t });
      if (opts.step) await opts.step('event');
      return { itemId, versionId: version[0].id, sha256: sha, status: version[0].status, replayed: false };
    });
  } catch (e) {
    // Two submissions with one key at the same moment: the index let one in; answer the other from it.
    if (isUnique(e, 'library_versions_submitter_key')) {
      const first = await byKey(db, submitter, input.idempotencyKey);
      if (first) return replay(first, sha);
    }
    throw e;
  }
}

export async function getVersion(id: string, db: typeof sequelize = sequelize): Promise<VersionRow | null> {
  const rows = await db.query<VersionRow>('SELECT * FROM library_versions WHERE id = :id', { replacements: { id }, type: QueryTypes.SELECT });
  return rows[0] || null;
}

export async function versionsOf(itemId: string, db: typeof sequelize = sequelize): Promise<VersionRow[]> {
  return db.query<VersionRow>('SELECT * FROM library_versions WHERE item_id = :itemId ORDER BY created_at, id', { replacements: { itemId }, type: QueryTypes.SELECT });
}
