import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * Synapse Connect models (SC1.1). Columns must match db/ensureSynapseConnectSchema.ts EXACTLY;
 * db/__tests__/ensureSynapseConnectSchema.test.ts enforces it. The tables are created by the ensure, never by sync.
 */

const stamps = {
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
};
const opts = (tableName: string) => ({ sequelize, tableName, timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

export class FieldLeadSource extends Model {
  declare id: string;
  declare slug: string;
  declare code: string;
  declare name: string;
  declare kind: 'event' | 'walk' | 'meeting' | 'standing';
  declare city: string | null;
  declare area: string | null;
  declare starts_on: string | null;
  declare ends_on: string | null;
  declare audience: string | null;
  declare primary_objective: string | null;
  declare secondary_objective: string | null;
  declare follow_up_preference: string | null;
  declare lead_source_id: string | null;
  declare brand_event_id: string | null;
  declare is_default: boolean;
  declare is_active: boolean;
  declare created_by: string | null;
  /** Card performance: what this source cost in cents (cards printed, an event fee); null until Ali enters it. */
  declare cost_cents: number | null;
  /** SP1.3: the Solution Pack whose try-it page this code opens (by value, no foreign key); null opens the card. */
  declare solution_pack_id: string | null;
  /** SP2.2: the referral partner (alumni_referral_profiles.id, by value) whose own pack code this is; null otherwise. */
  declare referral_profile_id: string | null;
  declare created_at: Date;
  declare updated_at: Date;
}

FieldLeadSource.init({
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  slug: { type: DataTypes.STRING(160), allowNull: false },
  code: { type: DataTypes.STRING(16), allowNull: false },
  name: { type: DataTypes.STRING(200), allowNull: false },
  kind: { type: DataTypes.STRING(16), allowNull: false },
  city: { type: DataTypes.STRING(120), allowNull: true },
  area: { type: DataTypes.STRING(160), allowNull: true },
  starts_on: { type: DataTypes.DATEONLY, allowNull: true },
  ends_on: { type: DataTypes.DATEONLY, allowNull: true },
  audience: { type: DataTypes.STRING(160), allowNull: true },
  primary_objective: { type: DataTypes.STRING(40), allowNull: true },
  secondary_objective: { type: DataTypes.STRING(40), allowNull: true },
  follow_up_preference: { type: DataTypes.STRING(40), allowNull: true },
  lead_source_id: { type: DataTypes.UUID, allowNull: true },
  brand_event_id: { type: DataTypes.UUID, allowNull: true },
  is_default: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  created_by: { type: DataTypes.UUID, allowNull: true },
  cost_cents: { type: DataTypes.INTEGER, allowNull: true },
  solution_pack_id: { type: DataTypes.UUID, allowNull: true },
  referral_profile_id: { type: DataTypes.UUID, allowNull: true },
  ...stamps,
}, opts('field_lead_sources'));

export class ConnectSession extends Model {
  declare id: string;
  declare field_lead_source_id: string;
  declare visitor_id: string | null;
  declare correlation_id: string;
  declare answer_text: string | null;
  declare profile: Record<string, unknown> | null;
  declare opportunities: unknown[] | null;
  declare selected_key: string | null;
  declare inputs: Record<string, unknown> | null;
  declare analyzer: 'model' | 'matcher' | null;
  declare model_calls: number;
  declare lead_id: number | null;
  declare blueprint_token: string | null;
  declare blueprint_expires_at: Date | null;
  declare handoff_ref: string | null;
  declare handoff_expires_at: Date | null;
  /** SC8.3: lower(email) typed at a card signup; the claim requires the signed-in email to equal it. */
  declare signup_email: string | null;
  /** SC8.3: the enrollment that claimed this visit after signing in (set once). */
  declare enrollment_id: string | null;
  /** Card performance: an admin signed in on this browser opened the card; only ever turns on. */
  declare is_internal: boolean;
  /** Card performance: how many times this browser opened the card (1 on the first load). */
  declare visit_count: number;
  declare last_seen_at: Date | null;
  /** Card performance: an email link scanner or bot opened the card (connectScanner.ts); only ever turns on. */
  declare is_scanner: boolean;
  /** HMAC of the client IP (connectScanner.clientKeyOf), never the IP; groups a scanner's burst. */
  declare client_key: string | null;
  declare created_at: Date;
  declare updated_at: Date;
}

ConnectSession.init({
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  field_lead_source_id: { type: DataTypes.UUID, allowNull: false },
  visitor_id: { type: DataTypes.UUID, allowNull: true },
  correlation_id: { type: DataTypes.UUID, allowNull: false },
  answer_text: { type: DataTypes.TEXT, allowNull: true },
  profile: { type: DataTypes.JSONB, allowNull: true },
  opportunities: { type: DataTypes.JSONB, allowNull: true },
  selected_key: { type: DataTypes.STRING(120), allowNull: true },
  inputs: { type: DataTypes.JSONB, allowNull: true },
  analyzer: { type: DataTypes.STRING(16), allowNull: true },
  model_calls: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0 },
  lead_id: { type: DataTypes.INTEGER, allowNull: true },
  blueprint_token: { type: DataTypes.STRING(64), allowNull: true },
  blueprint_expires_at: { type: DataTypes.DATE, allowNull: true },
  handoff_ref: { type: DataTypes.STRING(64), allowNull: true },
  handoff_expires_at: { type: DataTypes.DATE, allowNull: true },
  signup_email: { type: DataTypes.STRING(255), allowNull: true },
  enrollment_id: { type: DataTypes.UUID, allowNull: true },
  is_internal: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  visit_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  last_seen_at: { type: DataTypes.DATE, allowNull: true },
  is_scanner: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  client_key: { type: DataTypes.TEXT, allowNull: true },
  ...stamps,
}, opts('connect_sessions'));

export class ConnectContact extends Model {
  declare id: string;
  declare capture_id: string;
  declare field_lead_source_id: string;
  declare session_id: string | null;
  declare capture_method: 'card_photo' | 'voice' | 'manual' | 'exchange' | 'exchange_photo';
  declare correlation_id: string;
  declare name: string | null;
  declare title: string | null;
  declare company: string | null;
  declare email: string | null;
  declare phone: string | null;
  declare website: string | null;
  declare linkedin_url: string | null;
  declare industry_id: string | null;
  declare city: string | null;
  declare extraction: Record<string, unknown> | null;
  declare private_note: string | null;
  declare status: 'captured' | 'confirmed' | 'preparing' | 'ready' | 'prepare_failed' | 'sent' | 'opened';
  declare lead_id: number | null;
  declare lead_refused_reason: string | null;
  declare duplicate_of: string | null;
  declare interests: unknown[];
  declare fit: Record<string, unknown> | null;
  declare priority_score: number | null;
  declare priority_reasons: unknown[] | null;
  declare photo_path: string | null;
  declare audio_path: string | null;
  declare transcript_confirmed_at: Date | null;
  declare prepare_claimed_at: Date | null;
  declare prepare_attempts: number;
  declare prepare_error: string | null;
  declare created_by: string | null;
  declare created_at: Date;
  declare updated_at: Date;
}

ConnectContact.init({
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  capture_id: { type: DataTypes.STRING(64), allowNull: false },
  field_lead_source_id: { type: DataTypes.UUID, allowNull: false },
  session_id: { type: DataTypes.UUID, allowNull: true },
  capture_method: { type: DataTypes.STRING(24), allowNull: false },
  correlation_id: { type: DataTypes.UUID, allowNull: false },
  name: { type: DataTypes.STRING(200), allowNull: true },
  title: { type: DataTypes.STRING(200), allowNull: true },
  company: { type: DataTypes.STRING(200), allowNull: true },
  email: { type: DataTypes.STRING(320), allowNull: true },
  phone: { type: DataTypes.STRING(50), allowNull: true },
  website: { type: DataTypes.STRING(500), allowNull: true },
  linkedin_url: { type: DataTypes.STRING(500), allowNull: true },
  industry_id: { type: DataTypes.STRING(60), allowNull: true },
  city: { type: DataTypes.STRING(120), allowNull: true },
  extraction: { type: DataTypes.JSONB, allowNull: true },
  private_note: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'captured' },
  lead_id: { type: DataTypes.INTEGER, allowNull: true },
  lead_refused_reason: { type: DataTypes.STRING(200), allowNull: true },
  duplicate_of: { type: DataTypes.UUID, allowNull: true },
  interests: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  fit: { type: DataTypes.JSONB, allowNull: true },
  priority_score: { type: DataTypes.SMALLINT, allowNull: true },
  priority_reasons: { type: DataTypes.JSONB, allowNull: true },
  photo_path: { type: DataTypes.TEXT, allowNull: true },
  audio_path: { type: DataTypes.TEXT, allowNull: true },
  transcript_confirmed_at: { type: DataTypes.DATE, allowNull: true },
  prepare_claimed_at: { type: DataTypes.DATE, allowNull: true },
  prepare_attempts: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0 },
  prepare_error: { type: DataTypes.STRING(64), allowNull: true },
  created_by: { type: DataTypes.UUID, allowNull: true },
  ...stamps,
}, opts('connect_contacts'));

