import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { libraryReady } from '../../boot/libraryBoot';
import { requesterNames } from '../board/boardPeople';
import type { BoardIdentity } from '../board/boardIdentity';
import type { QueueItem } from '../board/boardQueue';
import { librarySettings } from './libraryAccessService';
import { isLibraryApprover } from './libraryDecide';
import { isLibraryId } from './libraryRead';
import { LibraryNotFound, type Audience, type CheckResult, type LibraryType, type ShareFile, type VersionStatus } from './libraryTypes';

/**
 * Shares in the approver's queue and their request panel (LB2.5, CC-20261201-hn2n; execution contract C3, C8, C18, T15).
 *
 *   libraryQueueItems   every waiting share, oldest first, as `library` queue items with the sender's NAME. Only the Library
 *                       approver gets any (Q3 = B); Kes and everyone else get none. The queue route asks for them only when
 *                       the board sends `?shares=1` (C3: board 1.28.4 shows an "Answer" button for kinds it does not know).
 *                       If the Library is not ready this throws, and boardQueue logs it and loads every other request.
 *   trackShare          one share for the request panel: every field and file, the check result, and for an update the
 *                       live version's fields and files, its id (expectedLiveVersionId, C4) and the audience the approval
 *                       starts from (C8: the live version's, or employees when nothing is live). Library approver only:
 *                       everyone else, Kes included, gets the same LibraryNotFound as a missing id, before any query (C18).
 *
 * No response carries an email. A failed name lookup leaves the name out; the queue still loads.
 */

export interface LibraryQueueInfo { itemId: string; type: LibraryType; update: boolean; warnings: number }
export type LibraryQueueItem = Omit<QueueItem, 'hoursWaiting' | 'stale'> & { kind: 'library'; library: LibraryQueueInfo };

type Db = typeof sequelize;
type NameLookup = (emails: readonly unknown[]) => Promise<(identity: unknown) => string | undefined>;
export interface QueueOptions { db?: Db; names?: NameLookup; env?: NodeJS.ProcessEnv; ready?: () => boolean; log?: (line: string) => void }

export const QUEUE_LIMIT = 200;
export const NO_NAME = 'Name not on record';

export const LIBRARY_QUEUE_SQL = `
  SELECT v.id, v.item_id, i.type, (v.envelope::jsonb ->> 'name') AS name, v.submitter_email, v.created_at,
         (i.live_version_id IS NOT NULL) AS is_update,
         jsonb_array_length(COALESCE(v.check_result -> 'findings', '[]'::jsonb)) AS warnings
    FROM library_versions v JOIN library_items i ON i.id = v.item_id
   WHERE v.status = 'submitted'
   ORDER BY v.created_at, v.id
   LIMIT ${QUEUE_LIMIT}`;

type QueueRow = { id: string; item_id: string; type: LibraryType; name: string | null; submitter_email: string; created_at: string | Date;
  is_update: boolean; warnings: string | number };

/** Names by email; a lookup that throws costs the names, logged without emails, never the queue. */
async function namesFor(emails: string[], opts: QueueOptions): Promise<(identity: unknown) => string | undefined> {
  try {
    return await (opts.names || requesterNames)(emails);
  } catch (err) {
    (opts.log ?? ((l: string) => console.warn(l)))(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
      event: 'library_queue_names_failed', outcome: 'partial', error_class: (err as Error)?.name ?? 'UnknownError', context: { people: emails.length } }));
    return () => undefined;
  }
}

export async function libraryQueueItems(who: Pick<BoardIdentity, 'email' | 'isApprover'>, opts: QueueOptions = {}): Promise<LibraryQueueItem[]> {
  if (!isLibraryApprover(who, librarySettings(opts.env).libraryApprovers)) return [];
  if (!(opts.ready || libraryReady)()) throw Object.assign(new Error('the Library is not ready'), { name: 'LibraryUnavailable' });
  const rows = await (opts.db || sequelize).query<QueueRow>(LIBRARY_QUEUE_SQL, { type: QueryTypes.SELECT });
  const nameOf = await namesFor(rows.map((r) => r.submitter_email), opts);
  return rows.map((r) => {
    const name = nameOf(r.submitter_email);
    const update = Boolean(r.is_update);
    return {
      kind: 'library' as const, id: String(r.id), title: String(r.name ?? ''), from: name ?? NO_NAME, ...(name ? { fromName: name } : {}),
      context: `Library ${r.type}, ${update ? 'an update' : 'new'}`, waitingSince: new Date(r.created_at).toISOString(),
      decide: `/library/shares/${r.id}/decide`,
      library: { itemId: String(r.item_id), type: r.type, update, warnings: Number(r.warnings) || 0 },
    };
  });
}

