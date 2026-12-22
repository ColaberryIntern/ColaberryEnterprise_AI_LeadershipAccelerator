import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { attachExistingAsset } from '../media/mediaAssetService';
import brandProfile from './seedData/brand_profile.json';
import { ENGINE_BRAND } from './brandContentSeedPlan';
import { DEFAULT_DISCLOSURE_LINE } from './crossPostRule';
import { mintVideoLinks, type VideoLinks } from './trackedLinks';
import { buildYoutubePackage, validateYoutubePackage, type PackageBrief, type PackageCheck, type PackageContext, type YoutubePackage } from './youtubePackage';

/**
 * Cross-post a delivered master (BE6.3, BCE-42 to BCE-44). Runs after deliverMaster, on every delivery including a
 * repeat of the same master, so a failed run is finished by delivering again.
 *
 *   1. YouTube: make the video's two tracked links (BE7.1), then build the package from the brief and store it on the brief (video_briefs.package). The producer uploads
 *      it by hand (handoff, BE6.4); nothing here calls YouTube.
 *   2. LinkedIn, natively from the same master: mark the slot's draft with the brief's host and disclosure line, so
 *      approval refuses an avatar post without the disclosure (crossPostRule.ts), then attach the master file to it.
 *
 * ONLY WHILE THE POST IS EDITABLE: the draft is marked and the file attached only while the post is draft,
 * ready_for_review or changes_requested. Once Ali has approved it, the approved post is left exactly as he saw it, and
 * the outcome says so; the master is still in the library to attach from the composer.
 *
 * A LINK MASTER is not attached: a link has no bytes to post natively (attachExistingAsset refuses links, 422). The
 * outcome asks for the MP4 instead.
 *
 * IDEMPOTENT: the links are the same two every time (trackedLinks.ts); the package is a pure function of the brief and them; the metadata update writes the same values; the attach is
 * idempotent by (item, asset) with a unique index behind it.
 *
 * FAILURE: links that cannot be made never hold up the video: the package is saved without them and its check says so
 * (missing_link); delivering again fills them in. deliverMaster has already committed. An error here is returned to the caller, which logs it with its class
 * and still answers 200 with the delivery; delivering the same master again re-runs this step. Not handled: a slot
 * whose post was rejected and redrafted (the new draft is picked up by the next delivery).
 */

export const EDITABLE_ITEM_STATUSES = ['draft', 'ready_for_review', 'changes_requested'] as const;

export interface CrossPostBrief extends PackageBrief {
  tenant_id: string;
  local_date: string;
  series_key: string;
  status: string;
  master_asset_id: string | null;
  master_kind: string | null;
  content_item_id: string | null;
  item_status: string | null;
}

export interface CrossPostStore {
  brief(brandId: string, briefId: string): Promise<CrossPostBrief | null>;
  savePackage(brandId: string, briefId: string, pkg: YoutubePackage): Promise<boolean>;
  markDraft(itemId: string, host: 'real' | 'avatar', disclosureLine: string): Promise<boolean>;
  attach(itemId: string, assetId: string): Promise<{ alreadyAttached: boolean }>;
}

export type LinkedInOutcome = 'attached' | 'already_attached' | 'no_post' | 'not_editable' | 'link_master' | 'no_master';

export interface CrossPostOutcome {
  package: YoutubePackage;
  package_check: PackageCheck;
  linkedin: LinkedInOutcome;
  content_item_id: string | null;
  note: string | null;
}

export function packageContext(): PackageContext {
  return {
    brand_name: ENGINE_BRAND.name,
    playlists: brandProfile.youtube?.playlists ?? [],
    disclosure_line: brandProfile.avatar?.disclosure_line || DEFAULT_DISCLOSURE_LINE,
  };
}

const NOTES: Record<Exclude<LinkedInOutcome, 'attached' | 'already_attached'>, string> = {
  no_post: 'This slot has no LinkedIn post yet, so nothing was attached.',
  not_editable: 'The LinkedIn post is already approved or past review, so it was left as approved. Attach the master from the composer if it should carry the video.',
  link_master: 'A link cannot be posted natively on LinkedIn. Upload the MP4 to post the same video there.',
  no_master: 'No master is attached to this brief yet.',
};

export type VideoLinker = (p: { tenantId: string; brandId: string; briefId: string; localDate: string; seriesKey: string }) => Promise<VideoLinks>;

async function linksFor(brandId: string, briefId: string, brief: CrossPostBrief, linker: VideoLinker): Promise<VideoLinks | null> {
  try {
    return await linker({ tenantId: brief.tenant_id, brandId, briefId, localDate: brief.local_date, seriesKey: brief.series_key });
  } catch (err) {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'error', service: 'brand_content', event: 'video_links_failed', outcome: 'partial',
      error_class: (err as Error)?.name || 'UnknownError', context: { brand_id: brandId, brief_id: briefId, message: String((err as Error)?.message ?? '').slice(0, 200) },
    }));
    return null;
  }
}

