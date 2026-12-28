import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';
import { enrollmentLeadLinkHook } from '../services/marketing/enrollmentLeadResolver';

export interface EnrollmentAttributes {
  id?: string;
  full_name: string;
  email: string;
  company: string;
  title?: string;
  phone?: string;
  company_size?: string;
  cohort_id?: string | null;
  paysimple_invoice_id?: string;
  paysimple_customer_id?: string;
  paysimple_external_id?: string;
  paysimple_payment_id?: string;
  intensives?: string;
  industry_track?: string;
  referral_channel?: string;
  amount_paid?: number;
  enrolled_at?: Date;
  payment_status: 'paid' | 'pending' | 'pending_invoice' | 'failed';
  payment_method: 'credit_card' | 'ach' | 'invoice';
  payment_mode?: 'test' | 'live';
  status?: 'active' | 'completed' | 'withdrawn' | 'suspended';
  tier?: 'guest' | 'member';
  readiness_score?: number;
  prework_score?: number;
  attendance_score?: number;
  assignment_score?: number;
  maturity_level?: number;
  intake_completed?: boolean;
  /**
   * Free-form intake answers.
   *
   * DO NOT read `intake_data_json.credit_applied`. It is a dead mirror of the account
   * credit ledger, stamped at checkout by an out-of-repo operational script and never
   * updated when the credit is actually consumed. On 2026-08-19 all 24 rows carrying
   * the key read `false`, including Marcus Zeno's — whose $50 credit had been applied
   * on 2026-07-31 — and that stale `false` nearly drove a duplicate credit grant.
   * A mirror that is right sometimes is worse than no mirror, so it is retired rather
   * than repaired: nothing in this repo writes it, nothing may read it, and
   * `account_credits` (accountCreditService) is the only authority on credit state.
   * Enforced by appPaymentReconcileService.test.ts's tripwire, not by convention.
   */
  intake_data_json?: any;
  notes?: string;
  created_at?: Date;
  portal_token?: string | null;
  portal_token_expires_at?: Date | null;
  portal_enabled?: boolean;
  active_project_id?: string | null;
  enrollment_type?: 'standard' | 'explorer';
  avatar_data_url?: string | null;
  /** Nullable future-dated access gate. NULL = no gate (default, unchanged
   *  behavior). Set = full curriculum access is deferred until this date even if
   *  payment_status='paid'; free-tier/Explorer portal access is unaffected. See
   *  contentEntitlement.ts. Format: 'YYYY-MM-DD'. */
  access_starts_at?: string | null;
  /**
   * Phase 2 T205. When this person ENTERED the Explorer journey — set once, at
   * registration, and never rewritten. NULL on every row that predates the column
   * and on every non-Explorer.
   *
   * It is deliberately not `created_at` and not `enrolled_at`. `created_at` is when
   * the ROW appeared, which for an org teammate who later joins the free AI course is
   * months before they entered the journey — the upgrade path sets this at the moment
   * the programme is actually joined. Nor is it the Explorer profile’s `created_at`,
   * because until T205 that was the night the reconciliation job happened to run.
   */
  explorer_entered_at?: Date | string | null;
  /** Nullable per-student notification pause. NULL (the default for every
   *  pre-existing row) = notifiable, unchanged behavior. Set = the Accelerator
   *  senders keyed on this enrollment (session reminders, missed-session mail)
   *  must withhold. This is the enrollment-side equivalent of the lead-side
   *  unsubscribe machinery, which these senders never consulted. See
   *  services/notifications/enrollmentNotificationSuppression.ts. */
  notifications_paused_at?: Date | string | null;
  /** Why the pause was applied, for the operator who finds it later. */
  notifications_paused_reason?: string | null;
  /**
   * R18. The `leads` row this enrollment came from — the edge that closes the acquisition
   * chain (visitor_sessions -> visitors -> leads -> HERE -> subscriptions).
   *
   * NULL means "not linked", which is the honest reading for two different populations: every
   * row that predates the column, and the 96 of production's 1,395 enrollment emails that have
   * no `leads` row at all and never will. It does NOT mean organic.
   *
   * Stamped at INSERT by `enrollmentLeadLinkHook` and never rewritten afterwards. Deliberately
   * not accompanied by a copy of the UTM tags: `utmBackfill` never overwrites a tag already on
   * a lead, so joining through this column yields the same values forever and a snapshot could
   * only ever disagree with its source. See `db/ensureEnrollmentLeadIdSchema.ts`.
   */
  lead_id?: number | null;
}