// ---- The request panel (C18) ----

interface Envelope { fields: Record<string, string>; files: ShareFile[]; name: string }
export interface LiveView { versionId: string; versionNumber: number | null; audience: Audience | null; sha256: string; fields: Record<string, string>; files: ShareFile[] }
export interface ShareTrack {
  kind: 'library'; id: string; itemId: string; type: LibraryType; name: string; status: VersionStatus; sha256: string;
  submittedAt: string | null; fromName: string | null; fields: Record<string, string>; files: ShareFile[]; check: CheckResult;
  versionNumber: number | null; audience: Audience | null; decidedAt: string | null;
  /** Why it was sent back or rejected (the Library approver and the sender only). */
  note: string | null;
  update: boolean;
  /** Send this back with the decision (C4). */
  expectedLiveVersionId: string | null;
  /**
   * Where the approver's audience choice starts (C8); the approver must confirm it. An update starts from the live version's
   * audience; a new item from 'employees'. SYNAPSE Tool Standard gap 6 (2026-12-03): kept as the rule, pinned by a test.
   */
  audienceDefault: Audience;
  live: LiveView | null;
}

export const TRACK_SQL = `
  SELECT v.id, v.item_id, i.type, v.envelope, v.sha256, v.check_result, v.status, v.submitter_email, v.created_at, v.version_number,
         v.approved_audience, v.decided_at, v.decision_note, i.live_version_id,
         lv.envelope AS live_envelope, lv.sha256 AS live_sha256, lv.version_number AS live_number, lv.approved_audience AS live_audience
    FROM library_versions v JOIN library_items i ON i.id = v.item_id
    LEFT JOIN library_versions lv ON lv.id = i.live_version_id AND lv.id <> v.id
   WHERE v.id::text = lower(:id)`;

type TrackRow = { id: string; item_id: string; type: LibraryType; envelope: string; sha256: string; check_result: CheckResult; status: VersionStatus;
  submitter_email: string; created_at: string | Date; version_number: number | null; approved_audience: Audience | null; decided_at: string | Date | null;
  decision_note: string | null; live_version_id: string | null; live_envelope: string | null; live_sha256: string | null; live_number: number | null;
  live_audience: Audience | null };

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
function parse(envelope: string): Envelope {
  const e = JSON.parse(envelope) as Partial<Envelope>;
  return { name: String(e.name ?? ''), fields: e.fields || {}, files: (e.files || []).map((f) => ({ path: String(f.path), text: String(f.text) })) };
}

export async function trackShare(who: Pick<BoardIdentity, 'email' | 'isApprover'>, versionId: string, opts: QueueOptions = {}): Promise<ShareTrack> {
  // Not the Library approver, or not an id: the same NotFound as a missing share, before any query (C18).
  if (!isLibraryApprover(who, librarySettings(opts.env).libraryApprovers) || !isLibraryId(versionId)) throw new LibraryNotFound();
  const r = (await (opts.db || sequelize).query<TrackRow>(TRACK_SQL, { replacements: { id: versionId }, type: QueryTypes.SELECT }))[0];
  if (!r) throw new LibraryNotFound();
  const env = parse(r.envelope);
  const nameOf = await namesFor([r.submitter_email], opts);
  const live = r.live_envelope ? { ...parse(r.live_envelope), versionId: String(r.live_version_id), versionNumber: r.live_number ?? null,
    audience: r.live_audience ?? null, sha256: String(r.live_sha256) } : null;
  return {
    kind: 'library', id: String(r.id), itemId: String(r.item_id), type: r.type, name: env.name, status: r.status, sha256: r.sha256,
    submittedAt: iso(r.created_at), fromName: nameOf(r.submitter_email) ?? null, fields: env.fields, files: env.files,
    check: { blocked: Boolean(r.check_result?.blocked), findings: Array.isArray(r.check_result?.findings) ? r.check_result.findings : [] },
    versionNumber: r.version_number ?? null, audience: r.approved_audience ?? null, decidedAt: iso(r.decided_at),
    note: r.status === 'sent_back' || r.status === 'rejected' ? (r.decision_note ?? null) : null,
    update: Boolean(live), expectedLiveVersionId: r.live_version_id ? String(r.live_version_id) : null,
    audienceDefault: live?.audience ?? 'employees',
    live: live ? { versionId: live.versionId, versionNumber: live.versionNumber, audience: live.audience, sha256: live.sha256, fields: live.fields, files: live.files } : null,
  };
}
