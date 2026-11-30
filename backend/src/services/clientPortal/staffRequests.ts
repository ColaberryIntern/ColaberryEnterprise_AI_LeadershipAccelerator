/**
 * Staff side of "needed from you" (EP1.5): staff ask the client for an item (owner, due date), mark it
 * accepted when it arrives, and decide whether the client sees it. Same rules as milestones: every query
 * scoped to one company, another company's id is 404, create is idempotent on (org_id, client_key).
 */
import { z } from 'zod';
import { QueryTypes, type Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientRequest } from '../../models';
import { REQUEST_STATUSES } from '../../db/clientPortalTableSpecs';
import { staffRead } from './clientPortalReads';
import { ymd } from './staffMilestones';

export const requestFields = z.object({
  title: z.string().trim().min(1).max(200),
  detail: z.string().trim().max(2000).nullable().optional(),
  ownerName: z.string().trim().max(120).nullable().optional(),
  dueOn: ymd.nullable().optional(),
  status: z.enum(REQUEST_STATUSES).optional(),
  clientVisible: z.boolean().optional(),
});
export const createRequestSchema = requestFields.extend({ clientKey: z.string().trim().min(1).max(64).optional() }).strict();
export const updateRequestSchema = requestFields.partial().strict().refine((p) => Object.keys(p).length > 0, 'Nothing to change');
export type CreateRequest = z.infer<typeof createRequestSchema>;
export type UpdateRequest = z.infer<typeof updateRequestSchema>;

export interface StaffRequest { id: string; title: string; detail: string | null; ownerName: string | null; dueOn: string | null; status: string; clientVisible: boolean }

export class RequestNotFound extends Error {
  readonly name = 'RequestNotFound';
  readonly status = 404;
  constructor() { super('Request not found'); }
}

const v = (m: Model, k: string) => m.get(k) as never;
const toStaff = (r: Model): StaffRequest => ({
  id: v(r, 'id'), title: v(r, 'title'), detail: v(r, 'detail'), ownerName: v(r, 'owner_name'), dueOn: v(r, 'due_on'), status: v(r, 'status'), clientVisible: v(r, 'client_visible'),
});
const COLUMNS: Record<keyof UpdateRequest, string> = {
  title: 'title', detail: 'detail', ownerName: 'owner_name', dueOn: 'due_on', status: 'status', clientVisible: 'client_visible',
};

export async function listRequests(orgId: string): Promise<StaffRequest[]> {
  return (await staffRead(ClientRequest, orgId, {}, { order: [['due_on', 'ASC NULLS LAST'], ['created_at', 'ASC']] })).map(toStaff);
}

export async function createRequest(orgId: string, input: CreateRequest): Promise<{ created: boolean; request: StaffRequest }> {
  const inserted = await sequelize.query<{ id: string }>(
    `INSERT INTO client_requests (org_id, title, detail, owner_name, due_on, status, client_visible, client_key)
     VALUES (:orgId, :title, :detail, :ownerName, :dueOn, :status, :clientVisible, :clientKey)
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING
     RETURNING id`,
    {
      type: QueryTypes.SELECT,
      replacements: {
        orgId, title: input.title, detail: input.detail ?? null, ownerName: input.ownerName ?? null, dueOn: input.dueOn ?? null,
        status: input.status ?? 'open', clientVisible: input.clientVisible ?? false, clientKey: input.clientKey ?? null,
      },
    },
  );
  const where = inserted.length ? { id: inserted[0].id } : { client_key: input.clientKey };
  const row = await ClientRequest.findOne({ where: { ...where, org_id: orgId } });
  if (!row) throw new RequestNotFound();
  return { created: inserted.length > 0, request: toStaff(row) };
}

export async function updateRequest(orgId: string, id: string, patch: UpdateRequest): Promise<StaffRequest> {
  const row = await ClientRequest.findOne({ where: { id, org_id: orgId } });
  if (!row) throw new RequestNotFound();
  const changes: Record<string, unknown> = { updated_at: new Date() };
  for (const [k, col] of Object.entries(COLUMNS) as Array<[keyof UpdateRequest, string]>) if (patch[k] !== undefined) changes[col] = patch[k];
  await row.update(changes);
  return toStaff(row);
}

export async function deleteRequest(orgId: string, id: string): Promise<void> {
  const n = await ClientRequest.destroy({ where: { id, org_id: orgId } });
  if (n === 0) throw new RequestNotFound();
}