export async function crossPostMaster(
  brandId: string, briefId: string, store: CrossPostStore = sqlCrossPostStore, ctx: PackageContext = packageContext(), linker: VideoLinker = (p) => mintVideoLinks(p),
): Promise<CrossPostOutcome | null> {
  const brief = await store.brief(brandId, briefId);
  if (!brief || brief.status !== 'delivered') return null;
  const links = await linksFor(brandId, briefId, brief, linker);
  const pkg = buildYoutubePackage(brief, ctx, links);
  const check = validateYoutubePackage(pkg, brief, ctx);
  if (!links) {
    check.ok = false;
    check.problems.push({ field: 'description', rule: 'missing_link', message: 'The tracked links could not be made, so the description has none. Deliver the same master again to add them.' });
  }
  await store.savePackage(brandId, briefId, pkg);

  const done = (linkedin: LinkedInOutcome): CrossPostOutcome => ({
    package: pkg, package_check: check, linkedin, content_item_id: brief.content_item_id,
    note: linkedin === 'attached' || linkedin === 'already_attached' ? null : NOTES[linkedin],
  });
  if (!brief.master_asset_id) return done('no_master');
  if (brief.master_kind === 'link') return done('link_master');
  if (!brief.content_item_id) return done('no_post');
  if (!EDITABLE_ITEM_STATUSES.includes(brief.item_status as typeof EDITABLE_ITEM_STATUSES[number])) return done('not_editable');

  const line = (brief.disclosure_line || ctx.disclosure_line || DEFAULT_DISCLOSURE_LINE).trim();
  // Mark first: if the attach then fails, approval already applies the avatar rule to this post.
  if (!(await store.markDraft(brief.content_item_id, brief.host, line))) return done('not_editable');
  const attached = await store.attach(brief.content_item_id, brief.master_asset_id);
  return done(attached.alreadyAttached ? 'already_attached' : 'attached');
}

interface BriefRow {
  tenant_id: string; local_date: string; series_key: string;
  series_name: string; host: 'real' | 'avatar'; format: 'short' | 'long_form'; hook: string; on_screen_text: string[] | null; next_step: string;
  length_s_min: number; disclosure_line: string | null; status: string; master_asset_id: string | null; master_kind: string | null;
  content_item_id: string | null; item_status: string | null;
}

export const sqlCrossPostStore: CrossPostStore = {
  async brief(brandId, briefId) {
    const rows = await sequelize.query<BriefRow>(
      `SELECT b.tenant_id, to_char(b.local_date, 'YYYY-MM-DD') AS local_date, b.series_key, b.series_name, b.host, b.format, b.hook, b.on_screen_text, b.next_step, b.length_s_min, b.disclosure_line, b.status,
              b.master_asset_id, a.kind AS master_kind, s.content_item_id, ci.status AS item_status
         FROM video_briefs b
         LEFT JOIN media_assets a ON a.id = b.master_asset_id
         LEFT JOIN content_plan_slots s ON s.id = b.slot_id
         LEFT JOIN content_items ci ON ci.id = s.content_item_id
        WHERE b.id = :briefId AND b.brand_id = :brandId`,
      { replacements: { brandId, briefId }, type: QueryTypes.SELECT },
    );
    const r = rows[0];
    return r ? { ...r, on_screen_text: Array.isArray(r.on_screen_text) ? r.on_screen_text : [], length_s_min: Number(r.length_s_min) } : null;
  },
  async savePackage(brandId, briefId, pkg) {
    const [, count] = await sequelize.query(
      `UPDATE video_briefs SET package = CAST(:pkg AS JSONB), updated_at = NOW() WHERE id = :briefId AND brand_id = :brandId AND status = 'delivered'`,
      { replacements: { brandId, briefId, pkg: JSON.stringify(pkg) }, type: QueryTypes.UPDATE },
    );
    return Number(count) > 0;
  },
  async markDraft(itemId, host, disclosureLine) {
    const [, count] = await sequelize.query(
      `UPDATE content_items
          SET metadata = jsonb_set(jsonb_set(metadata, '{draft,host}', to_jsonb(CAST(:host AS TEXT))), '{draft,disclosure_line}', to_jsonb(CAST(:line AS TEXT))),
              updated_at = NOW()
        WHERE id = :itemId AND metadata -> 'draft' IS NOT NULL AND status IN (:editable)`,
      { replacements: { itemId, host, line: disclosureLine, editable: [...EDITABLE_ITEM_STATUSES] }, type: QueryTypes.UPDATE },
    );
    return Number(count) > 0;
  },
  async attach(itemId, assetId) {
    const out = await attachExistingAsset({ contentItemId: itemId, mediaAssetId: assetId });
    return { alreadyAttached: out.alreadyAttached };
  },
};
