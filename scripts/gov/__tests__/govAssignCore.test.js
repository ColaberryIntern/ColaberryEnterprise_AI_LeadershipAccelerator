// node --test scripts/gov/__tests__/  - pure tests for govAssignCore (no network, no DB). Session CC-20261202-goul.
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../govAssignCore');

const KEY = 'gws:735ff75e-295f-4e1b-90f2-1d9f1c849673';
const UUID = '11111111-2222-3333-4444-555555555555';
const ok = (o) => core.validateInputs(Object.assign({ mode: 'assign', key: KEY, assignee: UUID, actor: 'ali@colaberry.com', go: '0' }, o));

test('validateInputs accepts a well-formed assign request (dry run by default)', () => {
  const r = core.validateInputs({ mode: 'assign', key: KEY, assignee: UUID, actor: 'ALI@colaberry.com' });
  assert.equal(r.ok, true);
  assert.equal(r.value.go, false);
  assert.equal(r.value.actor, 'ali@colaberry.com');
});

test('validateInputs rejects shell-injection in the key', () => {
  assert.equal(ok({ key: 'gws:x;rm -rf /' }).ok, false);
  assert.equal(ok({ key: KEY + '; rm -rf /' }).ok, false);
  assert.equal(ok({ key: '$(reboot)' }).ok, false);
});

test('validateInputs rejects a non-uuid assignee and an injected assignee', () => {
  assert.equal(ok({ assignee: 'bob@x.com' }).ok, false);
  assert.equal(ok({ assignee: UUID + '`id`' }).ok, false);
});

test('validateInputs rejects an actor outside the allowlist', () => {
  const r = ok({ actor: 'kes@colaberry.com' });
  assert.equal(r.ok, false);
  assert.ok(!r.errors.join(' ').includes('kes'), 'never echoes the rejected value');
});

test('validateInputs rejects an unknown mode and a bad go flag', () => {
  assert.equal(ok({ mode: 'delete' }).ok, false);
  assert.equal(ok({ go: 'yes' }).ok, false);
  assert.equal(ok({ go: '1' }).value.go, true);
});

test('interns mode needs no key or assignee', () => {
  assert.equal(core.validateInputs({ mode: 'interns', actor: 'ali@colaberry.com' }).ok, true);
});

test('tracksForCategory: only scope feeds the solution build', () => {
  assert.deepEqual(core.tracksForCategory('scope'), ['proposal', 'solution_build']);
  assert.deepEqual(core.tracksForCategory('rule'), ['proposal']);
  assert.deepEqual(core.tracksForCategory(undefined), ['proposal']);
});

test('mapCandidatesToEstablished mirrors establishSelected and keeps existing entries', () => {
  const cands = [{ id: 'REQ-001', text: 'Build a portal' }, { id: 'REQ-002', text: 'Sign form' }, { id: 'REQ-003', text: 'No category' }];
  const items = [
    { id: 'ITEM-1', category: 'scope', sourceFragments: [{ reqId: 'REQ-001' }] },
    { id: 'ITEM-2', category: 'rule', sourceFragments: [{ reqId: 'REQ-002' }] },
  ];
  const existing = [{ id: 'REQ-002', text: 'Edited by reviewer', applicability: 'conditional', dueStage: 'award', bindingStatus: 'x' }];
  const out = core.mapCandidatesToEstablished(cands, items, existing);
  assert.equal(out.length, 3);
  assert.equal(out[0].text, 'Edited by reviewer', 'existing wins');
  const r1 = out.find((r) => r.id === 'REQ-001');
  assert.deepEqual(r1.tracks, ['proposal', 'solution_build']);
  assert.equal(r1.applicability, 'always');
  assert.equal(r1.dueStage, 'submission');
  assert.equal(r1.bindingStatus, 'binding_solicitation_requirement');
  assert.equal(out.find((r) => r.id === 'REQ-003').category, undefined);
});