class Enrollment extends Model<EnrollmentAttributes> implements EnrollmentAttributes {
  declare id: string;
  declare full_name: string;
  declare email: string;
  declare company: string;
  declare title: string;
  declare phone: string;
  declare company_size: string;
  declare cohort_id: string;
  declare paysimple_invoice_id: string;
  declare paysimple_customer_id: string;
  declare paysimple_external_id: string;
  declare paysimple_payment_id: string;
  declare intensives: string;
  declare industry_track: string;
  declare referral_channel: string;
  declare amount_paid: number;
  declare enrolled_at: Date;
  declare payment_status: 'paid' | 'pending' | 'pending_invoice' | 'failed';
  declare payment_method: 'credit_card' | 'ach' | 'invoice';
  declare payment_mode: 'test' | 'live';
  declare status: 'active' | 'completed' | 'withdrawn' | 'suspended';
  declare tier: 'guest' | 'member';
  declare readiness_score: number;
  declare prework_score: number;
  declare attendance_score: number;
  declare assignment_score: number;
  declare maturity_level: number;
  declare intake_completed: boolean;
  declare intake_data_json: any;
  declare notes: string;
  // Nullable: SC8.3a verifyMagicLink clears both when a link is used (each link works once).
  declare portal_token: string | null;
  declare portal_token_expires_at: Date | null;
  declare portal_enabled: boolean;
  declare active_project_id: string | null;
  declare enrollment_type: 'standard' | 'explorer';
  declare avatar_data_url: string | null;
  declare access_starts_at: string | null;
  declare explorer_entered_at: Date | string | null;
  declare notifications_paused_at: Date | string | null;
  declare notifications_paused_reason: string | null;
  declare lead_id: number | null;
  declare created_at: Date;
}

