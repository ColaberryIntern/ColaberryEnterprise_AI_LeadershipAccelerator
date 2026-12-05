jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret', sbpPipelineEnabled: true }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockBuildState = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({
  verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: jest.fn() },
}));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));
jest.mock('../../services/sbp/sbpOrchestrator', () => ({ getBuildState: (...a: unknown[]) => mockBuildState(...a), DELIVERED_STATUSES: [] }));

import express from 'express';
import request from 'supertest';
import sbpRoutes from '../sbpRoutes';
import Project from '../../models/Project';
import boardRouter, { setBoardReady } from '../boardRoutes';

/**
 * SE1.3 (CC-20261205-sch1): the Project tab through the bridge runs the REAL sbpRoutes, including its ownership guard
 * (requireOwnedProject: 404 for "not yours" and "does not exist" alike). A student can only ever open their own build.
 */
const app = express();
app.use(express.json());
app.use(sbpRoutes);
app.use(boardRouter);
app.use((_req, res) => { res.status(401).json({ error: 'stray requireAdmin' }); });

const ADA = { email: 'ada@example.com', name: 'Ada', known: false, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [],
  student: { enrollmentId: 'enr-ada', cohortId: 'c1', activeProjectId: null } };
const board = () => { mockVerifyBoard.mockResolvedValue({ email: ADA.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(ADA); return { Authorization: 'Bearer board.token.x' }; };
const MINE = '11111111-1111-4111-8111-111111111111', BENS = '22222222-2222-4222-8222-222222222222', NONE = '33333333-3333-4333-8333-333333333333';
const B = '/api/board/school/portal/api/portal/sbp/builds';

beforeEach(() => {
  jest.restoreAllMocks(); jest.clearAllMocks(); setBoardReady(true);
  const owners: Record<string, string> = { [MINE]: 'enr-ada', [BENS]: 'enr-ben' };
  jest.spyOn(Project, 'findByPk').mockImplementation((async (id: string) => (owners[id] ? { id, enrollment_id: owners[id] } : null)) as never);
});

describe('the Project tab through the bridge', () => {
  it("another student's project answers the portal's own 404, identical to a project that does not exist", async () => {
    const theirs = await request(app).get(`${B}/${BENS}`).set(board());
    const missing = await request(app).get(`${B}/${NONE}`).set(board());
    expect([theirs.status, missing.status]).toEqual([404, 404]);
    expect(theirs.body).toEqual({ error: 'Project not found' });
    expect(theirs.body).toEqual(missing.body);
    expect(mockBuildState).not.toHaveBeenCalled();
  });

  it('their own project passes the ownership guard and reaches the build state', async () => {
    mockBuildState.mockResolvedValue(null);
    const r = await request(app).get(`${B}/${MINE}`).set(board());
    expect(r.status).toBe(404); expect(r.body).toEqual({ error: 'No build for this project' }); // past the guard
    expect(mockBuildState).toHaveBeenCalledWith(MINE);
  });
});
