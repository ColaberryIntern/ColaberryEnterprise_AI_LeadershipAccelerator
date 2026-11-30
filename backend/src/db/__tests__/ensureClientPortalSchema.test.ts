import { clientPortalStatements, CLIENT_PORTAL_TABLE_SPECS, CLIENT_VISIBLE_TABLES, createTableSql } from '../clientPortalTableSpecs';
import { CLIENT_PORTAL_TABLES } from '../ensureClientPortalSchema';
import { CLIENT_PORTAL_MODELS } from '../../models/clientPortalModels';
import { activeBootCall } from './helpers/bootCalls';

/**
 * EP1.1 schema shape, without a database. The integration twin
 * (ensureClientPortalSchema.integration.test.ts) proves the same DDL against real Postgres.
 */
const SQL = clientPortalStatements().join('\n');
const spec = (t: string) => CLIENT_PORTAL_TABLE_SPECS.find((s) => s.table === t)!;

describe('Client portal schema: additive, company-scoped, internal by default', () => {
  it('creates exactly the 11 client_* tables, in dependency order', () => {
    const created = (SQL.match(/CREATE TABLE IF NOT EXISTS (\w+)/g) || []).map((s) => s.replace('CREATE TABLE IF NOT EXISTS ', ''));
    expect(created).toEqual([...CLIENT_PORTAL_TABLES]);
    expect(created).toHaveLength(11);
    // EP2.1: questionnaire before its sections before their answers (each references the one before).
    expect(created.indexOf('client_questionnaires')).toBeLessThan(created.indexOf('client_question_sections'));
    expect(created.indexOf('client_question_sections')).toBeLessThan(created.indexOf('client_answers'));
    expect(created.indexOf('client_requests')).toBeLessThan(created.indexOf('client_files'));
  });

  it('never alters, drops, renames or writes anything (additive only)', () => {
    expect(SQL).not.toMatch(/\b(ALTER|DROP|RENAME|TRUNCATE)\b/i);
    for (const s of clientPortalStatements()) expect(s).not.toMatch(/^\s*(DELETE|UPDATE|INSERT)\b/i);
  });

  it('every statement is idempotent (IF NOT EXISTS)', () => {
    for (const s of clientPortalStatements()) expect(s).toMatch(/^CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS /);
  });

  it('every table is owned by a company and goes when the company goes', () => {
    for (const t of CLIENT_PORTAL_TABLE_SPECS) {
      expect(createTableSql(t)).toMatch(/org_id UUID (NOT NULL|PRIMARY KEY) REFERENCES organizations\(id\) ON DELETE CASCADE/);
    }
  });

  it('THE WALL: every table but the switch has client_visible NOT NULL DEFAULT false', () => {
    expect(CLIENT_VISIBLE_TABLES).toEqual(CLIENT_PORTAL_TABLES.filter((t) => t !== 'client_portals'));
    for (const t of CLIENT_VISIBLE_TABLES) {
      expect(spec(t).columns.find((c) => c.name === 'client_visible')?.sql).toBe('BOOLEAN NOT NULL DEFAULT false');
    }
  });

  it('the switch is off by default and one row per company', () => {
    const sw = createTableSql(spec('client_portals'));
    expect(sw).toMatch(/enabled BOOLEAN NOT NULL DEFAULT false/);
    expect(sw).toMatch(/org_id UUID PRIMARY KEY/);
  });

  it('double submits are absorbed by unique keys', () => {
    for (const t of ['client_milestones', 'client_requests', 'client_access_requests', 'client_questionnaires']) {
      expect(SQL).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS ${t}_key_uq ON ${t} (org_id, client_key) WHERE client_key IS NOT NULL`);
    }
    expect(SQL).toMatch(/client_files_dedupe_dir_uq ON client_files \(org_id, direction, COALESCE\(request_id/);
    expect(SQL).not.toMatch(/client_files_dedup_uq/); // the pre-deploy key without direction is gone (EP1.5 verifier)
    expect(SQL).toMatch(/client_members_enrollment_uq ON client_members \(org_id, enrollment_id\)/);
    expect(SQL).toMatch(/client_team_admin_uq ON client_team \(org_id, admin_user_id\)/);
    expect(SQL).toMatch(/client_meetings_event_uq ON client_meetings \(calendar_event_id\)/);
  });

  it('statuses and roles are closed lists in the database', () => {
    expect(SQL).toContain("CHECK (portal_role IN ('admin','contributor','viewer'))");
    expect(SQL).toContain("CHECK (stage IN ('discover','proposal','build','test','live'))");
    expect(SQL).toContain("CHECK (recap_status IN ('none','draft','published'))");
    expect(SQL).toContain("CHECK (status IN ('open','closed'))");
  });

  it('a model exists for every table with exactly its columns', () => {
    for (const t of CLIENT_PORTAL_TABLE_SPECS) {
      const model = CLIENT_PORTAL_MODELS[t.model];
      expect(model.getTableName()).toBe(t.table);
      expect(Object.keys(model.getAttributes()).sort()).toEqual(t.columns.map((c) => c.name).sort());
    }
  });

  it('boot runs the ensure once, after the voice studio schema', () => {
    const at = activeBootCall('await ensureClientPortalSchema();');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(activeBootCall('await ensureVoiceStudioSchema();'));
  });
});
