import { DataTypes, Model, Op } from 'sequelize';
import { sequelize } from '../config/database';
import { leadEnrollmentBacklinkHook } from '../services/marketing/enrollmentLeadBacklink';

interface LeadAttributes {
  id?: number;
  name: string;
  email: string;
  company?: string;
  /**
   * C8.3: the account this person belongs to, per the C6.1 verdict that the
   * account-to-person join is the one genuine structural gap. NULLABLE AND OFTEN
   * NULL ON PURPOSE: when the company text matches more than one organization the
   * link is refused rather than guessed. See strategicAccountService.
   */
  organization_id?: string | null;
  role?: string;
  phone?: string;
  title?: string;
  company_size?: string;
  evaluating_90_days?: boolean;
  lead_score?: number;
  last_contacted_at?: Date;
  utm_source?: string;
  utm_campaign?: string;
  utm_content?: string | null;
  utm_term?: string | null;
  utm_medium?: string | null;
  page_url?: string;
  interest_area?: string;
  message?: string;
  source?: string;
  form_type?: string;
  status?: string;
  interest_level?: string;
  notes?: string;
  assigned_admin?: string;
  pipeline_stage?: string;
  consent_contact?: boolean;
  /**
   * Consent to be shown by first name in landing-page snack bars. Written by the /portal/signup
   * form since SNACK-2 (PR #4173, deployed 2026-11-18) from an optional, unchecked box. Measured
   * 2026-11-22: still `false` on all 25,701 rows, because only that one form asks and it is a
   * small share of signups - so the snack bar continues to say "Someone in <city>" in practice.
   * See services/marketing/snackbarFeedService.ts.
   */
  social_proof_opt_in?: boolean;
  lead_source_type?: string;
  industry?: string;
  annual_revenue?: string;
  employee_count?: number;
  technology_stack?: string[];
  linkedin_url?: string;
  apollo_id?: string;
  lead_temperature?: string;
  temperature_updated_at?: Date;
  ghl_contact_id?: string | null;
  ghl_account_key?: string | null;
  visitor_id?: string | null;
  executive_briefing_requested?: boolean;
  executive_briefing_score?: number | null;
  executive_interest_stage?: string | null;
  corporate_sponsorship_interest?: boolean;
  sponsorship_kit_requested?: boolean;
  sponsorship_readiness_score?: number | null;
  sponsorship_stage?: string | null;
  alumni_context?: Record<string, any> | null;
  recommended_offer?: string | null;
  secondary_offers?: any | null;
  qualification_level?: string | null;
  advisory_session_id?: string | null;
  advisory_source?: string | null;
  advisory_status?: string | null;
  idea_input?: string | null;
  maturity_score?: number | null;
  estimated_roi?: number | null;
  departments_impacted?: any | null;
  selected_systems?: any | null;
  advisory_report_url?: string | null;
  source_id?: string | null;
  entry_point_id?: string | null;
  strapi_lead_id?: string | null;
  strapi_attribution?: Record<string, any> | null;
  created_at?: Date;
  updated_at?: Date;
}

class Lead extends Model<LeadAttributes> implements LeadAttributes {
  declare id: number;
  declare name: string;
  declare email: string;
  declare company: string;
  declare organization_id: string | null;
  declare role: string;
  declare phone: string;
  declare title: string;
  declare company_size: string;
  declare evaluating_90_days: boolean;
  declare lead_score: number;
  declare last_contacted_at: Date;
  declare utm_source: string;
  declare utm_campaign: string;
  declare utm_content: string | null;
  declare utm_term: string | null;
  declare utm_medium: string | null;
  declare page_url: string;
  declare interest_area: string;
  declare message: string;
  declare source: string;
  declare form_type: string;
  declare status: string;
  declare interest_level: string;
  declare notes: string;
  declare assigned_admin: string;
  declare pipeline_stage: string;
  declare consent_contact: boolean;
  declare social_proof_opt_in: boolean;
  declare lead_source_type: string;
  declare industry: string;
  declare annual_revenue: string;
  declare employee_count: number;
  declare technology_stack: string[];
  declare linkedin_url: string;
  declare apollo_id: string;
  declare lead_temperature: string;
  declare temperature_updated_at: Date;
  declare ghl_contact_id: string | null;
  declare ghl_account_key: string | null;
  declare visitor_id: string | null;
  declare executive_briefing_requested: boolean;
  declare executive_briefing_score: number | null;
  declare executive_interest_stage: string | null;
  declare corporate_sponsorship_interest: boolean;
  declare sponsorship_kit_requested: boolean;
  declare sponsorship_readiness_score: number | null;
  declare sponsorship_stage: string | null;
  declare alumni_context: Record<string, any> | null;
  declare recommended_offer: string | null;
  declare secondary_offers: any | null;
  declare qualification_level: string | null;
  declare advisory_session_id: string | null;
  declare advisory_source: string | null;
  declare advisory_status: string | null;
  declare idea_input: string | null;
  declare maturity_score: number | null;
  declare estimated_roi: number | null;
  declare departments_impacted: any | null;
  declare selected_systems: any | null;
  declare advisory_report_url: string | null;
  declare source_id: string | null;
  declare entry_point_id: string | null;
  declare strapi_lead_id: string | null;
  declare strapi_attribution: Record<string, any> | null;
  declare created_at: Date;
  declare updated_at: Date;
}

