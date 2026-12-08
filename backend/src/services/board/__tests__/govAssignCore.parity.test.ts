/**
 * GV1.4 parity: the backend's typed govAssignCore must answer exactly like scripts/gov/govAssignCore.js (the CLI and the
 * older SYNAPSE builds use that one). Same fixtures through both; any drift fails here.
 */
import path from 'path';
import * as Ts from '../govAssignCore';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Js = require(path.join(__dirname, '..', '..', '..', '..', '..', 'scripts', 'gov', 'govAssignCore.js'));

const KEY = 'gws:735ff75e-295f-4e1b-90f2-1d9f1c849673';
const UUID = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';
const qual = (o: Record<string, unknown> = {}) => ({ version: 3, decision: null, deliveryProjectId: null, attested: true, establishedCount: 0, ...o });

const plannerCases: unknown[] = [
  null, {},
  { qualification: null, candidateCount: 5, materialized: null, assignee: UUID },
  { qualification: qual({ attested: false }), candidateCount: 5, materialized: null, assignee: UUID },
  { qualification: qual(), candidateCount: 0, materialized: null, assignee: UUID },
  { qualification: qual(), candidateCount: 4, materialized: null, assignee: UUID },
  { qualification: qual({ decision: 'approved_bid_pursuit', deliveryProjectId: 'dp1' }), candidateCount: 4, materialized: null, assignee: UUID },
  { qualification: qual({ decision: 'rfi_response' }), candidateCount: 0, materialized: null, assignee: UUID },
  { qualification: qual(), candidateCount: 4, materialized: { projectId: 'p1', assigneeIdentityId: UUID, assigneeName: 'Omolola' }, assignee: UUID, authorized: true },
  { qualification: qual(), candidateCount: 4, materialized: { projectId: 'p1', assigneeIdentityId: UUID, assigneeName: 'Omolola' }, assignee: UUID, authorized: false },
  { qualification: qual(), candidateCount: 4, materialized: { projectId: 'p1', assigneeIdentityId: OTHER, assigneeName: 'Obi' }, assignee: UUID },
];

describe('govAssignCore parity (TS port vs scripts/gov JS)', () => {
  it('planSteps', () => { for (const c of plannerCases) expect(Ts.planSteps(c as never)).toEqual(Js.planSteps(c)); });

  it('validateInputs', () => {
    const cases = [
      { mode: 'assign', key: KEY, assignee: UUID, actor: 'ALI@colaberry.com', go: '1' },
      { mode: 'assign', key: KEY, assignee: UUID, actor: 'kes@colaberry.com' },
      { mode: 'assign', key: KEY + ';rm -rf /', assignee: UUID, actor: 'ali@colaberry.com' },
      { mode: 'assign', key: KEY, assignee: 'nope', actor: 'ali@colaberry.com', go: '2' },
      { mode: 'interns', actor: 'ali@colaberry.com' },
      { mode: 'drop', actor: 'ali@colaberry.com' },
      null,
    ];
    for (const c of cases) expect(Ts.validateInputs(c as never)).toEqual(Js.validateInputs(c));
  });

  it('mapCandidatesToEstablished', () => {
    const candidates = [{ id: 'R1', text: 'Build it' }, { id: 'R2', text: 'x'.repeat(5000) }, { id: 'R3' }, { id: 'R1', text: 'dup' }, null];
    const items = [{ id: 'I1', category: 'scope', sourceFragments: [{ reqId: 'R1' }] }, { id: 'R2', category: 'compliance' }];
    const existing = [{ id: 'R2', text: 'reviewer edit' }];
    expect(Ts.mapCandidatesToEstablished(candidates, items, existing)).toEqual(Js.mapCandidatesToEstablished(candidates, items, existing));
    const many = Array.from({ length: 250 }, (_, i) => ({ id: 'C' + i, text: 't' }));
    expect(Ts.mapCandidatesToEstablished(many, [], [])).toEqual(Js.mapCandidatesToEstablished(many, [], []));
  });

  it('rankInterns, assignableBids, pickDeadline, resultText', () => {
    const interns = [{ identityId: UUID, email: 'b@x.com', name: 'Bea' }, { identityId: OTHER, email: 'A@x.com', name: 'Al', hasProject: true }, { email: 'no-id@x.com' }];
    expect(Ts.rankInterns(interns as never, ['a@x.com'])).toEqual(Js.rankInterns(interns, ['a@x.com']));
    const bids = [
      { key: KEY, title: 'Z', attested: true, candidateCount: 2, deadline: '2026-12-20T00:00:00Z' },
      { key: 'gws:bad', attested: true, candidateCount: 2 },
      { key: 'gws:11111111-2222-4333-8444-555555555555', title: 'A', attested: true, candidateCount: 1, deadline: null },
      { key: 'gws:22222222-2222-4333-8444-555555555555', attested: true, candidateCount: 1, deadline: '2026-12-01' },
      { key: 'gws:33333333-2222-4333-8444-555555555555', attested: false, candidateCount: 1 },
    ];
    expect(Ts.assignableBids(bids as never, '2026-12-08')).toEqual(Js.assignableBids(bids, '2026-12-08'));
    for (const d of [[null, '', 'garbage', '2026-12-20'], [], [undefined]]) expect(Ts.pickDeadline(d)).toEqual(Js.pickDeadline(d));
    const results = [null, { error: 'x' }, { blocked: { message: 'b' } }, { bids: [1, 2] }, { interns: [{ hasProject: false }] },
      { steps: ['a'], go: false }, { steps: [], go: false }, { steps: [], go: true, project: { tasks: 9 }, assigneeName: 'O', lastDue: '2026-12-20' },
      { steps: [], go: true, assigneeName: 'O' }, {}];
    for (const r of results) expect(Ts.resultText(r as never)).toEqual(Js.resultText(r));
  });

  it('the allowlist is still Ali only in both', () => {
    expect(Ts.ACTOR_ALLOWLIST).toEqual(Js.ACTOR_ALLOWLIST);
    expect(Ts.ACTOR_ALLOWLIST).toEqual(['ali@colaberry.com']);
  });
});
