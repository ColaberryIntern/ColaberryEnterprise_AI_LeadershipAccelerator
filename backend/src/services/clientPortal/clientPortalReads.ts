/**
 * The wall (EP1.1): the ONLY way client-facing code reads client portal tables.
 *
 * `clientRead` / `clientFindOne` always add `org_id = <the caller's company>` and `client_visible = true`,
 * written AFTER the caller's own conditions so a caller can never override them. A row staff have not
 * marked client-visible, or another company's row, cannot come back from here.
 *
 * Staff code uses `staffRead`, which scopes by company but not by visibility. Client services must not
 * import the models directly; clientPortalWall.test.ts enforces that by reading the source.
 */
import type { FindOptions, Model, ModelStatic, WhereOptions } from 'sequelize';
import { Organization, AdminUser, ClientRequest } from '../../models';

type Where = Record<string, unknown>;

function walled(orgId: string, where: Where = {}): WhereOptions {
  return { ...where, org_id: orgId, client_visible: true };
}

export async function clientRead(model: ModelStatic<Model>, orgId: string, where: Where = {}, opts: Omit<FindOptions, 'where'> = {}): Promise<Model[]> {
  return model.findAll({ ...opts, where: walled(orgId, where) });
}

export async function clientFindOne(model: ModelStatic<Model>, orgId: string, where: Where = {}, opts: Omit<FindOptions, 'where'> = {}): Promise<Model | null> {
  return model.findOne({ ...opts, where: walled(orgId, where) });
}

/** The caller's own company name (the org comes from the session, so this is never another company's). */
export async function companyName(orgId: string): Promise<string | null> {
  const org = await Organization.findByPk(orgId, { attributes: ['name'] });
  return (org?.name as string | undefined) || null;
}

/**
 * Display names for staff the company may see. Only ids taken from client_visible client_team rows are
 * passed in, and only the display name leaves (never email, role or login fields).
 */
export async function staffDisplayNames(adminIds: string[]): Promise<Map<string, string>> {
  if (adminIds.length === 0) return new Map();
  const rows = await AdminUser.findAll({ where: { id: adminIds }, attributes: ['id', 'display_name'] });
  return new Map(rows.map((r) => [r.id as string, (r.display_name as string | null) || 'Colaberry team']));
}

/**
 * A client answered a request with a file: open -> submitted ("sent, waiting on us"). Only this company's
 * client-visible request, and only from open, so a repeat upload or an accepted request is unchanged.
 */
export async function markRequestSubmitted(orgId: string, requestId: string): Promise<void> {
  await ClientRequest.update({ status: 'submitted', updated_at: new Date() }, { where: { id: requestId, org_id: orgId, client_visible: true, status: 'open' } });
}

export async function staffRead(model: ModelStatic<Model>, orgId: string, where: Where = {}, opts: Omit<FindOptions, 'where'> = {}): Promise<Model[]> {
  return model.findAll({ ...opts, where: { ...where, org_id: orgId } });
}
