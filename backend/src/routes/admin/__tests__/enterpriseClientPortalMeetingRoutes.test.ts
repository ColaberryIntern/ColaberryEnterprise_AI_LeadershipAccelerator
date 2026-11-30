/**
 * EP1.6 staff meeting and recap routes through the REAL section gate: 401, mentor 403, malformed id 400, unknown
 * client 404 on every route; bad bodies 400; another company's meeting 404; publish without a recap 409.
 */
const mockIntakeFind = jest.fn();
const mockSvc = { listMeetings: jest.fn(), saveRecap: jest.fn(), publishRecap: jest.fn(), draftRecap: jest.fn() };
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) } }));
jest.mock('../../../services/clientPortal/staffMeetings', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffMeetings');
  return { ...real, listMeetings: (...a: unknown[]) => mockSvc.listMeetings(...a), saveRecap: (...a: unknown[]) => mockSvc.saveRecap(...a),
    publishRecap: (...a: unknown[]) => mockSvc.publishRecap(...a), draftRecap: (...a: unknown[]) => mockSvc.draftRecap(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalMeetingRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const { MeetingNotFound, RecapMissing } = jest.requireActual('../../../services/clientPortal/staffMeetings');
const ID = '11111111-2222-4333-8444-555555555555';
const MID = '22222222-3333-4444-8555-666666666666';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/meetings`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const RECAP = { summary: 'Agreed.', decisions: ['Round to the dollar'], actions: [] };
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
type Verb = 'get' | 'put' | 'post';
const ROUTES: Array<[Verb, string, unknown]> = [['get', '', {}], ['put', `/${MID}/recap`, RECAP], ['post', `/${MID}/recap/draft`, { notes: 'n' }], ['put', `/${MID}/recap/published`, { published: true }]];
const call = (verb: Verb, url: string, auth?: string) => { const r = request(app)[verb](url); return auth ? r.set('Authorization', auth) : r; };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

beforeEach(() => { jest.clearAllMocks(); mockIntakeFind.mockReset().mockResolvedValue(row({ org_id: 'org-1' })); });

describe('EP1.6 staff meeting routes', () => {
  it('every route: 401, mentor 403, malformed client id 400, unknown client 404; no service call', async () => {
    for (const [verb, p, body] of ROUTES) {
      expect((await call(verb, `${BASE}${p}`).send(body as object)).status).toBe(401);
      expect((await call(verb, `${BASE}${p}`, MENTOR).send(body as object)).status).toBe(403);
      expect((await call(verb, `/api/admin/enterprise-clients/x/portal/meetings${p}`, REVENUE).send(body as object)).status).toBe(400);
      mockIntakeFind.mockResolvedValueOnce(null);
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(404);
    }
    expect(Object.values(mockSvc).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it('pass-through with the resolved company; bad bodies and ids 400', async () => {
    mockSvc.saveRecap.mockResolvedValue({ id: MID });
    mockSvc.draftRecap.mockResolvedValue({ recap: RECAP, aiFailed: false });
    await call('put', `${BASE}/${MID}/recap`, REVENUE).send(RECAP);
    expect(mockSvc.saveRecap).toHaveBeenCalledWith('org-1', MID, { ...RECAP });
    await call('post', `${BASE}/${MID}/recap/draft`, REVENUE).send({ notes: 'the notes' });
    expect(mockSvc.draftRecap).toHaveBeenCalledWith('org-1', MID, 'the notes');
    for (const [verb, p, body] of [['put', `/${MID}/recap`, { recordingUrl: 'nope' }], ['post', `/${MID}/recap/draft`, {}], ['put', `/${MID}/recap/published`, { published: 'yes' }], ['put', '/not-a-uuid/recap', RECAP]] as const) {
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(400);
    }
  });

  it('another company\'s meeting 404; publishing without a recap 409', async () => {
    mockSvc.saveRecap.mockRejectedValueOnce(new MeetingNotFound());
    expect((await call('put', `${BASE}/${MID}/recap`, REVENUE).send(RECAP)).status).toBe(404);
    mockSvc.publishRecap.mockRejectedValueOnce(new RecapMissing());
    expect((await call('put', `${BASE}/${MID}/recap/published`, REVENUE).send({ published: true })).status).toBe(409);
  });
});