export class ConnectCard extends Model {
  declare id: string;
  declare contact_id: string;
  declare token: string;
  declare greeting: string | null;
  declare met_at: string | null;
  declare opportunities: unknown[];
  declare more_ways: unknown[];
  declare research: Record<string, unknown> | null;
  declare recipient: Record<string, unknown> | null;
  declare content_hash: string | null;
  declare followup_subject: string | null;
  declare followup_body: string | null;
  declare revision: number;
  declare approved_revision: number | null;
  declare approved_by: string | null;
  declare approved_at: Date | null;
  declare send_claim: string | null;
  declare sent_at: Date | null;
  declare send_error: string | null;
  declare expires_at: Date;
  declare share_engagement: boolean;
  declare first_opened_at: Date | null;
  declare last_opened_at: Date | null;
  declare created_at: Date;
  declare updated_at: Date;
}

ConnectCard.init({
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  contact_id: { type: DataTypes.UUID, allowNull: false },
  token: { type: DataTypes.STRING(64), allowNull: false },
  greeting: { type: DataTypes.TEXT, allowNull: true },
  met_at: { type: DataTypes.TEXT, allowNull: true },
  opportunities: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  more_ways: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  research: { type: DataTypes.JSONB, allowNull: true },
  recipient: { type: DataTypes.JSONB, allowNull: true },
  content_hash: { type: DataTypes.STRING(64), allowNull: true },
  followup_subject: { type: DataTypes.TEXT, allowNull: true },
  followup_body: { type: DataTypes.TEXT, allowNull: true },
  revision: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  approved_revision: { type: DataTypes.INTEGER, allowNull: true },
  approved_by: { type: DataTypes.UUID, allowNull: true },
  approved_at: { type: DataTypes.DATE, allowNull: true },
  send_claim: { type: DataTypes.STRING(64), allowNull: true },
  sent_at: { type: DataTypes.DATE, allowNull: true },
  send_error: { type: DataTypes.STRING(64), allowNull: true },
  expires_at: { type: DataTypes.DATE, allowNull: false },
  share_engagement: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  first_opened_at: { type: DataTypes.DATE, allowNull: true },
  last_opened_at: { type: DataTypes.DATE, allowNull: true },
  ...stamps,
}, opts('connect_cards'));

