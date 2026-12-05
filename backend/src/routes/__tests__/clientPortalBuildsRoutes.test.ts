/**
 * EV1.3 GET /api/portal/client/builds: a Guide client sees their team's builds; Build and Train clients get 404
 * (no such screen for them); the company comes from the session, never the query; no-store.
 */
const mockBuilds = jest.fn();
let mockEngagement: () => string | null = () => 'guide';
jest.mock('../../middlewares/participantAuth', () => ({ requireParticipant: (_q: unknown, _s: unknown, n: () => void) => n() }));
jest.mock('../../services/clientPortal/clientTeamBuilds', () => ({ clientTeamBuilds: (...a: unknown[]) => mockBuilds(...a) }));
jest.mock('../../services/enterpriseIntake/enterpriseEngagement', () => {
  const actual = jest.requireActual('../../services/enterpriseIntake/enterpriseEngagement');
  return { ...actual, screensForOrg: jest.fn(async () => actual.SCREENS_BY_ENGAGEMENT[mockEngagement() || 'build']) };
});
jest.mock('../../services/clientPortal/clientPortalAccess', () => {
  const actual = jest.requireActual('../../services/clientPortal/clientPortalAccess');
  return { ...actual, requireClientPortal: (req: { clientPortal?: unknown }, _s: unknown, n: () => void) => { req.clientPortal = { orgId: 'org-1', portalRole: 'viewer' }; n(); } };
});
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({}));

/* eslint-disable import/first */
import express from 'express';
import request from 'supertest';
import routes from '../clientPortalBuildsRoutes';
/* eslint-enable import/first */

const URL = '/api/portal/client/builds';
const app = express();
app.use(routes);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => res.status(500).json({ error: 'x' }));

beforeEach(() => { jest.clearAllMocks(); mockEngagement = () => 'guide'; mockBuilds.mockResolvedValue({ builds: [] }); });

describe('EV1.3 client builds route', () => {
  it('a Guide client gets their builds, for the session company only, with no-store', async () => {
    mockBuilds.mockResolvedValue({ builds: [{ id: 'b1', title: 'Invoice triage' }] });
    const r = await request(app).get(`${URL}?org_id=other`);
    expect(r.status).toBe(200);
    expect(r.body.builds[0].title).toBe('Invoice triage');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(mockBuilds).toHaveBeenCalledWith('org-1');
  });

  it.each(['build', 'train', null])('engagement %p has no builds screen: 404 and the service is never read', async (e) => {
    mockEngagement = () => e;
    expect((await request(app).get(URL)).status).toBe(404);
    expect(mockBuilds).not.toHaveBeenCalled();
  });

  it('an empty list is 200 with no builds; a service failure is passed to the error handler', async () => {
    expect((await request(app).get(URL)).body).toEqual({ builds: [] });
    mockBuilds.mockRejectedValue(new Error('db'));
    expect((await request(app).get(URL)).status).toBe(500);
  });
});
