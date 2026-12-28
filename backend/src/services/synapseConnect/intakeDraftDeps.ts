import { Op, QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { sequelizeDraftStore, type DraftDeps } from './intakeDraft';
import { draftCompany } from './draftCompany';
import { logConnect } from './connectLog';

/**
 * SC9.1: the production wiring for intakeDraft.ts. Intake modules load lazily, so mounting the card claim does not pull
 * the whole intake service (and its schedulers' imports) in at boot.
 */
async function intakeModel() {
  return (await import('../../models/EnterpriseIntake')).default;
}

export const defaultDraftDeps: DraftDeps = {
  store: sequelizeDraftStore,
  async loadCard(sessionId) {
    const res = await sequelize.query(
      'SELECT answer_text, profile, selected_key, inputs, lead_id FROM connect_sessions WHERE id = :id',
      { replacements: { id: sessionId }, type: QueryTypes.SELECT },
    );
    const row = (res as Array<{ answer_text: string | null; profile: unknown; selected_key: string | null; inputs: unknown; lead_id: number | null }>)[0];
    return row ?? null;
  },
  async loadPerson(enrollmentId) {
    const { Enrollment } = await import('../../models');
    const e = await Enrollment.findByPk(enrollmentId, { attributes: ['full_name', 'email', 'company'] });
    if (!e) return null;
    // Degrade, never fail: a failed organization lookup leaves company blank (the person types it on "About you"), so the
    // draft is still made at the claim. Logged with its error class.
    let org: { name: string; has_real_name: boolean } | null = null;
    if (!(e.company || '').trim()) {
      try {
        org = await (await import('../portalSettingsService')).managedOrgFor(enrollmentId);
      } catch (err) {
        logConnect({ level: 'warn', event: 'synapse_connect_draft_company_lookup_failed', correlationId: 'draft-prefill', outcome: 'partial',
          errorClass: (err as Error)?.name || 'UnknownError', context: { enrollment_id: enrollmentId } });
      }
    }
    return { fullName: e.full_name, email: e.email, company: draftCompany(e.company, org) };
  },
  async orgIdFor(enrollmentId) {
    const { managedOrgIdFor } = await import('../portalSettingsService');
    return managedOrgIdFor(enrollmentId);
  },
  async accountHasIntake(orgId, email) {
    const EnterpriseIntake = await intakeModel();
    const where = orgId ? { [Op.or]: [{ org_id: orgId }, { email }] } : { email };
    return (await EnterpriseIntake.findOne({ where, attributes: ['id'] })) !== null;
  },
  async existingIntakeFor(leadId, email) {
    const EnterpriseIntake = await intakeModel();
    const where = leadId !== null ? { [Op.or]: [{ lead_id: leadId }, { email }] } : { email };
    const hit = await EnterpriseIntake.findOne({ where, attributes: ['id'], order: [['created_at', 'DESC']] });
    return hit ? String(hit.id) : null;
  },
  async createIntake(answers) {
    const { createEnterpriseIntake, intakeFormSchema } = await import('../enterpriseIntake/enterpriseIntakeService');
    const created = await createEnterpriseIntake(intakeFormSchema.parse(answers), { ipAddress: null, userAgent: null });
    return created.token;
  },
};
