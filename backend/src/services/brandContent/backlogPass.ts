/**
 * The backlog pass (BE5.4, BCE-07; 01_PLAN.md "The backlog"; 04_BUILD_PHASES.md R3.7).
 *
 * Existing videos in the brand's library are tagged by business problem and re-cut as evergreen clips that fill
 * the afternoon video slots nothing else filled. One run, per enabled brand:
 *   1. SUGGEST: up to SUGGEST_PER_RUN videos with a finished transcript and no clip suggestions get them
 *      (clipSuggest.suggestClips: the daily AI cap, idempotency and failure handling are its own).
 *   2. TAG: each video's business problems (the distinct `problem` lines of its clip suggestions, at most 3) are
 *      written to media_assets.metadata.business_problems, only when they changed.
 *   3. QUEUE: one evergreen clip idea (source "backlog") per open video slot in the next 14 days that a backlog clip
 *      may take (not the promo, recap or teaser), minus backlog ideas already waiting, at most QUEUE_PER_RUN.
 *      A video is never queued again inside the reuse window (brand_profile.json video.reuse_window_days, 90):
 *      "used" is the later of its last backlog idea and its own class date (that week's six-pack used it).
 *      Picks prefer the video used longest ago, an accepted clip over a suggested one, normal confidence over
 *      lower, and a business problem not already picked this run.
 * The planner (planner.ts `fits`) then puts backlog ideas only into video slots, after the session's and Ali's own.
 *
 * IDEMPOTENT. Ideas are keyed "backlog:<asset_id>:<clip_id>" (createSourcedIdea), tags are written only on change,
 * and suggestClips returns existing suggestions. Re-running the same day queues nothing new.
 *
 * FAILURE. A suggest failure (cap reached, upstream down, bad shape) is logged with its error class and the pass
 * goes on to tagging and queueing with the clips that exist; DailyCapReached stops further suggesting this run.
 * A database error propagates to the caller, which logs it per brand (the next run finishes the work).
 * NOT HANDLED: cutting the clip (clipProduce.ts, when the cutter is on) and client clearance (no client is cleared,
 * M0: the suggester's prompt and Ali's approval keep client names, data and screens out).
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { Actor } from '../content/contentWorkflowService';
import { createSourcedIdea, defaultInboxDeps, type InboxDeps } from './ideasInbox';
import { listPrograms, type ProgramView } from './programStore';
import { randomUUID } from 'crypto';
import { DAYS, type SlotGridProgram } from './slotGrid';
import { isoWeekday } from './zonedTime';

export const REUSE_WINDOW_DAYS = 90;
export const SUGGEST_PER_RUN = 2;
export const QUEUE_PER_RUN = 3;
export const GAP_HORIZON_DAYS = 14;
const SESSION_ONLY = new Set(['monday_session.promo', 'monday_session.recap', 'monday_session.teaser']);

export interface BacklogClip {
  id: string; asset_id: string; start_ms: number; end_ms: number; hook: string; problem: string;
  confidence: 'normal' | 'lower'; status: 'suggested' | 'accepted';
  asset_title: string; asset_created_at: Date; session_date: string | null;
}
export interface BacklogUse { source_ref: string; created_at: Date; waiting: boolean }
export interface OpenSlot { local_date: string; slot_key: string }

export interface BacklogStore {
  /** Videos with a finished transcript and no clip suggestions yet, oldest first. */
  untouched(brandId: string, limit: number): Promise<string[]>;
  /** Every clip suggestion that is not dismissed, on a video that is not archived. */
  clips(brandId: string): Promise<BacklogClip[]>;
  /** Every backlog idea ever made for the brand (any state), and whether it is still waiting to be planned. */
  uses(brandId: string): Promise<BacklogUse[]>;
  /** Writes metadata.business_problems when it differs. Returns true when a row changed. */
  tag(brandId: string, assetId: string, problems: string[]): Promise<boolean>;
  /** Open slots with format video between `from` and `to`. */
  openVideoSlots(brandId: string, from: Date, to: Date): Promise<OpenSlot[]>;
}

