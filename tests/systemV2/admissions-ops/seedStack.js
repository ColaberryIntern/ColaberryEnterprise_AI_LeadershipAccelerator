/**
 * seedStack.js: DEV_ONLY rows a fresh local stack needs so the shared admin shell loads cleanly for the AO9.3 E2E.
 *
 * The workspace itself needs nothing seeded (Today shows the built-in sample). Two calls the SHARED admin shell makes
 * fail on an empty database, and would show up as console errors on every Admissions & Ops page:
 *   - POST /api/admin/campus/here maps a staff token's `sub` to an enrollment, so each E2E identity gets one here;
 *   - GET  /api/admin/gov-contracts fails closed (503) until the gov container (tenant 'refactored', its organization and
 *     engagement) exists, so an empty one is made here.
 * Production has both (no such errors in its logs). Idempotent: every row is find-or-create by a fixed key.
 * LOCAL STACK ONLY: refuses (exit 2) any database that is not localhost.
 * Usage: DATABASE_URL=postgres://...@127.0.0.1:.../db node tests/systemV2/admissions-ops/seedStack.js
 */
const { Client } = require('pg');
const { checkLocalUrl } = require('../lib/localOnly');

const OWNER_ENROLLMENT_ID = '0a930e2e-0000-4000-8000-000000000001';
const STAFF_ENROLLMENT_ID = '0a930e2e-0000-4000-8000-000000000002';
const NO_SECTION_ENROLLMENT_ID = '0a930e2e-0000-4000-8000-000000000003';
const GOV_ORG_NAME = 'Colaberry Government Contracts';
const GOV_ENGAGEMENT_NAME = 'Government Contracts - delivery engagement';

async function main() {
  const dbUrl = process.env.DATABASE_URL || '';
  let host = '';
  try { const u = new URL(dbUrl); host = `http://${u.hostname}:${u.port || 5432}`; } catch { host = ''; }
  if (!checkLocalUrl(host).ok || /prod/i.test(dbUrl) || /[?&]host(addr)?=/i.test(dbUrl)) { console.error('refused: DATABASE_URL must be a local, non-production database'); process.exit(2); }
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  try {
    await db.query('BEGIN');
    // One enrollment per E2E identity: a real staff token's sub is its enrollment id.
    for (const [id, name, email] of [[OWNER_ENROLLMENT_ID, 'E2E Owner', 'owner-e2e@example.invalid'], [STAFF_ENROLLMENT_ID, 'E2E Staff', 'staff-e2e@example.invalid'], [NO_SECTION_ENROLLMENT_ID, 'E2E Support', 'support-e2e@example.invalid']]) {
      await db.query(`INSERT INTO enrollments (id, full_name, email, company) VALUES ($1, $2, $3, 'Example') ON CONFLICT (id) DO NOTHING`, [id, name, email]);
    }
    let tenant = (await db.query(`SELECT id FROM tenants WHERE slug = 'refactored'`)).rows[0];
    if (!tenant) tenant = (await db.query(`INSERT INTO tenants (id, slug, name, created_at, updated_at) VALUES (gen_random_uuid(), 'refactored', 'Refactored (local)', now(), now()) RETURNING id`)).rows[0];
    let org = (await db.query('SELECT id FROM organizations WHERE tenant_id = $1 AND name = $2', [tenant.id, GOV_ORG_NAME])).rows[0];
    if (!org) org = (await db.query(`INSERT INTO organizations (id, name, organization_type, tenant_id, created_at, updated_at) VALUES (gen_random_uuid(), $1, 'client', $2, now(), now()) RETURNING id`, [GOV_ORG_NAME, tenant.id])).rows[0];
    const eng = (await db.query('SELECT id FROM delivery_engagements WHERE tenant_id = $1 AND organization_id = $2', [tenant.id, org.id])).rows[0];
    if (!eng) await db.query(`INSERT INTO delivery_engagements (id, tenant_id, organization_id, name, status, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'active', now(), now())`, [tenant.id, org.id, GOV_ENGAGEMENT_NAME]);
    await db.query('COMMIT');
    console.log(JSON.stringify({ event: 'admissions_ops_e2e_stack_seeded', outcome: 'success', owner_enrollment_id: OWNER_ENROLLMENT_ID, tenant_id: tenant.id }));
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    console.error(JSON.stringify({ event: 'admissions_ops_e2e_seed_failed', outcome: 'failure', error_class: e.code || e.name || 'Error', message: String(e.message).slice(0, 300) }));
    process.exitCode = 2;
  } finally { await db.end(); }
}

module.exports = { OWNER_ENROLLMENT_ID, STAFF_ENROLLMENT_ID, NO_SECTION_ENROLLMENT_ID };
if (require.main === module) main();
