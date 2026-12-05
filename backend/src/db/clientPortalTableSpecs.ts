/**
 * Enterprise Client Portal table specs (EP1.1): the SINGLE source for both the boot DDL
 * (ensureClientPortalSchema.ts) and the Sequelize models (models/clientPortalModels.ts), so a model
 * column and a database column cannot drift apart. Same pattern as voiceStudioTableSpecs.ts.
 *
 * The wall: every table a client can read has `client_visible BOOLEAN NOT NULL DEFAULT false`.
 * Staff decide what a client sees; a row nobody decided about stays internal. Client reads go only
 * through services/clientPortal/clientPortalReads.ts, which always filters on it and on org_id.
 *
 * Rules: additive only (CREATE ... IF NOT EXISTS), every table scoped by org_id with ON DELETE
 * CASCADE from organizations, enums as CHECK constraints, idempotency keys as unique indexes.
 * `client_portals.enabled` (default false) is the per-client switch: off means the client sees
 * today's /ai-project page and every new client route answers 404.
 */
import { DataTypes } from 'sequelize';

export interface ColumnSpec { name: string; sql: string; type: unknown; allowNull: boolean }
export interface TableSpec {
  table: string;
  model: string;
  columns: ColumnSpec[];
  constraints: string[];
  indexes: string[];
}

const c = (name: string, sql: string, type: unknown): ColumnSpec => ({ name, sql, type, allowNull: !/NOT NULL|PRIMARY KEY/.test(sql) });
const id = () => c('id', 'UUID PRIMARY KEY DEFAULT gen_random_uuid()', DataTypes.UUID);
const org = () => c('org_id', 'UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE', DataTypes.UUID);
const visible = () => c('client_visible', 'BOOLEAN NOT NULL DEFAULT false', DataTypes.BOOLEAN);
const key = () => c('client_key', 'VARCHAR(64)', DataTypes.STRING(64));
const stamps = () => [c('created_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()', DataTypes.DATE), c('updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()', DataTypes.DATE)];
const text = (name: string, n: number, notNull = false) => c(name, `VARCHAR(${n})${notNull ? ' NOT NULL' : ''}`, DataTypes.STRING(n));
const enrollmentFk = (name: string) => c(name, 'UUID REFERENCES enrollments(id) ON DELETE SET NULL', DataTypes.UUID);
const adminFk = (name: string) => c(name, 'UUID REFERENCES admin_users(id) ON DELETE SET NULL', DataTypes.UUID);
const oneOf = (table: string, col: string, values: string[]) => `CONSTRAINT ${table}_${col}_chk CHECK (${col} IN (${values.map((v) => `'${v}'`).join(',')}))`;
const orgIndex = (table: string) => `CREATE INDEX IF NOT EXISTS ${table}_org_idx ON ${table} (org_id)`;
const keyIndex = (table: string) => `CREATE UNIQUE INDEX IF NOT EXISTS ${table}_key_uq ON ${table} (org_id, client_key) WHERE client_key IS NOT NULL`;

export const PORTAL_STAGES = ['discover', 'proposal', 'build', 'test', 'live'] as const;
export const MILESTONE_STATUSES = ['planned', 'in_progress', 'done', 'at_risk'] as const;
export const REQUEST_STATUSES = ['open', 'submitted', 'accepted'] as const;
export const PORTAL_ROLES = ['admin', 'contributor', 'viewer'] as const;
export const TEAM_ROLES = ['account_lead', 'delivery_lead', 'sponsor'] as const;
export const ACCESS_STATUSES = ['open', 'in_progress', 'granted', 'declined'] as const;
export const QUESTIONNAIRE_STATUSES = ['open', 'closed'] as const;
export const ISSUE_SEVERITIES = ['low', 'medium', 'high'] as const;
export const ISSUE_STATUSES = ['new', 'planned', 'in_progress', 'fixed', 'wont_fix'] as const;
export const CONTRACT_STATUSES = ['draft', 'sent', 'signed'] as const;
/** 'planned' (EP3.1, from the mockup's billing schedule) is a milestone the client can see but that is not invoiced yet. */
export const INVOICE_STATUSES = ['draft', 'planned', 'sent', 'paid'] as const;
export const TRAINING_INVITE_STATUSES = ['pending', 'sent', 'declined'] as const;

