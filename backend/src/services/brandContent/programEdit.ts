import { z } from 'zod';

/**
 * Content program edits (BE1.4, BCE-02, BCE-23). The write-boundary contract and the diff that
 * becomes one history row. Pure.
 *
 * Autonomy: levels 1 and 2 are settable. Level 3 is shown in the admin as reserved and is refused
 * here with a 400, because nothing in the engine may publish without Ali's approval.
 */

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const time = z.string().regex(HHMM, 'Use 24-hour HH:MM, for example 07:45');

const slotSpec = z.object({
  day: z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
  slot_key: z.string().min(1).max(8),
  pillar: z.string().min(1).max(32),
  format: z.string().min(1).max(32),
  fallback_format: z.string().min(1).max(32).optional(),
  label: z.string().max(200).optional(),
  source: z.string().max(200).optional(),
  cta: z.string().max(16).optional(),
  also_publish: z.string().max(32).optional(),
});

const pillar = z.object({
  key: z.string().min(1).max(32),
  label: z.string().min(1).max(80),
  min_per_week: z.number().int().min(0).max(14),
  max_per_week: z.number().int().min(0).max(14),
}).refine((p) => p.min_per_week <= p.max_per_week, { message: 'min_per_week cannot exceed max_per_week' });

const cta = z.object({
  text: z.string().max(300),
  destination: z.string().url().max(500).nullable(),
  open_decision: z.boolean().optional(),
});

export const ProgramEditSchema = z.object({
  voice: z.record(z.string(), z.unknown()).optional(),
  pillars: z.array(pillar).max(12).optional(),
  slot_grid: z.object({
    slot_times_local: z.record(z.string().min(1).max(8), time),
    slots: z.array(slotSpec).max(28),
  }).refine(
    (g) => g.slots.every((s) => s.slot_key in g.slot_times_local),
    { message: 'Every slot_key needs a time in slot_times_local' },
  ).optional(),
  ctas: z.record(z.string().min(1).max(16), cta).optional(),
  approver_admin_id: z.string().uuid().nullable().optional(),
  // BE1.5: the LinkedIn member account the engine posts as. The route also checks it is a live account on this brand.
  channel_account_id: z.string().uuid().nullable().optional(),
  autonomy_level: z.union([z.literal(1), z.literal(2)], { message: 'Autonomy level must be 1 or 2; level 3 is reserved' }).optional(),
  link_placement: z.enum(['end_of_post', 'first_comment']).optional(),
  digest_time_local: time.optional(),
  daily_ai_cap_usd: z.number().min(0).max(100).optional(),
  // BE5.3 (M0 Q6): the ffmpeg clip cutter. Off by default; off means an accepted clip yields its clip spec only.
  clip_cutter_enabled: z.boolean().optional(),
  // BE6.2: who produces the brand's videos. They see briefs and deliver masters; they never approve or publish.
  producer_admin_ids: z.array(z.string().uuid()).max(10)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'A producer is listed twice' }).optional(),
}).strict().refine((e) => Object.keys(e).length > 0, { message: 'Nothing to change' });

export type ProgramEdit = z.infer<typeof ProgramEditSchema>;
export type ProgramFields = { [K in keyof ProgramEdit]-?: unknown };

/** Field-by-field before and after, for the fields whose value actually changes. Empty: no-op edit. */
export function diffProgram(current: Record<string, unknown>, edit: ProgramEdit): Record<string, { before: unknown; after: unknown }> {
  const out: Record<string, { before: unknown; after: unknown }> = {};
  for (const [key, after] of Object.entries(edit)) {
    const before = key === 'daily_ai_cap_usd' && current[key] != null ? Number(current[key]) : current[key];
    if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) out[key] = { before: before ?? null, after };
  }
  return out;
}
