/**
 * The producer desk (BE6.2, BCE-40): what a brand's producers see and the one thing they write.
 *
 * SEE: only video briefs that are released to them, status 'ready' or 'delivered'. A brief still waiting on Ali (an
 * avatar script he has not approved) and a cancelled brief are never shown, so an unapproved script never reaches a
 * producer. Producers see briefs and nothing else: no queue, no posts, no ideas, no program settings.
 *
 * WRITE: deliver the finished master against a brief. The master is either a video file already in the brand's
 * library (uploaded through the existing library upload, POST /api/admin/marketing/library/file, which already
 * allows 201m at nginx) or a link to it (a share link, added to the brand's video library with the BE5.1 rules: one
 * row per URL, nothing fetched from the host). Delivering links the asset to the brief and marks it 'delivered'.
 *
 * NEVER: approve, approve a script, or publish. Those paths refuse producers (producerRule.ts, the queue access, the
 * board access and the composer guard). Nothing here can change a script, a post or a slot.
 *
 * IDEMPOTENT: delivering the same master twice answers already=true and writes nothing. Delivering a different master
 * replaces the first (a re-cut); the brief stays 'delivered'. The UPDATE names the states it accepts, so a brief that
 * was cancelled or sent back to Ali between the read and the write is refused (409), never overwritten.
 *
 * FAILURE: a database error propagates (the route logs it and answers 500 with nothing leaked). Nothing retries here.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { WorkflowError } from '../content/contentWorkflowService';
import { addVideoLink, isVideo, sequelizeVideoStore, type VideoStore } from './videoLibrary';
import { handoffChecklist, type ChecklistStep } from './youtubeHandoff';
import type { YoutubePackage } from './youtubePackage';

export interface ProducerBrief {
  id: string;
  local_date: string;
  slot_key: string;
  series_name: string;
  host: 'real' | 'avatar';
  format: 'short' | 'long_form';
  script_kind: 'script' | 'outline';
  script: string;
  hook: string;
  on_screen_text: string[];
  length_s_min: number;
  length_s_max: number;
  aspect_ratio: string;
  next_step: string;
  source_links: string[];
  due_date: string;
  disclosure_line: string | null;
  status: 'ready' | 'delivered' | 'published';
  master_asset_id: string | null;
  delivered_at: string | null;
  /** BE6.3: the YouTube package, once the master is delivered. */
  package: YoutubePackage | null;
  /** BE6.4: the upload checklist built from the package (empty until there is one). */
  checklist: ChecklistStep[];
  /** BE6.4: the published video, once recorded. */
  youtube_url: string | null;
}

export interface ProducerStore {
  list(brandId: string, from: string, to: string): Promise<ProducerBrief[]>;
  get(brandId: string, briefId: string): Promise<ProducerBrief | null>;
  /** Links the master and marks the brief delivered, only while it is 'ready' or 'delivered'. False: not released or published. */
  deliver(brandId: string, briefId: string, assetId: string, actorAdminId: string | null): Promise<boolean>;
}

export type MasterInput = { asset_id: string; url?: undefined } | { url: string; asset_id?: undefined };

export interface DeliverInput {
  tenantId: string;
  brandId: string;
  briefId: string;
  master: MasterInput;
  actorAdminId: string | null;
}

export interface DeliverOutcome { brief: ProducerBrief; already: boolean }

/** What a producer may see: released briefs and the ones already published (to see their link). */
const VISIBLE = `status IN ('ready', 'delivered', 'published')`;
/** What a master may still be attached to. A published brief keeps the master its video was made from. */
const RELEASED = `status IN ('ready', 'delivered')`;
const COLS = `id, local_date, slot_key, series_name, host, format, script_kind, script, hook, on_screen_text, length_s_min, length_s_max,
  aspect_ratio, next_step, source_links, due_date, disclosure_line, status, master_asset_id, delivered_at, package, youtube_url`;

