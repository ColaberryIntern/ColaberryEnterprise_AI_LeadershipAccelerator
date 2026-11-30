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

export async function staffRead(model: ModelStatic<Model>, orgId: string, where: Where = {}, opts: Omit<FindOptions, 'where'> = {}): Promise<Model[]> {
  return model.findAll({ ...opts, where: { ...where, org_id: orgId } });
}