Lead.init(
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    email: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    company: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    // C8.3 — added by ensureStrategicAccountSchema. Declared here so Sequelize
    // reads and writes it; a column in Postgres but not in the model drops writes.
    organization_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    role: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    phone: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    title: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    company_size: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    evaluating_90_days: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    lead_score: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: 0,
    },
    last_contacted_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    utm_source: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    utm_campaign: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    // C94: which ad (utm_content) and which placement (utm_term). Added in prod by ensureLeadAttributionColumns.
    utm_content: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    utm_term: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    // C10.4: paid / organic / email. Added in prod by ensureLeadAttributionColumns, which
    // explains why it arrived three columns later than the other three.
    utm_medium: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    page_url: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    interest_area: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    message: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    source: {
      type: DataTypes.STRING(50),
      allowNull: true,
      defaultValue: 'website',
    },
    form_type: {
      type: DataTypes.STRING(100),
      allowNull: true,
      defaultValue: 'contact',
    },
    status: {
      type: DataTypes.STRING(50),
      allowNull: false,
      defaultValue: 'new',
    },
    interest_level: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    assigned_admin: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    pipeline_stage: {
      type: DataTypes.STRING(50),
      allowNull: false,
      defaultValue: 'new_lead',
    },
    social_proof_opt_in: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    consent_contact: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    lead_source_type: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'warm',
    },
    industry: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    annual_revenue: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    employee_count: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    technology_stack: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    linkedin_url: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    apollo_id: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    lead_temperature: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'cold',
    },
    temperature_updated_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    ghl_contact_id: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    /**
     * Which GHL sub-account `ghl_contact_id` lives in, recorded when the contact was written.
     *
     * NULL is a real state, not a defect: every contact created before 2026-12-08 predates this
     * column. The contact-link resolver treats NULL as "fall back to this lead's current route".
     *
     * It is recorded rather than re-derived because routing POLICY moves while a contact does
     * not. On 2026-12-08 the alumni group was repointed to School of Data Analytics and the
     * 5,481 contacts already written stayed in Agent Cory AI; a link derived from the route
     * would open the wrong sub-account and show an empty record.
     */
    ghl_account_key: {
      type: DataTypes.STRING(64),
      allowNull: true,
    },
    visitor_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    executive_briefing_requested: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    executive_briefing_score: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    executive_interest_stage: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    corporate_sponsorship_interest: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    sponsorship_kit_requested: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    sponsorship_readiness_score: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    sponsorship_stage: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    alumni_context: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    recommended_offer: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    secondary_offers: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    qualification_level: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    advisory_session_id: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    advisory_source: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    advisory_status: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    idea_input: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    maturity_score: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    estimated_roi: {
      type: DataTypes.DECIMAL,
      allowNull: true,
    },
    departments_impacted: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    selected_systems: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    advisory_report_url: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    source_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    entry_point_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    strapi_lead_id: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    strapi_attribution: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    created_at: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
    updated_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    sequelize,
    tableName: 'leads',
    timestamps: false,
    hooks: {
      // R21. The other half of R18's enrollment -> lead link. A new signup INSERTs the
      // enrollment BEFORE the lead, so `Enrollment.beforeCreate` finds nothing to link to;
      // measured on production, five of six new enrollments were left NULL. This fills them
      // in the moment the lead appears. It resolves through the same oldest-lead rule rather
      // than stamping this lead's id, and it never throws: see the module header.
      afterCreate: leadEnrollmentBacklinkHook,
    },
    defaultScope: {
      where: {
        source: { [Op.or]: [{ [Op.ne]: 'campaign_test' }, { [Op.is]: null as any }] },
      },
    },
    scopes: {
      withTest: {},
    },
    indexes: [
      {
        unique: true,
        fields: [sequelize.fn('LOWER', sequelize.col('email')) as any],
        name: 'leads_email_unique',
      },
      { fields: ['lead_temperature'], name: 'idx_leads_temperature' },
      { fields: ['pipeline_stage'], name: 'idx_leads_pipeline_stage' },
      { fields: ['created_at'], name: 'idx_leads_created_at' },
      { fields: ['status'], name: 'idx_leads_status' },
      { fields: ['pipeline_stage', 'lead_temperature'], name: 'idx_leads_stage_temp' },
    ],
  }
);

export default Lead;