type Row = Omit<ProducerBrief, 'local_date' | 'due_date' | 'delivered_at' | 'checklist'> & {
  local_date: string | Date; due_date: string | Date; delivered_at: string | Date | null;
};
const day = (v: string | Date): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const toBrief = (r: Row): ProducerBrief => ({
  id: r.id, local_date: day(r.local_date), slot_key: r.slot_key, series_name: r.series_name, host: r.host, format: r.format,
  script_kind: r.script_kind, script: r.script, hook: r.hook, on_screen_text: r.on_screen_text ?? [],
  length_s_min: Number(r.length_s_min), length_s_max: Number(r.length_s_max), aspect_ratio: r.aspect_ratio, next_step: r.next_step,
  source_links: r.source_links ?? [], due_date: day(r.due_date), disclosure_line: r.disclosure_line, status: r.status,
  master_asset_id: r.master_asset_id ?? null, delivered_at: r.delivered_at ? new Date(r.delivered_at).toISOString() : null,
  package: r.package ?? null, checklist: r.package ? handoffChecklist(r.package) : [], youtube_url: r.youtube_url ?? null,
});

export const sqlProducerStore: ProducerStore = {
  async list(brandId, from, to) {
    const rows = await sequelize.query<Row>(
      `SELECT ${COLS} FROM video_briefs WHERE brand_id = :brandId AND ${VISIBLE} AND local_date BETWEEN :from AND :to
        ORDER BY local_date, slot_key`,
      { replacements: { brandId, from, to }, type: QueryTypes.SELECT },
    );
    return rows.map(toBrief);
  },
  async get(brandId, briefId) {
    const rows = await sequelize.query<Row>(`SELECT ${COLS} FROM video_briefs WHERE brand_id = :brandId AND id = :briefId AND ${VISIBLE}`,
      { replacements: { brandId, briefId }, type: QueryTypes.SELECT });
    return rows[0] ? toBrief(rows[0]) : null;
  },
  async deliver(brandId, briefId, assetId, actorAdminId) {
    const rows = await sequelize.query<{ id: string }>(
      `UPDATE video_briefs SET master_asset_id = :assetId, status = 'delivered', delivered_by = :actorAdminId, delivered_at = NOW(),
              updated_at = NOW()
        WHERE id = :briefId AND brand_id = :brandId AND ${RELEASED}
       RETURNING id`,
      { replacements: { brandId, briefId, assetId, actorAdminId }, type: QueryTypes.SELECT },
    );
    return rows.length === 1;
  },
};

export async function producerBriefs(brandId: string, from: string, to: string, store: ProducerStore = sqlProducerStore): Promise<ProducerBrief[]> {
  return store.list(brandId, from, to);
}

const notFound = () => new WorkflowError('That brief is not ready for production, or is not on this brand.', 404, 'BriefNotFound');

/** Resolve the master to a video asset in this brand's library: an existing file or link, or a newly added link. */
async function masterAsset(videos: VideoStore, input: DeliverInput, brief: ProducerBrief): Promise<string> {
  if (input.master.asset_id !== undefined) {
    const row = await videos.get(input.brandId, input.master.asset_id);
    if (!row) throw new WorkflowError('That file is not in this brand\'s library. Upload it first, then attach it.', 404, 'VideoNotFound');
    if (!isVideo(row)) throw new WorkflowError('That file is not a video. A master is an MP4 file or a link to the video.', 400, 'NotAVideo');
    return row.id;
  }
  const added = await addVideoLink(videos, {
    tenantId: input.tenantId, brandId: input.brandId, url: input.master.url,
    title: `Master: ${brief.series_name}, ${brief.local_date}`, uploadedBy: input.actorAdminId, metadata: { brief_id: brief.id },
  });
  return added.video.id;
}

/** Attach the finished master to a released brief. Same master again: already=true, nothing written. */
export async function deliverMaster(
  input: DeliverInput,
  store: ProducerStore = sqlProducerStore,
  videos: VideoStore = sequelizeVideoStore,
): Promise<DeliverOutcome> {
  const brief = await store.get(input.brandId, input.briefId);
  if (!brief) throw notFound();
  if (brief.status === 'published') throw new WorkflowError('This video is already published on YouTube; its master stays as it was.', 409, 'AlreadyPublished');
  const assetId = await masterAsset(videos, input, brief);
  if (brief.status === 'delivered' && brief.master_asset_id === assetId) return { brief, already: true };
  if (!(await store.deliver(input.brandId, input.briefId, assetId, input.actorAdminId))) {
    throw new WorkflowError('This brief changed before the master was attached (it was cancelled or sent back to Ali). Reload and check.', 409, 'BriefNotReleased');
  }
  const after = await store.get(input.brandId, input.briefId);
  if (!after) throw notFound();
  return { brief: after, already: false };
}
