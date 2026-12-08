#!/usr/bin/env node
/**
 * grantGovProposalsRole (GV2.2, M0 decision 5A) - give Sharath the gov_proposals management role, so his account shows the
 * "Gov Contracts" section (needs, packages to review, filings this week, results to record).
 *
 * PRODUCTION WRITE. Dry run by default: prints the member's current and new mgmt_role and writes nothing.
 * --apply: in ONE transaction, locks the row, re-checks it, writes the rollback record (the old value) to a file, updates the
 * one row, commits. If the rollback file cannot be written, nothing is changed.
 *
 * Run AFTER the deploy that ships the role (the CHECK constraint ck_community_members_mgmt_role must list gov_proposals;
 * the script checks and refuses otherwise). Inside the prod backend container, which has DATABASE_URL and sequelize:
 *   ssh root@95.216.199.47 "docker exec -i -w /app accelerator-backend node - " < scripts/gov/grantGovProposalsRole.js
 *   ssh root@95.216.199.47 "docker exec -i -w /app accelerator-backend node - --apply" < scripts/gov/grantGovProposalsRole.js
 * Options: --member <uuid> (default Sharath's), --replace (allow replacing a DIFFERENT existing role; refused otherwise),
 *          --rollback-file <path> (default ./grantGovProposalsRole.rollback.<member>.<time>.json in the working directory).
 * The rollback record is also printed as one JSON line (event grant_gov_proposals_rollback_record), so it survives the container.
 *
 * Idempotent: a member who already holds gov_proposals is a no-op (nothing written, no rollback file).
 * Refused (exit 1, nothing written): no such member, not staff, holds owner/admin (would NARROW their access), holds another
 * role without --replace, or the database does not accept gov_proposals yet.
 *
 * ROLLBACK (restores exactly the recorded old value; mgmt_extra_sections are never touched by this script):
 *   UPDATE community_members SET mgmt_role = <old_mgmt_role or NULL> WHERE id = '<member_id>' AND mgmt_role = 'gov_proposals';
 * The record file holds member_id and old_mgmt_role. The person's next sign-in (or board refresh) picks the change up.
 */
'use strict';

const ROLE = 'gov_proposals';
const SHARATH_MEMBER_ID = 'b58a8315-6e46-4d39-82b8-6bd1ac15d597';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BROAD = new Set(['owner', 'admin']);

function parseArgs(argv) {
  const at = (flag) => { const i = argv.indexOf(flag); return i === -1 ? null : argv[i + 1] || ''; };
  const member = at('--member') ?? SHARATH_MEMBER_ID;
  if (!UUID.test(member)) return { error: `--member must be a uuid, got "${member}"` };
  return { apply: argv.includes('--apply'), replace: argv.includes('--replace'), member: member.toLowerCase(), rollbackFile: at('--rollback-file') };
}

/**
 * PURE: what to do with this member row. { action: 'grant' | 'noop' | 'refuse', from, to, reason }.
 * row = { id, role, mgmt_role, email, display_name } or null; constraintOk = the DB accepts gov_proposals.
 */
function planGrant(row, opts) {
  const o = opts || {};
  if (!row) return { action: 'refuse', reason: 'No community_members row has that id.' };
  const from = row.mgmt_role || null;
  if (from === ROLE) return { action: 'noop', from, to: ROLE, reason: 'Already holds gov_proposals. Nothing to do.' };
  if (row.role !== 'staff') return { action: 'refuse', from, reason: `The member's community role is "${row.role}", not staff. A management role is for staff only.` };
  if (from && BROAD.has(from)) return { action: 'refuse', from, reason: `The member holds "${from}", which already includes the Gov Contracts section; gov_proposals would narrow their access.` };
  if (from && !o.replace) return { action: 'refuse', from, reason: `The member holds "${from}". Re-run with --replace to replace it (their old sections would be lost).` };
  if (!o.constraintOk) return { action: 'refuse', from, reason: 'The database does not accept gov_proposals yet (ck_community_members_mgmt_role). Deploy GV2.2 first.' };
  return { action: 'grant', from, to: ROLE, reason: from ? `Replace "${from}" with gov_proposals.` : 'Grant gov_proposals (no role today).' };
}

const log = (o) => console.log(JSON.stringify({ timestamp: new Date().toISOString(), service: 'grant-gov-proposals', ...o }));

// community_members has no email column: the email lives on the linked enrollment (verified on prod 2026-12-08).
const SELECT_MEMBER = `SELECT m.id::text AS id, m.role, m.mgmt_role, e.email, m.display_name FROM community_members m LEFT JOIN enrollments e ON e.id = m.enrollment_id WHERE m.id = :id`;
const SELECT_CONSTRAINT = `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_community_members_mgmt_role'`;

