/**
 * Staff side of the client's milestone plan (EP1.3). Staff add, date, reorder, mark and show or hide
 * milestones; the client sees only the ones marked client_visible (clientMilestones.ts, through the wall).
 *
 * Every query is scoped to one company (org_id), so a staff action on company A can never touch company
 * B's rows, even with B's milestone id. Create is idempotent on (org_id, client_key): a double click with
 * the same key returns the first row instead of making a second. Failure modes: invalid input is rejected
 * by the Zod schemas in the route (400); an id that is not this company's milestone is 404; database
 * errors propagate to the route's error handler (500).
 */
import { z } from 'zod';
import { QueryTypes, type Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientMilestone } from '../../models';
import { MILESTONE_STATUSES } from '../../db/clientPortalTableSpecs';
import { staffRead } from './clientPortalReads';

// Round-trip check: JavaScript quietly turns 2026-02-30 into March 2, so a date is real only if it survives the trip.
export const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, 'Not a real date');

export const milestoneFields = z.object({
  title: z.string().trim().min(1).max(200),
  dueOn: ymd.nullable().optional(),
  status: z.enum(MILESTONE_STATUSES).optional(),
  whatYouSee: z.string().trim().max(2000).nullable().optional(),
  position: z.number().int().min(0).max(10_000).optional(),
  clientVisible: z.boolean().optional(),
});
export const createMilestoneSchema = milestoneFields.extend({ clientKey: z.string().trim().min(1).max(64).optional() }).strict();
export const updateMilestoneSchema = milestoneFields.partial().strict().refine((p) => Object.keys(p).length > 0, 'Nothing to change');

export type CreateMilestone = z.infer<typeof createMilestoneSchema>;
export type UpdateMilestone = z.infer<typeof updateMilestoneSchema>;

export interface StaffMilestone {
  id: string; title: string; dueOn: string | null; status: string; whatYouSee: string | null; position: number; clientVisible: boolean; updatedAt: string;
}

export class MilestoneNotFound extends Error {
  readonly name = 'MilestoneNotFound';
  readonly status = 404;
  constructor() { super('Milestone not found'); }
}

const v = (m: Model, k: string) => m.get(k) as never;
export const toStaffMilestone = (m: Model): StaffMilestone => ({
  id: v(m, 'id'), title: v(m, 'title'), dueOn: v(m, 'due_on'), status: v(m, 'status'), whatYouSee: v(m, 'what_you_see'),
  position: v(m, 'position'), clientVisible: v(m, 'client_visible'), updatedAt: new Date(v(m, 'updated_at')).toISOString(),
});

const COLUMNS: Record<keyof UpdateMilestone, string> = {
  title: 'title', dueOn: 'due_on', status: 'status', whatYouSee: 'what_you_see', position: 'position', clientVisible: 'client_visible',
};

export async function listMilestones(orgId: string): Promise<StaffMilestone[]> {
  const rows = await staffRead(ClientMilestone, orgId, {}, { order: [['position', 'ASC'], ['due_on', 'ASC NULLS LAST'], ['created_at', 'ASC']] });
  return rows.map(toStaffMilestone);
}

export async function createMilestone(orgId: string, input: CreateMilestone): Promise<{ created: boolean; milestone: StaffMilestone }> {
  const inserted = await sequelize.query<{ id: string }>(
    `INSERT INTO client_milestones (org_id, title, due_on, status, what_you_see, position, client_visible, client_key)
     VALUES (:orgId, :title, :dueOn, :status, :whatYouSee, :position, :clientVisible, :clientKey)
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING
     RETURNING id`,
    {
      type: QueryTypes.SELECT,
      replacements: {
        orgId, title: input.title, dueOn: input.dueOn ?? null, status: input.status ?? 'planned', whatYouSee: input.whatYouSee ?? null,
        position: input.position ?? 0, clientVisible: input.clientVisible ?? false, clientKey: input.clientKey ?? null,
      },
    },
  );
  const where = inserted.length ? { id: inserted[0].id } : { client_key: input.clientKey };
  const row = await ClientMilestone.findOne({ where: { ...where, org_id: orgId } });
  if (!row) throw new MilestoneNotFound();
  return { created: inserted.length > 0, milestone: toStaffMilestone(row) };
}

export async function updateMilestone(orgId: string, id: string, patch: UpdateMilestone): Promise<StaffMilestone> {
  const row = await ClientMilestone.findOne({ where: { id, org_id: orgId } });
  if (!row) throw new MilestoneNotFound();
  const changes: Record<string, unknown> = { updated_at: new Date() };
  for (const [k, col] of Object.entries(COLUMNS) as Array<[keyof UpdateMilestone, string]>) if (patch[k] !== undefined) changes[col] = patch[k];
  await row.update(changes);
  return toStaffMilestone(row);
}

export async function deleteMilestone(orgId: string, id: string): Promise<void> {
  const n = await ClientMilestone.destroy({ where: { id, org_id: orgId } });
  if (n === 0) throw new MilestoneNotFound();
}
