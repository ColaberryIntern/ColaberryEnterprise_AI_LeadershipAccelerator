/**
 * Admin gov-contract visibility routes. Proves: the section gate fronts both (403), the write also needs a full
 * admin (403), malformed ids and bodies are rejected before the service (400), a project with no qualification is
 * 404, a DB failure is a clean 500, and a valid hide/show reaches the service with the acting admin.
 */
let sectionAllows = true;
let fullAdmin = true;
jest.mock('../../../middlewares/authMiddleware', () => ({
  requireSection: () => (req: any, res: any, next: any) => {
    if (sectionAllows) { req.admin = { email: 'ali@colaberry.com' }; next(); } else { res.status(403).json({ error: 'Forbidden' }); }
  },
  requireFullAdmin: (_req: any, res: any, next: any) => (fullAdmin ? next() : res.status(403).json({ error: 'Full admin only' })),
}));
jest.mock('../../../middlewares/govProjectAccess', () => ({ resolveGovProjectActor: async () => ({ platformIdentityId: 'admin-1', email: 'ali@colaberry.com' }) }));
const getVis = jest.fn();
const setHidden = jest.fn();
jest.mock('../../../services/factory/govContractVisibility', () => ({
  getGovContractVisibility: (...a: any[]) => getVis(...a),
  setGovContractHidden: (...a: any[]) => setHidden(...a),
}));

import express from 'express';
import request from 'supertest';
import router from '../govContractVisibilityRoutes';

const app = express();
app.use(express.json());
app.use(router);

const PID = '3867b241-0761-4f1f-9a32-ffe3b47bf186';
const url = `/api/admin/gov-contracts/${PID}/visibility`;

beforeEach(() => {
  jest.clearAllMocks();
  sectionAllows = true; fullAdmin = true;
  getVis.mockResolvedValue({ hidden: false });
  setHidden.mockResolvedValue({ hidden: true, changed: true });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('GET visibility', () => {
  it('returns the flag', async () => {
    const res = await request(app).get(url);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ hidden: false });
    expect(getVis).toHaveBeenCalledWith(PID);
  });
  it('403 without the section', async () => {
    sectionAllows = false;
    expect((await request(app).get(url)).status).toBe(403);
    expect(getVis).not.toHaveBeenCalled();
  });
  it('400 on a non-uuid id, 404 with no qualification', async () => {
    expect((await request(app).get('/api/admin/gov-contracts/nope/visibility')).status).toBe(400);
    getVis.mockResolvedValue(null);
    expect((await request(app).get(url)).status).toBe(404);
  });
});

describe('POST visibility', () => {
  it('hides, passing the acting admin', async () => {
    const res = await request(app).post(url).send({ hidden: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ hidden: true, changed: true });
    expect(setHidden).toHaveBeenCalledWith(PID, true, 'admin-1');
  });
  it('shows again', async () => {
    setHidden.mockResolvedValue({ hidden: false, changed: true });
    const res = await request(app).post(url).send({ hidden: false });
    expect(res.status).toBe(200);
    expect(setHidden).toHaveBeenCalledWith(PID, false, 'admin-1');
  });
  it('403 for a section holder who is not a full admin', async () => {
    fullAdmin = false;
    expect((await request(app).post(url).send({ hidden: true })).status).toBe(403);
    expect(setHidden).not.toHaveBeenCalled();
  });
  it('400 on a missing, non-boolean or padded body, or a bad id', async () => {
    for (const body of [{}, { hidden: 'yes' }, { hidden: true, extra: 1 }]) {
      expect((await request(app).post(url).send(body)).status).toBe(400);
    }
    expect((await request(app).post('/api/admin/gov-contracts/x/visibility').send({ hidden: true })).status).toBe(400);
    expect(setHidden).not.toHaveBeenCalled();
  });
  it('404 with no qualification, 500 on a DB failure', async () => {
    setHidden.mockResolvedValue(null);
    expect((await request(app).post(url).send({ hidden: true })).status).toBe(404);
    setHidden.mockRejectedValue(new Error('db down'));
    const res = await request(app).post(url).send({ hidden: true });
    expect(res.status).toBe(500);
    expect(res.body.error).not.toMatch(/db down/);
  });
});
