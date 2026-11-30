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
import { Organization, AdminUser, ClientRequest, OrgMember, Enrollment } from '../../models';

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

/**
 * EP1.7 the company's own people: the owner and everyone on its roster (org_members), with name, email,
 * whether they manage the company, and whether they have signed in yet. Their own colleagues only: the
 * company id comes from the session (client) or the intake (staff).
 */
export interface RosterPerson { enrollmentId: string; name: string; email: string; manages: boolean; isOwner: boolean; inviteStatus: string }
export async function companyRoster(orgId: string): Promise<RosterPerson[]> {
  const org = await Organization.findByPk(orgId, { attributes: ['id', 'owner_enrollment_id'] });
  const members = await OrgMember.findAll({ where: { org_id: orgId }, attributes: ['enrollment_id', 'email', 'role', 'invite_status'], order: [['created_at', 'ASC']] });
  const ownerId = (org?.get('owner_enrollment_id') as string | null) || null;
  const ids = Array.from(new Set([ownerId, ...members.map((m) => m.enrollment_id)].filter((x): x is string => Boolean(x))));
  const people = ids.length ? await Enrollment.findAll({ where: { id: ids }, attributes: ['id', 'full_name', 'email'] }) : [];
  const byId = new Map(people.map((p) => [p.id as string, p]));
  const out: RosterPerson[] = [];
  const seen = new Set<string>();
  const add = (id: string | null, fallbackEmail: string, manages: boolean, inviteStatus: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    const p = byId.get(id);
    out.push({ enrollmentId: id, name: (p?.full_name as string) || fallbackEmail, email: (p?.email as string) || fallbackEmail, manages, isOwner: id === ownerId, inviteStatus });
  };
  add(ownerId, '', true, 'active');
  for (const m of members) add(m.enrollment_id ?? null, m.email, m.role === 'manager', m.invite_status);
  return out;
}

export async function staffRead(model: ModelStatic<Model>, orgId: string, where: Where = {}, opts: Omit<FindOptions, 'where'> = {}): Promise<Model[]> {
  return model.findAll({ ...opts, where: { ...where, org_id: orgId } });
}