export interface BacklogDeps {
  store: BacklogStore;
  inbox: InboxDeps;
  /** clipSuggest.suggestClips, injected so the pass is tested without the model. */
  suggest: (program: ProgramView, videoId: string) => Promise<unknown>;
  now: () => Date;
  log: (level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass?: string) => void;
}

const norm = (s: string): string => s.trim().replace(/\s+/g, ' ').replace(/[.]+$/, '');

/** Pure: a video's business problems, in the order its clips play, at most 3, without repeats. */
export function businessProblems(clips: readonly Pick<BacklogClip, 'problem' | 'start_ms'>[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of [...clips].sort((a, b) => a.start_ms - b.start_ms)) {
    const p = norm(c.problem ?? '');
    if (!p || seen.has(p.toLowerCase())) continue;
    seen.add(p.toLowerCase());
    out.push(p);
    if (out.length === 3) break;
  }
  return out;
}

/** Pure: open slots a backlog clip may take (a video slot whose source is not the promo, recap or teaser). */
export function gapSlots(open: readonly OpenSlot[], fields: SlotGridProgram): OpenSlot[] {
  const src = new Map(fields.slot_grid.slots.map((s) => [`${s.day}/${s.slot_key}`, (s as { source?: string }).source ?? '']));
  return open.filter((o) => !SESSION_ONLY.has(src.get(`${DAYS[isoWeekday(String(o.local_date).slice(0, 10))]}/${o.slot_key}`) ?? ''));
}

const assetOf = (ref: string): string | null => (ref.startsWith('backlog:') ? ref.split(':')[1] ?? null : null);

/** Pure: when each video was last used (its last backlog idea or its own class date), by asset id. */
export function lastUsed(clips: readonly BacklogClip[], uses: readonly BacklogUse[]): Map<string, Date> {
  const out = new Map<string, Date>();
  const bump = (id: string, at: Date) => { const was = out.get(id); if (!was || at > was) out.set(id, at); };
  for (const c of clips) if (c.session_date) bump(c.asset_id, new Date(`${c.session_date}T12:00:00Z`));
  for (const u of uses) { const id = assetOf(u.source_ref); if (id) bump(id, new Date(u.created_at)); }
  return out;
}

/** Pure: the clips to queue, one per video, none inside the reuse window. */
export function pickEvergreen(clips: readonly BacklogClip[], used: ReadonlyMap<string, Date>, now: Date, n: number, windowDays = REUSE_WINDOW_DAYS): BacklogClip[] {
  if (n <= 0) return [];
  const cutoff = now.getTime() - windowDays * 86_400_000;
  const byVideo = new Map<string, BacklogClip[]>();
  for (const c of clips) {
    const u = used.get(c.asset_id);
    if (u && u.getTime() > cutoff) continue; // used inside the window: not again
    byVideo.set(c.asset_id, [...(byVideo.get(c.asset_id) ?? []), c]);
  }
  const best = (list: BacklogClip[]): BacklogClip => [...list].sort((a, b) =>
    (a.status === 'accepted' ? 0 : 1) - (b.status === 'accepted' ? 0 : 1)
    || (a.confidence === 'normal' ? 0 : 1) - (b.confidence === 'normal' ? 0 : 1)
    || a.start_ms - b.start_ms || a.id.localeCompare(b.id))[0];
  const videos = [...byVideo.entries()].map(([id, list]) => ({ id, clip: best(list), used: used.get(id)?.getTime() ?? 0, created: list[0].asset_created_at.getTime() }))
    .sort((a, b) => a.used - b.used || a.created - b.created || a.id.localeCompare(b.id));
  const picked: BacklogClip[] = [];
  const problems = new Set<string>();
  for (const pass of [true, false]) { // first a different business problem each, then any
    for (const v of videos) {
      if (picked.length >= n) return picked;
      if (picked.includes(v.clip)) continue;
      const p = norm(v.clip.problem).toLowerCase();
      if (pass && problems.has(p)) continue;
      picked.push(v.clip);
      problems.add(p);
    }
  }
  return picked;
}

const clock = (ms: number): string => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const JOB_ACTOR: Actor = { adminId: null, email: null };

