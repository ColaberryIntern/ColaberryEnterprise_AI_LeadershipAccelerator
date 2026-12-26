import { z } from 'zod';

export const updateLeadSchema = z.object({
  status: z.enum(['new', 'contacted', 'qualified', 'enrolled', 'lost']).optional(),
  interest_level: z.string().max(50).optional(),
  notes: z.string().max(10000).optional(),
  assigned_admin: z.string().uuid().nullable().optional(),
});

export const leadFilterSchema = z.object({
  status: z.enum(['new', 'contacted', 'qualified', 'enrolled', 'lost']).optional(),
  search: z.string().max(255).optional(),
  source: z.string().max(100).optional(),
  // Website/origin filter: comma-separated leadSourceGroups keys. Kept apart
  // from `source` above, which filters form_type despite its name.
  website: z.string().max(300).optional(),
  // SC2.3: one Synapse Connect field source (an event, a walk) by slug. Malformed is a 400; an unknown slug lists none.
  field_source: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,159}$/).optional(),
  temperature: z.enum(['cold', 'cool', 'warm', 'hot', 'qualified']).optional(),
  scoreMin: z.coerce.number().int().min(0).optional(),
  scoreMax: z.coerce.number().int().max(200).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  sort: z.enum(['created_at', 'updated_at', 'name', 'email', 'status', 'lead_score', 'priority']).optional(),
  order: z.enum(['ASC', 'DESC']).optional(),
});

/**
 * Body for POST /api/admin/leads/apollo-import.
 *
 * `commit` defaults to false so a mis-fired request reports rather than writes.
 * `limit` is additionally clamped to MAX_CONTACTS_PER_RUN in the service, so a
 * crafted request cannot turn one call into an unbounded walk of the account.
 */
export const apolloImportSchema = z.object({
  labelIds: z.array(z.string().max(64)).max(50).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  startPage: z.coerce.number().int().min(1).max(1000).optional(),
  commit: z.coerce.boolean().optional(),
});

export type ApolloImportInput = z.infer<typeof apolloImportSchema>;

/**
 * Body for PUT /api/admin/leads/view-preference.
 *
 * `locked: false` with no websites is the "forget my settings" case, handled in
 * the controller. Keys are validated against the real group list in
 * sanitizeWebsiteKeys, so an unknown key is dropped rather than filtering the
 * rep's queue down to nothing.
 */
export const leadViewPreferenceSchema = z.object({
  websites: z.array(z.string().max(64)).max(30).optional(),
  locked: z.boolean().optional(),
});

export type LeadViewPreferenceInput = z.infer<typeof leadViewPreferenceSchema>;