/** SC8.2: one tap on the card. Append-only; created_at only (no updated_at). */
export class ConnectEvent extends Model {
  declare id: string;
  declare session_id: string;
  declare seq: number;
  declare name: string;
  declare target: string | null;
  declare correlation_id: string;
  declare created_at: Date;
}

ConnectEvent.init({
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  session_id: { type: DataTypes.UUID, allowNull: false },
  seq: { type: DataTypes.INTEGER, allowNull: false },
  name: { type: DataTypes.STRING(40), allowNull: false },
  target: { type: DataTypes.STRING(120), allowNull: true },
  correlation_id: { type: DataTypes.STRING(64), allowNull: false },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { sequelize, tableName: 'connect_events', timestamps: true, createdAt: 'created_at', updatedAt: false });

/** SC9.1: a card signup's draft intake (D4). Never read by an intake scheduler; promoted once into enterprise_intakes. */
export class EnterpriseIntakeDraft extends Model {
  declare id: string;
  declare enrollment_id: string;
  declare org_id: string | null;
  declare lead_id: number | null;
  declare answers: Record<string, unknown>;
  declare source_session_id: string | null;
  declare promoted_intake_id: string | null;
  declare promoting_at: Date | null;
  declare promote_attempts: number;
  declare created_at: Date;
  declare updated_at: Date;
}

EnterpriseIntakeDraft.init({
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  enrollment_id: { type: DataTypes.UUID, allowNull: false },
  org_id: { type: DataTypes.UUID, allowNull: true },
  lead_id: { type: DataTypes.INTEGER, allowNull: true },
  answers: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  source_session_id: { type: DataTypes.UUID, allowNull: true },
  promoted_intake_id: { type: DataTypes.UUID, allowNull: true },
  promoting_at: { type: DataTypes.DATE, allowNull: true },
  promote_attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  ...stamps,
}, opts('enterprise_intake_drafts'));