test('mapCandidatesToEstablished: empty and malformed input, cap at 200', () => {
  assert.deepEqual(core.mapCandidatesToEstablished(null, null, null), []);
  assert.deepEqual(core.mapCandidatesToEstablished([{ id: 'A' }, null, { text: 'x' }], [], []), []);
  const many = Array.from({ length: 250 }, (_, i) => ({ id: 'R' + i, text: 't' }));
  assert.equal(core.mapCandidatesToEstablished(many, [], []).length, 200);
});

test('mapCandidatesToEstablished is idempotent (re-running on its own output adds nothing)', () => {
  const cands = [{ id: 'REQ-001', text: 'a' }];
  const once = core.mapCandidatesToEstablished(cands, [], []);
  assert.deepEqual(core.mapCandidatesToEstablished(cands, [], once), once);
});

const Q = (o) => Object.assign({ version: 2, decision: 'no_bid', deliveryProjectId: null, attested: true, establishedCount: 0 }, o);

test('planSteps: a fresh no_bid bid gets the full sequence', () => {
  const p = core.planSteps({ qualification: Q(), candidateCount: 10 });
  assert.equal(p.blocked, null);
  assert.deepEqual(p.steps, ['establish', 'approve', 'ensure_delivery_project', 'build_spec', 'materialize', 'authorize_build']);
});

test('planSteps: approved with a project only builds and assigns', () => {
  const p = core.planSteps({ qualification: Q({ decision: 'approved_bid_pursuit', deliveryProjectId: UUID }), candidateCount: 0 });
  assert.deepEqual(p.steps, ['build_spec', 'materialize', 'authorize_build']);
});

test('planSteps: approved without a project heals the project first', () => {
  const p = core.planSteps({ qualification: Q({ decision: 'approved_bid_pursuit' }) });
  assert.deepEqual(p.steps, ['ensure_delivery_project', 'build_spec', 'materialize', 'authorize_build']);
});

test('planSteps: blocked without an attested ZIP, a qualification, or requirements', () => {
  assert.equal(core.planSteps({ qualification: Q({ attested: false }), candidateCount: 5 }).blocked.reason, 'evidence_insufficient');
  assert.equal(core.planSteps({ qualification: null }).blocked.reason, 'no_qualification');
  assert.equal(core.planSteps({ qualification: Q(), candidateCount: 0 }).blocked.reason, 'no_requirements');
});

test('planSteps: already materialized is a no-op for the same intern and refused for another', () => {
  const m = { projectId: 'p1', assigneeIdentityId: UUID, assigneeName: 'Pat' };
  const same = core.planSteps({ qualification: Q(), materialized: m, assignee: UUID });
  assert.deepEqual(same, { steps: [], blocked: null });
  const other = core.planSteps({ qualification: Q(), materialized: m, assignee: '99999999-2222-3333-4444-555555555555' });
  assert.equal(other.blocked.reason, 'already_assigned');
  assert.match(other.blocked.message, /Pat/);
});

test('pickDeadline takes the first parseable date', () => {
  assert.equal(core.pickDeadline([null, '', 'not a date', '2026-12-15', '2027-01-05']), '2026-12-15');
  assert.equal(core.pickDeadline([]), null);
  assert.equal(core.pickDeadline(null), null);
});

test('rankInterns: the gov team first, then everyone else, by name; drops rows without id/email', () => {
  const r = core.rankInterns([
    { identityId: 'a', email: 'zed@x', name: 'Zed', hasProject: false },
    { identityId: 'b', email: 'amy@x', name: 'Amy', hasProject: true },
    { identityId: 'c', email: 'bo@x', name: 'Bo', hasProject: false },
    { identityId: 'd', email: 'cy@x', name: 'Cy', hasProject: true },
    { identityId: null, email: 'ghost@x', name: 'Ghost' },
  ], ['CY@x', 'bo@x']);
  assert.deepEqual(r.map((i) => i.name), ['Bo', 'Cy', 'Amy', 'Zed']);
  assert.equal(r[0].onGov, true);
  assert.equal(r[3].onGov, false);
});

