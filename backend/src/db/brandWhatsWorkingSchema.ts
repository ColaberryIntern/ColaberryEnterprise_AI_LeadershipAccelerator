/**
 * Release 5 ("what's working") tables, kept out of ensureBrandContentSchema.ts so that file stays under the size ceiling.
 * ensureBrandContentSchema runs these statements and checks these columns with its own, in the same pass.
 *
 * - brand_content_post_tags (W1): what kind of post each published post is, and its pillar and format when it went out
 *   without a plan slot (a composer post). A row of its own, not a key in content_items.metadata: composerService,
 *   approvalQueue and contentApprovalService rewrite the whole metadata object, so a tag kept there could be erased by them.
 *   Written by one INSERT ... ON CONFLICT statement, so two writes of different keys both stand.
 *
 * - brand_content_grid_proposals (W4): a grid change drafted from two weeks of results, waiting for Ali. Applied only by
 *   programStore.applyEdit when he approves (that is the program_edits row); "expired" is derived on read, never stored.
 *   UNIQUE per (brand, slot, field, from, to, week), so the Monday job's 15-minute ticks write it once.
 *
 * Additive only: no existing table is altered. Ali allowed the new tables on 2026-12-22.
 */
export const WHATS_WORKING_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS brand_content_post_tags (
     content_item_id UUID PRIMARY KEY REFERENCES content_items(id) ON DELETE CASCADE,
     brand_id UUID NOT NULL REFERENCES brands(id),
     post_kind VARCHAR(32),
     pillar VARCHAR(40),
     format VARCHAR(24),
     tagged_by UUID,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_brand_content_post_tags_brand ON brand_content_post_tags (brand_id)`,
  `CREATE TABLE IF NOT EXISTS brand_content_grid_proposals (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     week_start DATE NOT NULL,
     slot_key VARCHAR(16) NOT NULL,
     field VARCHAR(16) NOT NULL CONSTRAINT brand_content_grid_proposals_field_check CHECK (field IN ('pillar', 'format')),
     from_value VARCHAR(40) NOT NULL,
     to_value VARCHAR(40) NOT NULL,
     reason TEXT NOT NULL,
     evidence JSONB NOT NULL,
     state VARCHAR(12) NOT NULL DEFAULT 'pending' CONSTRAINT brand_content_grid_proposals_state_check CHECK (state IN ('pending', 'approved', 'dismissed')),
     decided_by UUID,
     decided_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_content_grid_proposals_key ON brand_content_grid_proposals (brand_id, slot_key, field, from_value, to_value, week_start)`,
];

export const WHATS_WORKING_REQUIRED_COLUMNS: Record<string, string[]> = {
  brand_content_post_tags: ['content_item_id', 'brand_id', 'post_kind', 'pillar', 'format', 'tagged_by', 'updated_at'],
  brand_content_grid_proposals: [
    'id', 'brand_id', 'week_start', 'slot_key', 'field', 'from_value', 'to_value', 'reason', 'evidence', 'state', 'decided_by', 'decided_at', 'created_at',
  ],
};