export interface BacklogReport { brand_id: string; suggested: number; tagged: number; gaps: number; waiting: number; queued: number; suggest_failed: Array<{ video_id: string; error_class: string }> }

export async function runBacklogForBrand(program: ProgramView, d: BacklogDeps): Promise<BacklogReport> {
  const report: BacklogReport = { brand_id: program.brand_id, suggested: 0, tagged: 0, gaps: 0, waiting: 0, queued: 0, suggest_failed: [] };
  for (const videoId of await d.store.untouched(program.brand_id, SUGGEST_PER_RUN)) {
    try {
      await d.suggest(program, videoId);
      report.suggested += 1;
    } catch (err) {
      const errorClass = (err as { errorClass?: string })?.errorClass ?? (err as Error)?.name ?? 'UnknownError'; // WorkflowError carries errorClass
      report.suggest_failed.push({ video_id: videoId, error_class: errorClass });
      d.log('warn', 'brand_backlog_suggest_failed', { brand_id: program.brand_id, video_id: videoId }, errorClass);
      if (errorClass === 'DailyCapReached') break;
    }
  }

  const clips = await d.store.clips(program.brand_id);
  const byVideo = new Map<string, BacklogClip[]>();
  for (const c of clips) byVideo.set(c.asset_id, [...(byVideo.get(c.asset_id) ?? []), c]);
  for (const [assetId, list] of byVideo) if (await d.store.tag(program.brand_id, assetId, businessProblems(list))) report.tagged += 1;

  const now = d.now();
  const gaps = gapSlots(await d.store.openVideoSlots(program.brand_id, now, new Date(now.getTime() + GAP_HORIZON_DAYS * 86_400_000)), program.fields as unknown as SlotGridProgram);
  const uses = await d.store.uses(program.brand_id);
  report.gaps = gaps.length;
  report.waiting = uses.filter((u) => u.waiting).length;
  const setWindow = Number((program.fields as { reuse_window_days?: unknown }).reuse_window_days ?? REUSE_WINDOW_DAYS);
  const windowDays = Number.isFinite(setWindow) && setWindow >= 0 ? setWindow : REUSE_WINDOW_DAYS; // 0 is a real setting, not "unset"
  const picks = pickEvergreen(clips, lastUsed(clips, uses), now, Math.min(QUEUE_PER_RUN, gaps.length - report.waiting), windowDays);
  for (const c of picks) {
    const r = await createSourcedIdea(program, JOB_ACTOR, {
      source: 'backlog', source_ref: `backlog:${c.asset_id}:${c.id}`, title: c.hook,
      body: `Evergreen clip from "${c.asset_title}", ${clock(c.start_ms)} to ${clock(c.end_ms)}${c.confidence === 'lower' ? ' (suggested from the transcript, lower confidence)' : ''}.\n\n${c.hook}\n\nBusiness problem: ${norm(c.problem)}`,
    }, d.inbox);
    if (!r.already) report.queued += 1;
  }
  d.log('info', 'brand_backlog_pass', { ...report, suggest_failed: report.suggest_failed.length });
  return report;
}