Enrollment.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    full_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    email: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    company: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    title: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    phone: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    company_size: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    cohort_id: {
      // Nullable so free/guest (non-member) accounts can exist without a cohort.
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: 'cohorts', key: 'id' },
    },
    paysimple_invoice_id: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    paysimple_customer_id: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    paysimple_external_id: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    paysimple_payment_id: {
      // PaySimple's payment_id from the payment_created webhook — idempotency key
      type: DataTypes.STRING(255),
      allowNull: true,
      unique: true,
    },
    intensives: {
      // Comma-separated SKUs: AISA-BUNDLE | AISA-S1 | AISA-S2 | AISA-S3 | AISA-S4
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    industry_track: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    referral_channel: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    amount_paid: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
    },
    enrolled_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    payment_status: {
      type: DataTypes.ENUM('paid', 'pending', 'pending_invoice', 'failed'),
      allowNull: false,
      defaultValue: 'pending',
    },
    payment_method: {
      type: DataTypes.ENUM('credit_card', 'ach', 'invoice'),
      allowNull: false,
      defaultValue: 'credit_card',
    },
    payment_mode: {
      type: DataTypes.ENUM('test', 'live'),
      allowNull: true,
    },
    status: {
      type: DataTypes.ENUM('active', 'completed', 'withdrawn', 'suspended'),
      allowNull: false,
      defaultValue: 'active',
    },
    tier: {
      // Membership tier: 'member' = enrolled/paid student; 'guest' = free
      // self-serve preview account (0 points, no cohort). Source of truth for
      // access level — payment_status is not meaningful for guests.
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'member',
    },
    readiness_score: {
      type: DataTypes.FLOAT,
      allowNull: true,
    },
    prework_score: {
      type: DataTypes.FLOAT,
      allowNull: true,
    },
    attendance_score: {
      type: DataTypes.FLOAT,
      allowNull: true,
    },
    assignment_score: {
      type: DataTypes.FLOAT,
      allowNull: true,
    },
    maturity_level: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    intake_completed: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    intake_data_json: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    portal_token: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    portal_token_expires_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    portal_enabled: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    active_project_id: {
      // Multi-project: which of this enrollment's projects is currently active.
      type: DataTypes.UUID,
      allowNull: true,
    },
    enrollment_type: {
      // 'explorer' = Open House visitor who can log in and explore but has NOT
      // paid or joined a class; excluded from paid-seat + student metrics.
      // 'standard' = a normal (paying) enrollment.
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'standard',
    },
    avatar_data_url: {
      // Profile photo stored as a small (client-downscaled) base64 data URL.
      // Kept in the DB rather than on disk so it survives container redeploys
      // (uploads dir is ephemeral) and needs no static-file serving.
      type: DataTypes.TEXT,
      allowNull: true,
    },
    access_starts_at: {
      // NULL = no gate. Set = full curriculum access deferred until this date
      // (see contentEntitlement.ts hasFullCurriculumAccess). Free-tier access is
      // never affected by this field.
      type: DataTypes.DATEONLY,
      allowNull: true,
    },
    explorer_entered_at: {
      // Set once, when the Explorer journey is joined. Nullable so every pre-existing
      // row is untouched and a non-Explorer has no entry time rather than a misleading
      // one. Deployed by the drift-guard list in server.ts (`ensureEnrollmentColumns`),
      // which is how this database actually acquires columns — a model-only column is a
      // 500 on the live registration path.
      type: DataTypes.DATE,
      allowNull: true,
    },
    notifications_paused_at: {
      // NULL = notifiable (every pre-existing row). Set = the Accelerator
      // senders keyed on this enrollment must withhold. Column added additively
      // by db/ensureEnrollmentNotificationSchema.ts.
      type: DataTypes.DATE,
      allowNull: true,
    },
    notifications_paused_reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    lead_id: {
      // R18. Bare INTEGER with no `references` ON PURPOSE: a cross-domain reference
      // (revenue -> marketing), matching `PageEvent.ts`'s own `lead_id`. Column added
      // additively by db/ensureEnrollmentLeadIdSchema.ts.
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    created_at: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    sequelize,
    tableName: 'enrollments',
    timestamps: false,
    /**
     * R18. One hook at the single point all seven enrollment-creation paths pass through,
     * rather than a call added to each of them — see `enrollmentLeadLinkHook`'s header for
     * why seven call sites is the wrong place for a cross-cutting invariant.
     *
     * A named, imported function rather than an inline closure, so it can be tested directly
     * and so this wiring reads as a reference to a documented contract. Same shape as
     * `Project.ts`'s `beforeCreate: studentProjectTenantHook`.
     */
    hooks: {
      beforeCreate: enrollmentLeadLinkHook,
    },
    indexes: [
      { fields: ['status'], name: 'idx_enrollments_status' },
      { fields: ['created_at'], name: 'idx_enrollments_created_at' },
      { fields: ['cohort_id'], name: 'idx_enrollments_cohort_id' },
      { fields: ['payment_status'], name: 'idx_enrollments_payment_status' },
      { fields: ['paysimple_payment_id'], name: 'idx_enrollments_ps_payment', where: { paysimple_payment_id: { [require('sequelize').Op.ne]: null } } },
      { fields: ['enrollment_type'], name: 'idx_enrollments_enrollment_type' },
    ],
  }
);

export default Enrollment;
