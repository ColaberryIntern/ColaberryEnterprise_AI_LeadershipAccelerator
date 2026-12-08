// node --test scripts/gov/__tests__/grantGovProposalsRole.test.js - GV2.2: the gov_proposals grant's planning and run, against a
// fake db (no network, no Postgres). Dry run writes nothing; --apply writes the rollback record BEFORE the update, in one
// transaction; a second run is a no-op; refusals write nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { planGrant, run, parseArgs, SHARATH_MEMBER_ID, SELECT_MEMBER } = require('../grantGovProposalsRole');

const ID = SHARATH_MEMBER_ID;
const OK_DEF = "CHECK (((mgmt_role IS NULL) OR ((mgmt_role)::text = ANY (ARRAY['owner'::text, 'gov_proposals'::text]))))";
const OLD_DEF = "CHECK (((mgmt_role IS NULL) OR ((mgmt_role)::text = ANY (ARRAY['owner'::text, 'communications'::text]))))";

/** A fake db over one member row. Records every statement; the transaction rolls back (restores the row) on a throw. */
function fakeDb({ row, def = OK_DEF, failUpdate = false } = {}) {
  const state = { row: row ? { ...row } : null, calls: [], committed: false, rolledBack: false };
  const exec = (sql, params) => {
    state.calls.push(sql.split('\n')[0].slice(0, 60));
    if (/pg_constraint/.test(sql)) return def ? [{ def }] : [];
    if (/^SELECT m.id::text/.test(sql)) return state.row && params.id === state.row.id ? [{ ...state.row }] : [];
    if (/^UPDATE community_members/.test(sql)) {
      if (failUpdate || !state.row || (state.row.mgmt_role || null) !== params.from) return [];
      state.row.mgmt_role = params.role;
      return [{ id: state.row.id }];
    }
    throw new Error('unexpected sql ' + sql);
  };
  return {
    state,
    db: {
      query: async (sql, p) => exec(sql, p),
      transaction: async (fn) => {
        const before = state.row ? { ...state.row } : null;
        try { await fn({ query: async (sql, p) => exec(sql, p) }); state.committed = true; } catch (e) { state.row = before; state.rolledBack = true; throw e; }
      },
    },
  };
}
const sharath = (mgmt_role = null, role = 'staff') => ({ id: ID, role, mgmt_role, email: 'sharath@colaberry.com', display_name: 'Sharath' });
const quiet = (fn) => async () => { const orig = console.log; const lines = []; console.log = (l) => lines.push(l); try { await fn(lines); } finally { console.log = orig; } };

test('planGrant: null role -> grant; already gov_proposals -> noop', () => {
  assert.equal(planGrant(sharath(), { constraintOk: true }).action, 'grant');
  assert.equal(planGrant(sharath(), { constraintOk: true }).from, null);
  assert.equal(planGrant(sharath('gov_proposals'), { constraintOk: false }).action, 'noop');
});

test('planGrant refuses: no row, not staff, owner/admin (would narrow), another role without --replace, constraint not deployed', () => {
  assert.equal(planGrant(null, { constraintOk: true }).action, 'refuse');
  assert.equal(planGrant(sharath(null, 'student'), { constraintOk: true }).action, 'refuse');
  assert.equal(planGrant(sharath('owner'), { constraintOk: true, replace: true }).action, 'refuse');
  assert.equal(planGrant(sharath('admin'), { constraintOk: true, replace: true }).action, 'refuse');
  assert.equal(planGrant(sharath('marketing'), { constraintOk: true }).action, 'refuse');
  assert.equal(planGrant(sharath('marketing'), { constraintOk: true, replace: true }).action, 'grant');
  assert.match(planGrant(sharath(), { constraintOk: false }).reason, /Deploy GV2\.2 first/);
});

test('parseArgs: dry run by default for Sharath; --member must be a uuid', () => {
  assert.deepEqual(parseArgs([]), { apply: false, replace: false, member: ID, rollbackFile: null });
  assert.equal(parseArgs(['--apply']).apply, true);
  assert.ok(parseArgs(['--member', "x'; drop table"]).error);
});