/**
 * The run, against a small db interface so it is testable without Postgres:
 *   db.query(sql, params) -> rows        db.transaction(async (tx) => ...) where tx.query(sql, params) -> rows
 *   writeFile(path, text)                now() -> ISO string
 * Returns { exit, plan, rollbackFile? }.
 */
async function run(args, deps) {
  const { db, writeFile, now = () => new Date().toISOString() } = deps;
  const constraintRows = await db.query(SELECT_CONSTRAINT, {});
  const constraintOk = constraintRows.some((r) => String(r.def || '').includes(`'${ROLE}'`));
  const rows = await db.query(SELECT_MEMBER, { id: args.member });
  const row = rows[0] || null;
  const plan = planGrant(row, { replace: args.replace, constraintOk });
  log({ event: 'grant_gov_proposals_plan', mode: args.apply ? 'apply' : 'dry_run', member_id: args.member,
    name: row ? row.display_name : null, current_mgmt_role: row ? row.mgmt_role || null : null, new_mgmt_role: plan.action === 'grant' ? ROLE : (row ? row.mgmt_role || null : null),
    action: plan.action, reason: plan.reason });
  if (plan.action === 'refuse') return { exit: 1, plan };
  if (plan.action === 'noop' || !args.apply) return { exit: 0, plan };

  const at = now();
  const file = args.rollbackFile || `./grantGovProposalsRole.rollback.${args.member}.${at.replace(/[:.]/g, '-')}.json`;
  await db.transaction(async (tx) => {
    const locked = (await tx.query(`${SELECT_MEMBER} FOR UPDATE OF m`, { id: args.member }))[0] || null;
    const again = planGrant(locked, { replace: args.replace, constraintOk });
    if (again.action !== 'grant' || (again.from || null) !== (plan.from || null)) {
      throw Object.assign(new Error(`The row changed since it was read (${again.reason}). Nothing was written.`), { errorClass: 'Conflict' });
    }
    const record = { member_id: args.member, email: locked.email, old_mgmt_role: plan.from || null, new_mgmt_role: ROLE, applied_at: at,
      rollback_sql: `UPDATE community_members SET mgmt_role = ${plan.from ? `'${plan.from}'` : 'NULL'} WHERE id = '${args.member}' AND mgmt_role = '${ROLE}';` };
    await writeFile(file, JSON.stringify(record, null, 2) + '\n'); // before the UPDATE: no record, no change
    log({ event: 'grant_gov_proposals_rollback_record', file, record });
    const updated = await tx.query(`UPDATE community_members SET mgmt_role = :role WHERE id = :id AND mgmt_role IS NOT DISTINCT FROM :from RETURNING id`,
      { id: args.member, role: ROLE, from: plan.from || null });
    if (updated.length !== 1) throw Object.assign(new Error(`Expected to update 1 row, updated ${updated.length}. Rolled back.`), { errorClass: 'Conflict' });
  });
  log({ event: 'grant_gov_proposals_applied', outcome: 'success', member_id: args.member, from: plan.from || null, to: ROLE, rollback_file: file });
  return { exit: 0, plan, rollbackFile: file };
}

/** The real db interface over sequelize (only in the container). */
function sequelizeDb(sequelize, QueryTypes) {
  const q = (opts) => (sql, params) => sequelize.query(sql, { replacements: params, type: QueryTypes.SELECT, ...opts });
  return {
    query: q({}),
    transaction: (fn) => sequelize.transaction((t) => fn({ query: q({ transaction: t }) })),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) { log({ event: 'grant_gov_proposals_plan', outcome: 'failure', error_class: 'ValidationError', reason: args.error }); process.exit(1); }
  if (!process.env.DATABASE_URL) { log({ event: 'grant_gov_proposals_plan', outcome: 'failure', error_class: 'ConfigError', reason: 'DATABASE_URL not set. Run inside the prod backend container.' }); process.exit(1); }
  const { Sequelize, QueryTypes } = require('sequelize');
  const sequelize = new Sequelize(process.env.DATABASE_URL, { logging: false, dialectOptions: { statement_timeout: 30000 } });
  try {
    const out = await run(args, { db: sequelizeDb(sequelize, QueryTypes), writeFile: (p, t) => require('fs').promises.writeFile(p, t, { flag: 'wx' }) });
    if (!args.apply && out.plan.action === 'grant') console.log('Dry run. Nothing was written. Re-run with --apply to grant.');
    process.exitCode = out.exit;
  } catch (err) {
    log({ event: 'grant_gov_proposals_failed', outcome: 'failure', error_class: (err && (err.errorClass || err.name)) || 'UnknownError', message: String(err && err.message).slice(0, 300) });
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
}

// Run directly, or piped into the container (`node -`, whose module id is '[stdin]'); never when required by the tests.
if (require.main === module || module.id === '[stdin]') main();

module.exports = { planGrant, run, parseArgs, ROLE, SHARATH_MEMBER_ID, SELECT_MEMBER };
