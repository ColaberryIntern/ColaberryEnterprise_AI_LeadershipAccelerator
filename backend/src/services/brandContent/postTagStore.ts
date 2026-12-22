import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { WorkflowError } from '../content/contentWorkflowService';
import { tagChoices } from './postKinds';
import type { ProgramView } from './programStore';

/**
 * Saving a post's tags (Release 5, W1): its kind, and its pillar and format when it went out without a plan slot.
 *
 * ONE STATEMENT. The row is written by a single INSERT ... ON CONFLICT DO UPDATE that sets only the keys that were sent,
 * so tagging the kind and, at the same moment, the format leaves both. No read-modify-write.
 *
 * IDEMPOTENT. The same tags twice give the same row (only updated_at and tagged_by move).
 *
 * REFUSED, NOTHING WRITTEN:
 *   - a value outside the brand's lists (400 ValidationError);
 *   - a post that is not this brand's live LinkedIn post (404 NotFound), so another brand's post id answers like a missing one.
 * FAILURE: a database error propagates; the route logs it and answers 500 with a sentence. Nothing retries; Ali taps again.
 */
export interface TagPatch { post_kind?: string | null; pillar?: string | null; format?: string | null }
export interface PostTags { post_kind: string | null; pillar: string | null; format: string | null }
export type TagKey = keyof TagPatch;
export const TAG_KEYS: readonly TagKey[] = ['post_kind', 'pillar', 'format'];

export interface PostTagStore {
  isLivePost(brandId: string, contentItemId: string): Promise<boolean>;
  upsert(brandId: string, contentItemId: string, patch: TagPatch, actorId: string | null): Promise<PostTags>;
}

/** Pure: the first value outside the brand's lists, as a sentence, or null. `null` clears a tag and is always allowed. */
export function invalidTag(program: Pick<ProgramView, 'fields'>, patch: TagPatch): string | null {
  const c = tagChoices(program);
  const lists: Record<TagKey, string[]> = { post_kind: c.post_kinds.map((x) => x.key), pillar: c.pillars.map((x) => x.key), format: c.formats.map((x) => x.key) };
  const names: Record<TagKey, string> = { post_kind: 'kind of post', pillar: 'pillar', format: 'format' };
  for (const k of TAG_KEYS) {
    const v = patch[k];
    if (v !== undefined && v !== null && !lists[k].includes(v)) return `"${v}" is not a ${names[k]} this brand uses.`;
  }
  return null;
}

export async function saveTags(
  program: Pick<ProgramView, 'brand_id' | 'fields'>, contentItemId: string, patch: TagPatch, actorId: string | null, store: PostTagStore = sequelizePostTagStore,
): Promise<PostTags> {
  const keys = TAG_KEYS.filter((k) => patch[k] !== undefined);
  if (keys.length === 0) throw new WorkflowError('Choose at least one tag.', 400, 'ValidationError');
  const bad = invalidTag(program, patch);
  if (bad) throw new WorkflowError(bad, 400, 'ValidationError');
  if (!(await store.isLivePost(program.brand_id, contentItemId))) throw new WorkflowError('That post is not one of this brand\'s live LinkedIn posts.', 404, 'NotFound');
  return store.upsert(program.brand_id, contentItemId, Object.fromEntries(keys.map((k) => [k, patch[k] ?? null])) as TagPatch, actorId);
}

export const sequelizePostTagStore: PostTagStore = {
  async isLivePost(brandId, contentItemId) {
    const rows = await sequelize.query(
      `SELECT 1 FROM content_items ci JOIN external_publications ep ON ep.content_item_id = ci.id
        WHERE ci.id = :contentItemId AND ci.brand_id = :brandId AND ep.provider LIKE 'linkedin%' AND ep.current_status = 'live' AND ep.published_at IS NOT NULL LIMIT 1`,
      { replacements: { brandId, contentItemId }, type: QueryTypes.SELECT },
    );
    return rows.length > 0;
  },
  async upsert(brandId, contentItemId, patch, actorId) {
    // Each key is set only when it was sent: the CASE keeps the stored value otherwise. One statement, so no lost update.
    const sent = (k: TagKey) => patch[k] !== undefined;
    const [row] = await sequelize.query<PostTags>(
      `INSERT INTO brand_content_post_tags (content_item_id, brand_id, post_kind, pillar, format, tagged_by, updated_at)
       VALUES (:contentItemId, :brandId, :post_kind, :pillar, :format, :actorId, NOW())
       ON CONFLICT (content_item_id) DO UPDATE SET
         post_kind = CASE WHEN :setKind THEN EXCLUDED.post_kind ELSE brand_content_post_tags.post_kind END,
         pillar = CASE WHEN :setPillar THEN EXCLUDED.pillar ELSE brand_content_post_tags.pillar END,
         format = CASE WHEN :setFormat THEN EXCLUDED.format ELSE brand_content_post_tags.format END,
         tagged_by = EXCLUDED.tagged_by, updated_at = NOW()
       RETURNING post_kind, pillar, format`,
      {
        replacements: {
          contentItemId, brandId, actorId, post_kind: patch.post_kind ?? null, pillar: patch.pillar ?? null, format: patch.format ?? null,
          setKind: sent('post_kind'), setPillar: sent('pillar'), setFormat: sent('format'),
        },
        type: QueryTypes.SELECT,
      },
    );
    return row;
  },
};
