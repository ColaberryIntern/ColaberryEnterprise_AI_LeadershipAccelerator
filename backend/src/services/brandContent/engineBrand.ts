/**
 * THE ONE PLACE THE BRAND'S NAME LIVES (M0 Q1). Ali chose "Split the Work" on 2026-12-11, named
 * after his Human / Agent Split method; it replaced the placeholder "The Workflow Architect".
 * Nothing else in the engine hard-codes the name.
 *
 * Its own file so the public pages and the visitor tracker can read the name without loading the seed plan, which opens
 * the database.
 */
export const ENGINE_BRAND = {
  slug: 'split-the-work',
  name: 'Split the Work',
  timezone: 'America/Chicago',
  tenantSlug: 'colaberry',
} as const;