export const CLIENT_PORTAL_TABLE_SPECS: TableSpec[] = [
  {
    table: 'client_portals', model: 'ClientPortal',
    columns: [c('org_id', 'UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE', DataTypes.UUID),
      c('enabled', 'BOOLEAN NOT NULL DEFAULT false', DataTypes.BOOLEAN), c('stage', "VARCHAR(20) NOT NULL DEFAULT 'discover'", DataTypes.STRING(20)),
      adminFk('account_lead_admin_id'), ...stamps()],
    constraints: [oneOf('client_portals', 'stage', [...PORTAL_STAGES])],
    indexes: [],
  },
  {
    table: 'client_milestones', model: 'ClientMilestone',
    columns: [id(), org(), visible(), key(), text('title', 200, true), c('due_on', 'DATE', DataTypes.DATEONLY),
      c('status', "VARCHAR(20) NOT NULL DEFAULT 'planned'", DataTypes.STRING(20)), c('what_you_see', 'TEXT', DataTypes.TEXT),
      c('position', 'INTEGER NOT NULL DEFAULT 0', DataTypes.INTEGER), ...stamps()],
    constraints: [oneOf('client_milestones', 'status', [...MILESTONE_STATUSES])],
    indexes: [orgIndex('client_milestones'), keyIndex('client_milestones')],
  },
  {
    table: 'client_requests', model: 'ClientRequest',
    columns: [id(), org(), visible(), key(), text('title', 200, true), c('detail', 'TEXT', DataTypes.TEXT), text('owner_name', 120),
      enrollmentFk('owner_enrollment_id'), c('due_on', 'DATE', DataTypes.DATEONLY),
      c('status', "VARCHAR(20) NOT NULL DEFAULT 'open'", DataTypes.STRING(20)), ...stamps()],
    constraints: [oneOf('client_requests', 'status', [...REQUEST_STATUSES])],
    indexes: [orgIndex('client_requests'), keyIndex('client_requests')],
  },
  {
    table: 'client_files', model: 'ClientFile',
    columns: [id(), org(), visible(), c('request_id', 'UUID REFERENCES client_requests(id) ON DELETE SET NULL', DataTypes.UUID),
      c('direction', 'VARCHAR(12) NOT NULL', DataTypes.STRING(12)), text('original_name', 255, true), text('stored_name', 80, true),
      text('mime', 100, true), c('size_bytes', 'BIGINT NOT NULL', DataTypes.BIGINT), c('sha256', 'CHAR(64) NOT NULL', DataTypes.STRING(64)),
      enrollmentFk('uploaded_by_enrollment_id'), adminFk('uploaded_by_admin_id'), ...stamps()],
    constraints: [oneOf('client_files', 'direction', ['to_client', 'from_client'])],
    indexes: [orgIndex('client_files'),
      // direction is part of the key (EP1.5 verifier): a client upload must never match a staff share, which may be internal.
      "CREATE UNIQUE INDEX IF NOT EXISTS client_files_dedupe_dir_uq ON client_files (org_id, direction, COALESCE(request_id, '00000000-0000-0000-0000-000000000000'::uuid), sha256)"],
  },
  {
    table: 'client_meetings', model: 'ClientMeeting',
    columns: [id(), org(), visible(), c('starts_at', 'TIMESTAMPTZ NOT NULL', DataTypes.DATE), c('ends_at', 'TIMESTAMPTZ NOT NULL', DataTypes.DATE),
      c('link', 'TEXT', DataTypes.TEXT), text('calendar_event_id', 255), c('status', "VARCHAR(12) NOT NULL DEFAULT 'booked'", DataTypes.STRING(12)),
      c('recap', 'JSONB', DataTypes.JSONB), c('recap_status', "VARCHAR(12) NOT NULL DEFAULT 'none'", DataTypes.STRING(12)),
      enrollmentFk('booked_by_enrollment_id'), ...stamps()],
    constraints: [oneOf('client_meetings', 'status', ['booked', 'cancelled']), oneOf('client_meetings', 'recap_status', ['none', 'draft', 'published'])],
    indexes: [orgIndex('client_meetings'),
      'CREATE UNIQUE INDEX IF NOT EXISTS client_meetings_event_uq ON client_meetings (calendar_event_id) WHERE calendar_event_id IS NOT NULL'],
  },
  {
    table: 'client_team', model: 'ClientTeamMember',
    columns: [id(), org(), visible(), c('admin_user_id', 'UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE', DataTypes.UUID),
      c('role', 'VARCHAR(20) NOT NULL', DataTypes.STRING(20)), ...stamps()],
    constraints: [oneOf('client_team', 'role', [...TEAM_ROLES])],
    indexes: ['CREATE UNIQUE INDEX IF NOT EXISTS client_team_admin_uq ON client_team (org_id, admin_user_id)'],
  },
  {
    table: 'client_members', model: 'ClientMember',
    columns: [id(), org(), visible(), c('enrollment_id', 'UUID NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE', DataTypes.UUID),
      c('portal_role', "VARCHAR(12) NOT NULL DEFAULT 'viewer'", DataTypes.STRING(12)), ...stamps()],
    constraints: [oneOf('client_members', 'portal_role', [...PORTAL_ROLES])],
    indexes: ['CREATE UNIQUE INDEX IF NOT EXISTS client_members_enrollment_uq ON client_members (org_id, enrollment_id)'],
  },
  {
    table: 'client_access_requests', model: 'ClientAccessRequest',
    columns: [id(), org(), visible(), key(), enrollmentFk('requested_by_enrollment_id'), text('system', 120, true), c('detail', 'TEXT', DataTypes.TEXT),
      c('status', "VARCHAR(12) NOT NULL DEFAULT 'open'", DataTypes.STRING(12)), ...stamps()],
    constraints: [oneOf('client_access_requests', 'status', [...ACCESS_STATUSES])],
    indexes: [orgIndex('client_access_requests'), keyIndex('client_access_requests')],
  },
  // EP2.1 Discovery questions: a questionnaire (from a template) in sections, each section handed to one of the
  // client's people; one answer per (section, question). Visibility is set on the questionnaire and copied to its
  // sections, so a section of an unpublished questionnaire never reaches the client either.
  {
    table: 'client_questionnaires', model: 'ClientQuestionnaire',
    columns: [id(), org(), visible(), key(), text('title', 200, true), text('template', 40, true),
      c('status', "VARCHAR(12) NOT NULL DEFAULT 'open'", DataTypes.STRING(12)), ...stamps()],
    constraints: [oneOf('client_questionnaires', 'status', [...QUESTIONNAIRE_STATUSES])],
    indexes: [orgIndex('client_questionnaires'), keyIndex('client_questionnaires')],
  },
  {
    table: 'client_question_sections', model: 'ClientQuestionSection',
    columns: [id(), org(), visible(), c('questionnaire_id', 'UUID NOT NULL REFERENCES client_questionnaires(id) ON DELETE CASCADE', DataTypes.UUID),
      text('title', 200, true), c('position', 'INTEGER NOT NULL DEFAULT 0', DataTypes.INTEGER),
      c('questions', "JSONB NOT NULL DEFAULT '[]'::jsonb", DataTypes.JSONB), enrollmentFk('assignee_enrollment_id'), ...stamps()],
    constraints: [],
    indexes: [orgIndex('client_question_sections'),
      'CREATE UNIQUE INDEX IF NOT EXISTS client_question_sections_pos_uq ON client_question_sections (questionnaire_id, position)'],
  },
  {
    table: 'client_answers', model: 'ClientAnswer',
    columns: [id(), org(), visible(), c('section_id', 'UUID NOT NULL REFERENCES client_question_sections(id) ON DELETE CASCADE', DataTypes.UUID),
      text('question_id', 40, true), c('answer', "TEXT NOT NULL DEFAULT ''", DataTypes.TEXT), enrollmentFk('answered_by_enrollment_id'), ...stamps()],
    constraints: [],
    indexes: [orgIndex('client_answers'), 'CREATE UNIQUE INDEX IF NOT EXISTS client_answers_question_uq ON client_answers (section_id, question_id)'],
  },
  // EP2.2 Proposal room: numbered versions (internal until published), comments on a named section with staff replies,
  // and one acceptance per version (name, title, time, version: M0 Q1, no e-signature vendor). `documents` holds
  // [{ fileId, label }] pointing at this company's to_client client_files rows.
  {
    table: 'client_proposals', model: 'ClientProposal',
    columns: [id(), org(), visible(), key(), c('version', 'INTEGER NOT NULL', DataTypes.INTEGER), text('title', 200, true),
      c('summary', 'TEXT', DataTypes.TEXT), c('sections', "JSONB NOT NULL DEFAULT '[]'::jsonb", DataTypes.JSONB),
      c('documents', "JSONB NOT NULL DEFAULT '[]'::jsonb", DataTypes.JSONB), adminFk('created_by_admin_id'), ...stamps()],
    constraints: ['CONSTRAINT client_proposals_version_chk CHECK (version > 0)'],
    indexes: [orgIndex('client_proposals'), keyIndex('client_proposals'),
      'CREATE UNIQUE INDEX IF NOT EXISTS client_proposals_version_uq ON client_proposals (org_id, version)'],
  },
  {
    table: 'client_proposal_comments', model: 'ClientProposalComment',
    columns: [id(), org(), visible(), key(), c('proposal_id', 'UUID NOT NULL REFERENCES client_proposals(id) ON DELETE CASCADE', DataTypes.UUID),
      c('parent_id', 'UUID REFERENCES client_proposal_comments(id) ON DELETE CASCADE', DataTypes.UUID), text('section', 120, true),
      c('body', 'TEXT NOT NULL', DataTypes.TEXT), enrollmentFk('author_enrollment_id'), adminFk('author_admin_id'), ...stamps()],
    constraints: [],
    indexes: [orgIndex('client_proposal_comments'), keyIndex('client_proposal_comments'),
      'CREATE INDEX IF NOT EXISTS client_proposal_comments_proposal_idx ON client_proposal_comments (proposal_id)'],
  },
  {
    table: 'client_proposal_acceptances', model: 'ClientProposalAcceptance',
    columns: [id(), org(), visible(), c('proposal_id', 'UUID NOT NULL REFERENCES client_proposals(id) ON DELETE CASCADE', DataTypes.UUID),
      c('version', 'INTEGER NOT NULL', DataTypes.INTEGER), text('signer_name', 120, true), text('signer_title', 120, true),
      enrollmentFk('accepted_by_enrollment_id'), c('accepted_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()', DataTypes.DATE), ...stamps()],
    constraints: [],
    indexes: ['CREATE UNIQUE INDEX IF NOT EXISTS client_proposal_acceptances_proposal_uq ON client_proposal_acceptances (proposal_id)'],
  },
  // STAFF ONLY (internal pricing and negotiation notes). Deliberately NO client_visible column: it is outside the wall's
  // tables altogether, and clientPortalWall.test.ts fails if any client-facing service names it.
  {
    table: 'client_proposal_notes', model: 'ClientProposalNote',
    columns: [id(), org(), key(), c('proposal_id', 'UUID NOT NULL REFERENCES client_proposals(id) ON DELETE CASCADE', DataTypes.UUID),
      c('body', 'TEXT NOT NULL', DataTypes.TEXT), adminFk('author_admin_id'), ...stamps()],
    constraints: [],
    indexes: ['CREATE INDEX IF NOT EXISTS client_proposal_notes_proposal_idx ON client_proposal_notes (proposal_id)', keyIndex('client_proposal_notes')],
  },
  // EP2.4 Decision log: a yes / no question staff put to the client, answered once (the first answer stands) with who
  // and when on record. Rule changes used to be agreed by "yes or no" email.
  {
    table: 'client_decisions', model: 'ClientDecision',
    columns: [id(), org(), visible(), key(), text('question', 300, true), c('context', 'TEXT', DataTypes.TEXT), adminFk('asked_by_admin_id'),
      text('answer', 3), enrollmentFk('answered_by_enrollment_id'), c('answered_at', 'TIMESTAMPTZ', DataTypes.DATE), ...stamps()],
    constraints: ["CONSTRAINT client_decisions_answer_chk CHECK (answer IS NULL OR answer IN ('yes','no'))",
      'CONSTRAINT client_decisions_answered_chk CHECK ((answer IS NULL) = (answered_at IS NULL))'],
    indexes: [orgIndex('client_decisions'), keyIndex('client_decisions')],
  },
  // EP2.5 Feedback and issues: the client reports (a per-company #number), staff move the status and add notes, each note
  // either client-visible or internal. A fix list used to arrive by email and clients could not see where things stood.
  {
    table: 'client_issues', model: 'ClientIssue',
    columns: [id(), org(), visible(), key(), c('number', 'INTEGER NOT NULL', DataTypes.INTEGER), text('title', 200, true), c('detail', 'TEXT', DataTypes.TEXT),
      c('severity', "VARCHAR(10) NOT NULL DEFAULT 'medium'", DataTypes.STRING(10)), c('status', "VARCHAR(12) NOT NULL DEFAULT 'new'", DataTypes.STRING(12)),
      enrollmentFk('reported_by_enrollment_id'), ...stamps()],
    constraints: [oneOf('client_issues', 'severity', [...ISSUE_SEVERITIES]), oneOf('client_issues', 'status', [...ISSUE_STATUSES])],
    indexes: [orgIndex('client_issues'), keyIndex('client_issues'), 'CREATE UNIQUE INDEX IF NOT EXISTS client_issues_number_uq ON client_issues (org_id, number)'],
  },
  {
    table: 'client_issue_notes', model: 'ClientIssueNote',
    columns: [id(), org(), visible(), key(), c('issue_id', 'UUID NOT NULL REFERENCES client_issues(id) ON DELETE CASCADE', DataTypes.UUID),
      c('body', 'TEXT NOT NULL', DataTypes.TEXT), adminFk('author_admin_id'), ...stamps()],
    constraints: [],
    indexes: [orgIndex('client_issue_notes'), keyIndex('client_issue_notes'), 'CREATE INDEX IF NOT EXISTS client_issue_notes_issue_idx ON client_issue_notes (issue_id)'],
  },
  // EP3.1 Contract and billing (staff enter, M0 Q5). Money is integer cents. client_visible is DERIVED from status by the
  // service (draft = internal, anything else = visible), and the CHECK below makes the database refuse a visible draft.
  {
    table: 'client_contracts', model: 'ClientContract',
    columns: [id(), org(), visible(), key(), text('title', 200, true), text('term', 200), c('status', "VARCHAR(10) NOT NULL DEFAULT 'draft'", DataTypes.STRING(10)),
      c('signed_on', 'DATE', DataTypes.DATEONLY), ...stamps()],
    constraints: [oneOf('client_contracts', 'status', [...CONTRACT_STATUSES]), "CONSTRAINT client_contracts_draft_hidden_chk CHECK (status <> 'draft' OR client_visible = false)",
      "CONSTRAINT client_contracts_signed_chk CHECK ((status = 'signed') = (signed_on IS NOT NULL))"],
    indexes: [orgIndex('client_contracts'), keyIndex('client_contracts')],
  },
  {
    table: 'client_invoices', model: 'ClientInvoice',
    columns: [id(), org(), visible(), key(), text('number', 40, true), text('description', 200, true),
      c('amount_cents', 'BIGINT NOT NULL', DataTypes.BIGINT), c('status', "VARCHAR(10) NOT NULL DEFAULT 'draft'", DataTypes.STRING(10)),
      c('due_on', 'DATE', DataTypes.DATEONLY), c('sent_on', 'DATE', DataTypes.DATEONLY), c('paid_on', 'DATE', DataTypes.DATEONLY), ...stamps()],
    constraints: [oneOf('client_invoices', 'status', [...INVOICE_STATUSES]), 'CONSTRAINT client_invoices_amount_chk CHECK (amount_cents >= 0)',
      "CONSTRAINT client_invoices_draft_hidden_chk CHECK (status <> 'draft' OR client_visible = false)",
      "CONSTRAINT client_invoices_paid_chk CHECK ((status = 'paid') = (paid_on IS NOT NULL))"],
    indexes: [orgIndex('client_invoices'), keyIndex('client_invoices'), 'CREATE UNIQUE INDEX IF NOT EXISTS client_invoices_number_uq ON client_invoices (org_id, number)'],
  },
  // EP3.2 AI training seats (M0 Q6: staff set the seat count; invites past it wait for approval). The plan named a
  // client_portals.training_seats column; that would need ALTER TABLE, which this additive-only schema never does, so
  // the count lives in its own one-row-per-company table (deviation logged). Visible once staff set it.
  {
    table: 'client_training', model: 'ClientTraining',
    columns: [c('org_id', 'UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE', DataTypes.UUID), visible(),
      c('seats', 'INTEGER NOT NULL DEFAULT 0', DataTypes.INTEGER), ...stamps()],
    constraints: ['CONSTRAINT client_training_seats_chk CHECK (seats >= 0)'],
    indexes: [],
  },
  {
    table: 'client_training_invites', model: 'ClientTrainingInvite',
    columns: [id(), org(), visible(), key(), text('email', 254, true), c('portal_role', "VARCHAR(12) NOT NULL DEFAULT 'viewer'", DataTypes.STRING(12)),
      c('status', "VARCHAR(10) NOT NULL DEFAULT 'pending'", DataTypes.STRING(10)),
      enrollmentFk('requested_by_enrollment_id'), adminFk('decided_by_admin_id'), c('sent_at', 'TIMESTAMPTZ', DataTypes.DATE), ...stamps()],
    constraints: [oneOf('client_training_invites', 'status', [...TRAINING_INVITE_STATUSES]), oneOf('client_training_invites', 'portal_role', ['contributor', 'viewer']), "CONSTRAINT client_training_invites_sent_chk CHECK ((status = 'sent') = (sent_at IS NOT NULL))"],
    indexes: [orgIndex('client_training_invites'), keyIndex('client_training_invites'),
      'CREATE UNIQUE INDEX IF NOT EXISTS client_training_invites_email_uq ON client_training_invites (org_id, lower(email))'],
  },
  // EV1.3 (Ali Q2 B): a Guide client's builders and their builds in the SYNAPSE program. Staff write; the client reads.
  // client_key = lower(builder email or name) + ':' + lower(title), so the same build updated twice stays one row.
  {
    table: 'client_team_builds', model: 'ClientTeamBuild',
    columns: [id(), org(), visible(), key(), text('builder_name', 120, true), text('builder_email', 254), text('title', 200, true),
      c('stage', "VARCHAR(12) NOT NULL DEFAULT 'planning'", DataTypes.STRING(12)), c('progress', 'INTEGER NOT NULL DEFAULT 0', DataTypes.INTEGER),
      text('last_update', 500), ...stamps()],
    constraints: [oneOf('client_team_builds', 'stage', ['planning', 'building', 'testing', 'live']), 'CONSTRAINT client_team_builds_progress_chk CHECK (progress BETWEEN 0 AND 100)'],
    indexes: [orgIndex('client_team_builds'), keyIndex('client_team_builds')],
  },
];

/** Tables no client read may ever touch: the switch, and staff-only negotiation notes (EP2.2). */
export const STAFF_ONLY_TABLES: readonly string[] = ['client_portals', 'client_proposal_notes'];

export function createTableSql(t: TableSpec): string {
  const body = [...t.columns.map((col) => `${col.name} ${col.sql}`), ...t.constraints].join(',\n  ');
  return `CREATE TABLE IF NOT EXISTS ${t.table} (\n  ${body}\n)`;
}

/** Every statement in dependency order (requests before files, which reference them). */
export function clientPortalStatements(): string[] {
  return CLIENT_PORTAL_TABLE_SPECS.flatMap((t) => [createTableSql(t), ...t.indexes]);
}

/** Tables a client can read: every table except the staff-only ones carries client_visible. */
export const CLIENT_VISIBLE_TABLES: readonly string[] = CLIENT_PORTAL_TABLE_SPECS
  .filter((t) => t.columns.some((col) => col.name === 'client_visible')).map((t) => t.table);
