/**
 * Enrollment targets (AO5.2). Leadership sets one for a period; every edit is a NEW row with who set it and when
 * (append-only), so the history is the rows. The target for a day is the latest-set row whose period covers it.
 *
 *   TargetInput      Zod: a label, a whole-number target (1 to 100,000), a period (ends on or after it starts, at most
 *                    a year long, ending today or later), an assumed conversion rate from 0.0001 to 1, an optional note.
 *   mayEditTargets   leadership only: mgmt_role owner or admin, or a legacy admin with no mgmt_role. Never the agent.
 */
import { Op } from 'sequelize';
import { z } from 'zod';
import AdmissionsOpsTarget from '../../../models/AdmissionsOpsTarget';

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31.').refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'Not a real date.');
const DAY = 86_400_000;

export function targetInput(today: string) {
  return z.object({
    label: z.string().trim().min(1).max(80),
    target: z.number().int().min(1).max(100_000),
    starts_on: IsoDate,
    ends_on: IsoDate,
    // At least 0.0001: the column keeps four decimals, so anything smaller would be stored as 0 and planTarget would
    // refuse it, taking Today down until a new target was set.
    assumed_rate: z.number().gte(0.0001, 'The assumed rate must be at least 0.01%.').lte(1),
    note: z.string().trim().max(500).optional(),
  }).strict()
    .refine((t) => t.ends_on >= t.starts_on, { message: 'The period must end on or after it starts.', path: ['ends_on'] })
    .refine((t) => Date.parse(`${t.ends_on}T00:00:00Z`) - Date.parse(`${t.starts_on}T00:00:00Z`) <= 366 * DAY, { message: 'A target period is at most a year.', path: ['ends_on'] })
    .refine((t) => t.ends_on >= today, { message: 'The period must end today or later.', path: ['ends_on'] });
}
export type TargetInput = z.infer<ReturnType<typeof targetInput>>;

export interface TargetRow { id: string; label: string; target: number; starts_on: string; ends_on: string; assumed_rate: number; set_by: string; set_at: string; note: string | null }

const out = (r: AdmissionsOpsTarget): TargetRow => ({
  id: r.id, label: r.label, target: r.target, starts_on: r.starts_on, ends_on: r.ends_on, assumed_rate: Number(r.assumed_rate),
  set_by: r.set_by, set_at: new Date(r.set_at).toISOString(), note: r.note ?? null,
});

/** Leadership: owner or admin management roles, or a legacy admin token with no mgmt_role. */
export function mayEditTargets(admin: { role?: string; mgmt_role?: string } | undefined, actor: 'agent' | 'person'): boolean {
  if (actor === 'agent' || !admin) return false;
  if (admin.mgmt_role) return admin.mgmt_role === 'owner' || admin.mgmt_role === 'admin';
  return admin.role === 'admin' || admin.role === 'super_admin';
}

export async function currentTarget(today: string): Promise<TargetRow | null> {
  const row = await AdmissionsOpsTarget.findOne({ where: { starts_on: { [Op.lte]: today }, ends_on: { [Op.gte]: today } }, order: [['set_at', 'DESC']] });
  return row ? out(row) : null;
}

export async function listTargets(limit = 20): Promise<TargetRow[]> {
  return (await AdmissionsOpsTarget.findAll({ order: [['set_at', 'DESC']], limit })).map(out);
}

export async function saveTarget(input: TargetInput, setBy: string): Promise<TargetRow> {
  const row = await AdmissionsOpsTarget.create({ ...input, note: input.note ?? null, set_by: setBy });
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'admissions_ops_target_set', outcome: 'success',
    context: { id: row.id, target: input.target, starts_on: input.starts_on, ends_on: input.ends_on, set_by: setBy } }));
  return out(row);
}