test('resultText covers error, blocked, dry run, assigned, and no-op', () => {
  assert.match(core.resultText({ error: 'boom' }), /Not assigned: boom/);
  assert.match(core.resultText({ blocked: { message: 'Already assigned to Pat. Nothing changed.' } }), /Pat/);
  assert.match(core.resultText({ go: false, steps: ['approve'] }), /Dry run: would approve/);
  assert.match(core.resultText({ go: true, steps: [], project: { tasks: 12 }, assigneeName: 'Pat', lastDue: '2026-12-14' }), /12 tasks due by 2026-12-14/);
  assert.match(core.resultText({ go: true, steps: [], assigneeName: 'Pat' }), /Already assigned/);
});

test('resultText handles interns mode and a malformed result without throwing', () => {
  assert.match(core.resultText({ mode: 'interns', interns: [{ hasProject: false }, { hasProject: true }] }), /2 active interns \(1 without a project\)/);
  assert.equal(core.resultText({ go: false }), 'No result.');
});

test('assignableBids: only attested, extracted, unassigned, open bids; soonest first', () => {
  const k = (n) => 'gws:' + String(n).repeat(8) + '-1111-1111-1111-111111111111';
  const rows = [
    { key: k(1), title: 'Late', deadline: '2026-12-21', attested: true, candidateCount: 5 },
    { key: k(2), title: 'Soon', deadline: '2026-12-15T17:00:00Z', attested: true, candidateCount: 5 },
    { key: k(3), title: 'No ZIP', deadline: '2026-12-16', attested: false, candidateCount: 5 },
    { key: k(4), title: 'Taken', deadline: '2026-12-16', attested: true, candidateCount: 5, assignedTo: 'Pat' },
    { key: k(5), title: 'Closed', deadline: '2026-12-01', attested: true, candidateCount: 5 },
    { key: k(6), title: 'Undated', deadline: null, attested: true, candidateCount: 5 },
    { key: k(7), title: 'Empty', deadline: '2026-12-16', attested: true, candidateCount: 0 },
    { key: 'gws:bad', title: 'Bad key', attested: true, candidateCount: 5 },
  ];
  assert.deepEqual(core.assignableBids(rows, '2026-12-03').map((b) => b.title), ['Soon', 'Late', 'Undated']);
  assert.deepEqual(core.assignableBids(null, '2026-12-03'), []);
});

test('validateInputs accepts bids mode without key/assignee', () => {
  assert.equal(core.validateInputs({ mode: 'bids', actor: 'ali@colaberry.com' }).ok, true);
});

test('planSteps: materialized but never authorized (a run died in between) only authorizes', () => {
  const m = { projectId: 'p1', assigneeIdentityId: UUID, assigneeName: 'Pat' };
  assert.deepEqual(core.planSteps({ qualification: Q(), materialized: m, assignee: UUID, authorized: false }), { steps: ['authorize_build'], blocked: null });
  assert.deepEqual(core.planSteps({ qualification: Q(), materialized: m, assignee: UUID, authorized: true }).steps, []);
});

// T3 idempotency break: a GO re-run of a fully-assigned bid was re-running spec/materialize/authorize,
// and authorizeBuild is a plain insert, so each re-run stacked a duplicate build_authorization (observed
// on prod: 1 -> 2). The remote GO path now early-returns `base` (no `project`) the moment planSteps is
// empty. This locks both ends of that fix: the plan is empty for a done+authorized bid, and resultText
// renders an empty-steps GO result as "Nothing changed" rather than a fresh assignment.
test('idempotent GO re-run: done+authorized plans nothing and reads as a no-op (no duplicate authorize)', () => {
  const m = { projectId: 'p1', assigneeIdentityId: UUID, assigneeName: 'Omolola Makinde' };
  const plan = core.planSteps({ qualification: Q({ decision: 'approved_bid_pursuit', deliveryProjectId: UUID }), materialized: m, assignee: UUID, authorized: true });
  assert.deepEqual(plan, { steps: [], blocked: null });
  assert.match(core.resultText({ go: true, steps: [], assigneeName: 'Omolola Makinde' }), /Nothing changed/);
});
