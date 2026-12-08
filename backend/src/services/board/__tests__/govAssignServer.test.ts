/**
 * GV1.4 server assign: validation before any read, the planner's refusals change nothing, an already-assigned bid writes
 * nothing (idempotent re-run), and step errors are classified.
 */
const rows: Record<string, any[]> = {};
const mockQuery = jest.fn(async (sql: string) => {
  for (const [k, v] of Object.entries(rows)) if (sql.includes(k)) return v;
  return [];
});
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: [string]) => mockQuery(...a) } }));
const mockRecord = jest.fn(), mockApprove = jest.fn(), mockMaterialize = jest.fn(), mockAuthorize = jest.fn();
jest.mock('../../factory/govQualification', () => ({ recordDecision: (...a: unknown[]) => mockRecord(...a), approveDecoupledQualification: (...a: unknown[]) => mockApprove(...a) }));
jest.mock('../../factory/govPipeline', () => ({ resolveGovCloseDateWithVetting: () => '2026-12-20' }));
jest.mock('../../factory/govProjectMaterialization', () => ({ materializeGovBuildProject: (...a: unknown[]) => mockMaterialize(...a) }));
jest.mock('../../factory/buildAuthorization', () => ({ authorizeBuild: (...a: unknown[]) => mockAuthorize(...a) }));

import { runAssign, classify, withTimeout, AssignStepError } from '../govAssignServer';

const KEY = 'gws:735ff75e-295f-4e1b-90f2-1d9f1c849673';
const UUID = '11111111-2222-3333-4444-555555555555';
const run = (o: Partial<{ key: string; assignee: string; actor: string }> = {}) => runAssign({ key: KEY, assignee: UUID, actor: 'ali@colaberry.com', runId: 'r1', ...o });
let logSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); for (const k of Object.keys(rows)) delete rows[k]; logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => logSpy.mockRestore());

it('refuses Kes, a bad key and a bad assignee before reading anything', async () => {
  await expect(run({ actor: 'kes@colaberry.com' })).rejects.toMatchObject({ errorClass: 'ValidationError' });
  await expect(run({ key: 'gws:x' })).rejects.toMatchObject({ errorClass: 'ValidationError' });
  await expect(run({ assignee: 'nope' })).rejects.toMatchObject({ errorClass: 'ValidationError' });
  expect(mockQuery).not.toHaveBeenCalled();
});

it('no qualification: blocked, nothing written', async () => {
  rows['FROM platform_identities WHERE id'] = [{ id: UUID, primary_email: 'o@x.com', display_name: 'Omolola' }];
  const out = await run();
  expect(out.blocked?.reason).toBe('no_qualification');
  expect(out.text).toMatch(/Upload its solicitation ZIP/);
  expect(mockRecord).not.toHaveBeenCalled(); expect(mockMaterialize).not.toHaveBeenCalled(); expect(mockAuthorize).not.toHaveBeenCalled();
});

it('already assigned to this intern and authorized: a re-run changes nothing', async () => {
  rows['FROM gov_qualifications'] = [{ id: 'q1', version: 4, decision: 'approved_bid_pursuit', delivery_project_id: 'dp1', requirements_json: { reviewedDocuments: [{ method: 'solicitation_zip', sha256: 'h' }], established: [{ id: 'R1', text: 't' }] } }];
  rows['FROM contract_tracks t'] = [{ project_id: 'p1', email: 'o@x.com', full_name: 'Omolola' }];
  rows['FROM platform_identities WHERE primary_email'] = [{ id: UUID }];
  rows['FROM build_authorizations'] = [{ '?column?': 1 }];
  rows['FROM platform_identities WHERE id'] = [{ id: UUID, primary_email: 'o@x.com', display_name: 'Omolola' }];
  const out = await run();
  expect(out.steps).toEqual([]);
  expect(out.text).toBe('Already assigned to Omolola. Nothing changed.');
  expect(mockRecord).not.toHaveBeenCalled(); expect(mockApprove).not.toHaveBeenCalled(); expect(mockMaterialize).not.toHaveBeenCalled(); expect(mockAuthorize).not.toHaveBeenCalled();
});

it('assigned to someone else: blocked as already_assigned, nothing written', async () => {
  rows['FROM gov_qualifications'] = [{ id: 'q1', version: 4, decision: 'approved_bid_pursuit', delivery_project_id: 'dp1', requirements_json: {} }];
  rows['FROM contract_tracks t'] = [{ project_id: 'p1', email: 'obi@x.com', full_name: 'Obi' }];
  rows['FROM platform_identities WHERE primary_email'] = [{ id: '99999999-2222-3333-4444-555555555555' }];
  rows['FROM platform_identities WHERE id'] = [{ id: UUID, primary_email: 'o@x.com', display_name: 'Omolola' }];
  const out = await run();
  expect(out.blocked?.reason).toBe('already_assigned');
  expect(out.assigneeName).toBe('Obi');
  expect(mockMaterialize).not.toHaveBeenCalled();
});

it('an intern with no platform identity is NotFound', async () => {
  await expect(run()).rejects.toMatchObject({ errorClass: 'NotFound' });
});

describe('classify and withTimeout', () => {
  it('maps service errors to stable classes', () => {
    expect(classify(new AssignStepError('Blocked', 'x'))).toBe('Blocked');
    expect(classify(Object.assign(new Error('x'), { name: 'StaleVersionConflictError' }))).toBe('Conflict');
    expect(classify(Object.assign(new Error('x'), { name: 'GovMaterializeError', reason: 'decompose_error' }))).toBe('UpstreamUnavailable');
    expect(classify(Object.assign(new Error('x'), { name: 'GovMaterializeError', reason: 'bad_input' }))).toBe('Blocked');
    expect(classify(new TypeError('x'))).toBe('Internal');
  });
  it('times out a hanging step with a Timeout class', async () => {
    await expect(withTimeout(new Promise(() => undefined), 10, 'materialize')).rejects.toMatchObject({ errorClass: 'Timeout' });
  });
});
