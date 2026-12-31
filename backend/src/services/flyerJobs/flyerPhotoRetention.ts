import fs from 'fs';
import { randomUUID } from 'crypto';
import { logConnect } from '../synapseConnect/connectLog';
import { flyerPhotoPath } from '../../config/flyerUpload';
import type { FlyerStore, PhotoCandidate } from './flyerJobTypes';

/**
 * Flyer drop photos, the tasker's GPS points and the pickup name are third-party personal data, so they are kept only as long as the
 * job needs them: until 90 days after the admin marks the job paid. A job never marked paid keeps its photos (the
 * payment is the evidence they back). The spot written on the card's source record stays: it says where a flyer hangs.
 *
 * How it runs: POST /api/admin/connect/flyer-jobs/purge-photos (the "Delete expired photos" button on the admin page)
 * calls purgeFlyerPhotos. No scheduled run in Release 1. Safe to run any number of times: a purged drop has photo_ref
 * NULL and is never selected again.
 *
 * Failure modes: a file already gone counts as deleted (rm force); a file that cannot be removed is logged
 * (PhotoDeleteFailed) and its row is left as it is, so the next run tries again. The row is updated only AFTER the file
 * is gone, so a crash between the two leaves a row pointing at nothing, which the next run finishes. Not handled: files
 * on disk that no row points at (none are written: a duplicate drop deletes its own upload).
 */
export const FLYER_PHOTO_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Which photos are due for deletion at `now`. Pure. Due means paid at least `days` days ago (the boundary is due). */
export function photosDueForPurge(rows: readonly PhotoCandidate[], now: Date, days: number = FLYER_PHOTO_RETENTION_DAYS): PhotoCandidate[] {
  const cutoff = now.getTime() - days * DAY_MS;
  return rows.filter((r) => {
    if (!r.photo_ref || !r.paid_at) return false;
    const paid = Date.parse(r.paid_at);
    return Number.isFinite(paid) && paid <= cutoff;
  });
}

export interface PurgeDeps {
  store: Pick<FlyerStore, 'photoCandidates' | 'markPhotoPurged'>;
  now: () => Date;
  remove: (photoRef: string) => Promise<void>;
}
export const defaultRemove = (ref: string): Promise<void> => fs.promises.rm(flyerPhotoPath(ref), { force: true });

export interface PurgeResult { due: number; purged: number; failed: number }

export async function purgeFlyerPhotos(deps: PurgeDeps, correlationId: string = randomUUID()): Promise<PurgeResult> {
  const started = Date.now();
  const due = photosDueForPurge(await deps.store.photoCandidates(), deps.now());
  let purged = 0;
  let failed = 0;
  for (const row of due) {
    try {
      await deps.remove(row.photo_ref);
      await deps.store.markPhotoPurged(row.drop_id);
      purged += 1;
    } catch (err) {
      failed += 1;
      logConnect({ level: 'error', event: 'flyer_photo_purge_failed', correlationId, outcome: 'failure', errorClass: 'PhotoDeleteFailed',
        context: { drop_id: row.drop_id, message: (err as Error)?.message?.slice(0, 200) } });
    }
  }
  logConnect({ level: 'info', event: 'flyer_photo_purge_ran', correlationId, outcome: failed ? 'partial' : 'success', durationMs: Date.now() - started,
    context: { due: due.length, purged, failed } });
  return { due: due.length, purged, failed };
}