export const sqlBacklogStore: BacklogStore = {
  async untouched(brandId, limit) {
    const rows = await sequelize.query<{ id: string }>(
      `SELECT a.id FROM media_assets a JOIN media_transcripts t ON t.media_asset_id = a.id AND t.status = 'done'
        WHERE a.brand_id = :brandId AND a.archived_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM clip_suggestions c WHERE c.source_asset_id = a.id)
        ORDER BY a.created_at, a.id LIMIT :limit`,
      { replacements: { brandId, limit }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => r.id);
  },
  async clips(brandId) {
    const rows = await sequelize.query<BacklogClip & { asset_created_at: string | Date }>(
      `SELECT c.id, c.source_asset_id AS asset_id, c.start_ms, c.end_ms, c.hook, c.problem, c.confidence, c.status,
              COALESCE(NULLIF(a.alt_text, ''), a.original_filename, a.source_url, 'video') AS asset_title, a.created_at AS asset_created_at,
              s.session_date::text AS session_date
         FROM clip_suggestions c
         JOIN media_assets a ON a.id = c.source_asset_id
         LEFT JOIN live_sessions s ON s.id::text = a.metadata->>'live_session_id'
        WHERE c.brand_id = :brandId AND c.status <> 'dismissed' AND a.archived_at IS NULL
        ORDER BY c.source_asset_id, c.start_ms, c.id`,
      { replacements: { brandId }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({ ...r, start_ms: Number(r.start_ms), end_ms: Number(r.end_ms), asset_created_at: new Date(r.asset_created_at) }));
  },
  async uses(brandId) {
    const rows = await sequelize.query<{ source_ref: string; created_at: string | Date; state: string | null }>(
      `SELECT metadata->'idea'->>'source_ref' AS source_ref, created_at, metadata->'idea'->>'state' AS state
         FROM content_items
        WHERE brand_id = :brandId AND status = 'idea' AND metadata->'idea'->>'source' = 'backlog'`,
      { replacements: { brandId }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({ source_ref: r.source_ref ?? '', created_at: new Date(r.created_at), waiting: (r.state ?? 'new') === 'new' }));
  },
  async tag(brandId, assetId, problems) {
    const [, meta] = await sequelize.query(
      `UPDATE media_assets SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{business_problems}', CAST(:json AS jsonb))
        WHERE id = :assetId AND brand_id = :brandId AND (metadata->'business_problems') IS DISTINCT FROM CAST(:json AS jsonb)`,
      { replacements: { brandId, assetId, json: JSON.stringify(problems) } },
    );
    return Number((meta as { rowCount?: number } | null)?.rowCount ?? 0) > 0; // pg: the second element is the Result
  },
  async openVideoSlots(brandId, from, to) {
    return sequelize.query<OpenSlot>(
      `SELECT local_date::text AS local_date, slot_key FROM content_plan_slots
        WHERE brand_id = :brandId AND state = 'open' AND format = 'video' AND scheduled_for > :from AND scheduled_for <= :to
        ORDER BY scheduled_for`,
      { replacements: { brandId, from, to }, type: QueryTypes.SELECT },
    );
  },
};

export const defaultBacklogDeps = async (): Promise<Omit<BacklogDeps, 'log'>> => {
  const { suggestClips } = await import('./clipSuggest');
  return { store: sqlBacklogStore, inbox: defaultInboxDeps(), suggest: (p, id) => suggestClips(p, id), now: () => new Date() };
};

/**
 * Every enabled brand, each on its own: one brand failing is logged with its error class and the next still runs.
 * Called by BrandPlannerDaily (brandContentCrons.ts) after planning; the tick plans again when anything was queued.
 */
export async function runBacklogPass(d?: Omit<BacklogDeps, 'log'> & { programs?: () => Promise<ProgramView[]> }): Promise<{ reports: BacklogReport[]; failed: Array<{ brand_id: string; error_class: string }>; queued: number }> {
  const deps = d ?? await defaultBacklogDeps();
  const cid = randomUUID();
  const log: BacklogDeps['log'] = (level, event, context, errorClass) => {
    const line = JSON.stringify({
      timestamp: new Date().toISOString(), level, service: 'brand_content', event, correlation_id: cid,
      outcome: errorClass ? (level === 'warn' ? 'partial' : 'failure') : 'success', ...(errorClass ? { error_class: errorClass } : {}), context,
    });
    if (level === 'info') console.log(line); else console.error(line);
  };
  const out = { reports: [] as BacklogReport[], failed: [] as Array<{ brand_id: string; error_class: string }>, queued: 0 };
  for (const program of await (d?.programs ?? listPrograms)()) {
    if (program.fields.enabled !== true) continue;
    try {
      const r = await runBacklogForBrand(program, { ...deps, log });
      out.reports.push(r);
      out.queued += r.queued;
    } catch (err) {
      const errorClass = (err as Error)?.name || 'UnknownError';
      out.failed.push({ brand_id: program.brand_id, error_class: errorClass });
      log('error', 'brand_backlog_brand_failed', { brand_id: program.brand_id, message: String((err as Error)?.message ?? '').slice(0, 200) }, errorClass);
    }
  }
  return out;
}