test('dry run prints current and new role and writes nothing', quiet(async (lines) => {
  const f = fakeDb({ row: sharath() }), files = [];
  const out = await run(parseArgs([]), { db: f.db, writeFile: async (p, t) => files.push([p, t]) });
  assert.equal(out.exit, 0);
  assert.equal(out.plan.action, 'grant');
  assert.equal(f.state.row.mgmt_role, null);
  assert.equal(files.length, 0);
  assert.ok(!f.state.calls.some((c) => c.startsWith('UPDATE')));
  const plan = JSON.parse(lines.find((l) => l.includes('grant_gov_proposals_plan')));
  assert.equal(plan.mode, 'dry_run');
  assert.equal(plan.current_mgmt_role, null);
  assert.equal(plan.new_mgmt_role, 'gov_proposals');
}));

test('--apply: rollback record written before the update, in one transaction; second run is a no-op', quiet(async () => {
  const f = fakeDb({ row: sharath() }), files = [];
  const deps = { db: f.db, writeFile: async (p, t) => { files.push([p, t, f.state.row.mgmt_role]); }, now: () => '2026-12-08T16:00:00.000Z' };
  const out = await run(parseArgs(['--apply', '--rollback-file', 'rb.json']), deps);
  assert.equal(out.exit, 0);
  assert.equal(f.state.row.mgmt_role, 'gov_proposals');
  assert.equal(f.state.committed, true);
  assert.equal(files.length, 1);
  const [p, text, roleWhenWritten] = files[0];
  assert.equal(p, 'rb.json');
  assert.equal(roleWhenWritten, null); // the record existed before the row changed
  const rec = JSON.parse(text);
  assert.equal(rec.old_mgmt_role, null);
  assert.equal(rec.member_id, ID);
  assert.match(rec.rollback_sql, /SET mgmt_role = NULL WHERE id = 'b58a8315-6e46-4d39-82b8-6bd1ac15d597' AND mgmt_role = 'gov_proposals'/);
  const again = await run(parseArgs(['--apply', '--rollback-file', 'rb2.json']), deps);
  assert.equal(again.plan.action, 'noop');
  assert.equal(files.length, 1);
}));

test('--apply refused when the constraint is not deployed: nothing written', quiet(async () => {
  const f = fakeDb({ row: sharath(), def: OLD_DEF }), files = [];
  const out = await run(parseArgs(['--apply']), { db: f.db, writeFile: async (p, t) => files.push([p, t]) });
  assert.equal(out.exit, 1);
  assert.equal(f.state.row.mgmt_role, null);
  assert.equal(files.length, 0);
}));

test('--apply: a failed rollback-file write changes nothing; a failed update rolls back', quiet(async () => {
  const f = fakeDb({ row: sharath() });
  await assert.rejects(run(parseArgs(['--apply']), { db: f.db, writeFile: async () => { throw new Error('EEXIST'); } }), /EEXIST/);
  assert.equal(f.state.row.mgmt_role, null);
  assert.ok(!f.state.calls.some((c) => c.startsWith('UPDATE')));
  const g = fakeDb({ row: sharath(), failUpdate: true });
  await assert.rejects(run(parseArgs(['--apply']), { db: g.db, writeFile: async () => {} }), /Expected to update 1 row/);
  assert.equal(g.state.rolledBack, true);
  assert.equal(g.state.row.mgmt_role, null);
}));

test('--apply --replace records the old role for rollback', quiet(async () => {
  const f = fakeDb({ row: sharath('marketing') }), files = [];
  await run(parseArgs(['--apply', '--replace']), { db: f.db, writeFile: async (p, t) => files.push(t) });
  assert.equal(f.state.row.mgmt_role, 'gov_proposals');
  assert.equal(JSON.parse(files[0]).old_mgmt_role, 'marketing');
  assert.match(JSON.parse(files[0]).rollback_sql, /SET mgmt_role = 'marketing'/);
}));

// Regression (prod 2026-12-08): community_members has no email column, so a dry run died with
// 'column "email" does not exist'. The email comes from the linked enrollment; the row lock names the member table
// (FOR UPDATE cannot apply to the nullable side of the LEFT JOIN).
test('the member query reads email from enrollments, never from community_members', () => {
  assert.match(SELECT_MEMBER, /FROM community_members m LEFT JOIN enrollments e ON e\.id = m\.enrollment_id/);
  assert.match(SELECT_MEMBER, /\be\.email\b/);
  assert.doesNotMatch(SELECT_MEMBER, /(^|[\s,])email\b(?!.*e\.email)/);
  const src = require('fs').readFileSync(require.resolve('../grantGovProposalsRole'), 'utf8');
  assert.match(src, /FOR UPDATE OF m`/);
});
