import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

interface UnsubscribeEventAttributes {
  id?: string;
  lead_id: number;
  channel: string;
  reason?: string;
  source?: string;
  campaign_id?: string | null;
  metadata?: Record<string, any> | null;
  created_at?: Date;
  /**
   * NULL means this unsubscribe STANDS. Non-null means it was withdrawn as a mistake, and
   * suppression checks must skip the row.
   *
   * This table is an append-only compliance audit trail, and several suppression checks read the
   * mere existence of a row in it as "do not contact". When a parser defect creates a row for
   * somebody who never asked, the only other way to undo it is to DELETE the row, which erases the
   * evidence that the mistake happened. Withdrawal keeps the row and the history.
   *
   * Columns added by `db/ensureUnsubscribeWithdrawalSchema.ts`.
   */
  withdrawn_at?: Date | null;
  /** Why it was withdrawn, in prose. A withdrawal is never a bare unexplained flag. */
  withdrawn_reason?: string | null;
  /** Who withdrew it (script name or admin identifier), so the correction is attributable. */
  withdrawn_by?: string | null;
}

class UnsubscribeEvent extends Model<UnsubscribeEventAttributes> implements UnsubscribeEventAttributes {
  declare id: string;
  declare lead_id: number;
  declare channel: string;
  declare reason: string;
  declare source: string;
  declare campaign_id: string | null;
  declare metadata: Record<string, any> | null;
  declare created_at: Date;
  declare withdrawn_at: Date | null;
  declare withdrawn_reason: string | null;
  declare withdrawn_by: string | null;
}

UnsubscribeEvent.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    lead_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'leads', key: 'id' },
    },
    channel: {
      type: DataTypes.STRING(20),
      allowNull: false,
      comment: 'email | sms | voice | all',
    },
    reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    source: {
      type: DataTypes.STRING(50),
      allowNull: false,
      defaultValue: 'system',
      comment: 'mandrill_unsub | mandrill_spam | sms_stop | manual | api | system',
    },
    campaign_id: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: 'campaigns', key: 'id' },
    },
    metadata: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    created_at: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
    withdrawn_at: {
      type: DataTypes.DATE,
      allowNull: true,
      comment: 'NULL = the unsubscribe stands. Non-null = withdrawn as a mistake; suppression skips it.',
    },
    withdrawn_reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    withdrawn_by: {
      type: DataTypes.STRING(120),
      allowNull: true,
    },
  },
  {
    sequelize,
    tableName: 'unsubscribe_events',
    timestamps: false,
    indexes: [
      {
        name: 'idx_unsub_events_lead_channel',
        fields: ['lead_id', 'channel'],
      },
      {
        name: 'idx_unsub_events_lead',
        fields: ['lead_id'],
      },
      {
        name: 'idx_unsub_events_created',
        fields: ['created_at'],
      },
    ],
  }
);

export default UnsubscribeEvent;
