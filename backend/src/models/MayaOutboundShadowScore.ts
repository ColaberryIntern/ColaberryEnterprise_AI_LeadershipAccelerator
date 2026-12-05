import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';
import type { ConfidenceInput } from '../services/maya/outboundConfidence';

/**
 * MayaOutboundShadowScore - one reading of the confidence score, taken at the moment a message
 * entered the approval queue, kept so it can later be compared against what the person decided.
 *
 * The table is created by `db/ensureMayaOutboundShadowSchema.ts` at boot, not by
 * `sequelize.sync`, which is off by default in this repo. That module's header carries the full
 * reasoning; the two facts that matter at this surface:
 *
 * 1. **The reading is taken at queue time and never updated.** `composeConfidence`'s `agreement`
 *    input counts decided rows on the approvals table, so a reading taken after the decision
 *    would include the decision it is meant to predict. There is deliberately no `updated_at`:
 *    a row that could be rewritten is not a record of what was known then.
 *
 * 2. **This row cannot decide or send anything.** It has no status, no decider, no body and no
 *    recipient address. The human decision stays on `MayaOutboundApproval`, joined on
 *    `approval_id`, so there is exactly one place a decision is recorded.
 */

export interface MayaOutboundShadowScoreAttributes {
  id?: string;
  /** The queued message this reading is about. Unique: one message, one reading. */
  approval_id: string;
  /** When the reading was taken. Always at queue time, before any decision existed. */
  captured_at?: Date;
  /** The capability whose resolved mode queued the message. The sweep is per capability. */
  capability: string;
  composed_by: string;
  correlation_id: string;
  /** The Governor decision behind the message, or null when there was none. */
  decision_id?: string | null;
  /**
   * 0..100, or null when not one input was recorded. Null is "no score", not a low score, and
   * the sweep must exclude it rather than read it as zero.
   */
  percent?: number | null;
  /** 0..100. The share of total weight that was actually recorded. Low means a thin score. */
  coverage: number;
  /** Every input behind the percentage, so a later analysis can recompose variants. */
  inputs: ConfidenceInput[];
  caveats: string[];
  created_at?: Date;
}

class MayaOutboundShadowScore
  extends Model<MayaOutboundShadowScoreAttributes>
  implements MayaOutboundShadowScoreAttributes {
  declare id: string;
  declare approval_id: string;
  declare captured_at: Date;
  declare capability: string;
  declare composed_by: string;
  declare correlation_id: string;
  declare decision_id: string | null;
  declare percent: number | null;
  declare coverage: number;
  declare inputs: ConfidenceInput[];
  declare caveats: string[];
  declare created_at: Date;
}

MayaOutboundShadowScore.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    approval_id: { type: DataTypes.UUID, allowNull: false },
    captured_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    capability: { type: DataTypes.TEXT, allowNull: false },
    composed_by: { type: DataTypes.TEXT, allowNull: false },
    correlation_id: { type: DataTypes.TEXT, allowNull: false },
    decision_id: { type: DataTypes.UUID, allowNull: true },
    percent: { type: DataTypes.SMALLINT, allowNull: true },
    coverage: { type: DataTypes.SMALLINT, allowNull: false },
    inputs: { type: DataTypes.JSONB, allowNull: false },
    caveats: { type: DataTypes.JSONB, allowNull: false },
    created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  },
  {
    sequelize,
    tableName: 'maya_outbound_shadow_scores',
    timestamps: false,
    indexes: [
      { fields: ['approval_id'], unique: true },
      { fields: ['captured_at'] },
      { fields: ['capability', 'captured_at'] },
    ],
  },
);

export default MayaOutboundShadowScore;
