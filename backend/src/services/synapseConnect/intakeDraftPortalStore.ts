import { sequelize } from '../../config/database';
import { QueryTypes } from 'sequelize';
import { EnterpriseIntakeDraft } from '../../models/synapseConnectModels';

/**
 * SC9.2: the reads and the one write the client site's intake makes on a draft. The read goes through the model; the
 * save is raw SQL on purpose: `answers = answers || :slice` merges one step into the stored JSONB in a single
 * statement (no read-modify-write race between two tabs), and `promoted_intake_id IS NULL` refuses a save once the
 * draft became an intake. The same slice saved twice leaves the same answers (idempotent PUT).
 */
export interface PortalDraft {
  id: string;
  org_id: string | null;
  answers: Record<string, unknown>;
  promoted_intake_id: string | null;
  /** SC9.3: the card visit the draft came from (null when the claim found no visit). */
  source_session_id: string | null;
}

export interface DraftPortalStore {
  findByEnrollment(enrollmentId: string): Promise<PortalDraft | null>;
  /** True when the slice was saved; false when the draft is already promoted (or gone). */
  saveSlice(draftId: string, slice: Record<string, unknown>): Promise<boolean>;
  /** SC9.3: has the demo started for this (promoted) intake? */
  demoStarted(intakeId: string): Promise<boolean>;
}

export const sequelizeDraftPortalStore: DraftPortalStore = {
  async findByEnrollment(enrollmentId) {
    const row = await EnterpriseIntakeDraft.findOne({
      where: { enrollment_id: enrollmentId },
      attributes: ['id', 'org_id', 'answers', 'promoted_intake_id', 'source_session_id'],
    });
    if (!row) return null;
    return { id: row.id, org_id: row.org_id, answers: row.answers || {}, promoted_intake_id: row.promoted_intake_id, source_session_id: row.source_session_id };
  },
  async saveSlice(draftId, slice) {
    const res = await sequelize.query(
      `UPDATE enterprise_intake_drafts SET answers = answers || CAST(:slice AS JSONB), updated_at = NOW()
       WHERE id = :id AND promoted_intake_id IS NULL RETURNING id`,
      { replacements: { id: draftId, slice: JSON.stringify(slice) }, type: QueryTypes.SELECT },
    );
    return Array.isArray(res) && res.length === 1;
  },
  async demoStarted(intakeId) {
    const { default: EnterpriseIntake } = await import('../../models/EnterpriseIntake');
    const row = await EnterpriseIntake.findByPk(intakeId, { attributes: ['id', 'demo_started_at'] });
    return Boolean(row?.demo_started_at);
  },
};
