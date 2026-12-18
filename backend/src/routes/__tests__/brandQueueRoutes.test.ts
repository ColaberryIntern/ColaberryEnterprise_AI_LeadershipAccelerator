/**
 * BE2.1: the approval queue's two route sets. The service is mocked here (its behaviour is proved in
 * services/brandContent/__tests__/brandApprovalQueue.test.ts against the real content workflow);
 * this file proves sign-in, permission, input validation, error mapping and the actor each side passes.
 */
jest.mock('../../config/env', () => ({ env: { jwtSecret: ['q', 'secret', 'be21'].join('-'), nodeEnv: 'test', databaseUrl: 'postgres://u:p@127.0.0.1:1/none' } }));
jest.mock('../../modules/tenancy/adminScopeBridge', () => ({ contextFromAdminRequest: jest.fn() }));
const mockQueue = { readWeek: jest.fn(), approveSlot: jest.fn(), editSlot: jest.fn(), rescheduleSlot: jest.fn(), skipSlot: jest.fn() };
jest.mock('../../services/brandContent/approvalQueue', () => mockQueue);
const mockGetByBrand = jest.fn();
jest.mock('../../services/brandContent/programStore', () => ({ sequelizeProgramStore: { getByBrand: (...a: unknown[]) => mockGetByBrand(...a) } }));

import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { WorkflowError } from '../../services/content/contentWorkflowService';
import { adminQueueAccess, brandContentQueueRoutes } from '../admin/brandContentQueueRoutes';
import { boardBrandEngineRoutes, boardQueueAccess, type AdminLookup } from '../board/boardBrandEngineRoutes';
import type { PermissionCheck } from '../admin/brandContentProgramRoutes';

const SECRET = ['q', 'secret', 'be21'].join('-');
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const SLOT = '5b0a4a51-1b1f-4c0e-9d0e-2a4f6f1d9e10';
const ALI_ID = '7865c726-ea85-4ed3-bbd7-8413e334ecad';
const ADMIN = '/api/admin/marketing/brand-content/queue';
const BOARD = '/api/board/brand-engine/queue';
const PROGRAM = { id: 'p1', tenant_id: 't1', brand_id: BRAND, updated_at: '2026-12-11T00:00:00.000Z', fields: { approver_admin_id: ALI_ID } };

const SLOT_OUT = { id: SLOT, local_date: '2026-12-14', slot_key: 'am', scheduled_for: '2026-12-14T13:45:00.000Z', pillar: 'build', format: 'text', state: 'scheduled',
  item: { id: 'i1', status: 'scheduled', revision: 2, title: 'Post', body: 'Join us.', scheduled_for: '2026-12-14T13:45:00.000Z' } };
const MEDIA = [{ url: 'https://media.example/a.png', mime_type: 'image/png', alt_text: 'Before', position: 0 }];
const WEEK_SLOT = { ...SLOT_OUT, item: { ...SLOT_OUT.item, media: MEDIA } };
const WEEK = { brand_id: BRAND, week_start: '2026-12-14', today: '2026-12-14', today_slots: [WEEK_SLOT], week: [WEEK_SLOT] };

const token = (sub: string, email: string) => `Bearer ${jwt.sign({ sub, email, role: 'admin' }, SECRET)}`;
const ali = () => token(ALI_ID, 'ali@colaberry.com');
const other = () => token('1b1f3c0e-5b0a-4a51-9d0e-2a4f6f1d9e10', 'x@colaberry.com');
const aliOnly: PermissionCheck = async (a) => a.email === 'ali@colaberry.com';

function adminApp() {
  const a = express();
  a.use(express.json());
  a.use(brandContentQueueRoutes(adminQueueAccess(aliOnly)));
  return a;
}

const lookup: AdminLookup = {
  emailOf: async (id) => (id === ALI_ID ? 'Ali@Colaberry.com' : null),
  idOf: async (email) => (email.toLowerCase() === 'ali@colaberry.com' ? ALI_ID : null),
};
/** The board router behind a stand-in for requireBoard that sets req.board from a header. */
function boardApp() {
  const a = express();
  a.use(express.json());
  a.use((req: Request, _res: Response, next: NextFunction) => {
    const email = req.header('x-board');
    if (email) {
      req.board = {
        email, name: email, known: true, isApprover: false, sections: [], govMember: false,
        govProjects: [], agentDomains: [], sessionId: 's1',
      } as typeof req.board;
    }
    next();
  });
  a.use(boardBrandEngineRoutes(boardQueueAccess(lookup)));
  return a;
}

let errSpy: jest.SpyInstance; let logSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  mockGetByBrand.mockImplementation(async (b: string) => (b === BRAND ? PROGRAM : null));
  mockQueue.readWeek.mockResolvedValue(WEEK);
  mockQueue.approveSlot.mockResolvedValue({ slot: SLOT_OUT, already: false });
  mockQueue.editSlot.mockResolvedValue({ slot: { ...SLOT_OUT, state: 'drafted' }, invalidated: true, composer_url: '/admin/marketing/composer/i1' });
  mockQueue.rescheduleSlot.mockResolvedValue({ ...SLOT_OUT, state: 'drafted' });
  mockQueue.skipSlot.mockResolvedValue({ slot: { ...SLOT_OUT, state: 'skipped', item: null }, already: false });
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => { errSpy.mockRestore(); logSpy.mockRestore(); });

describe('BE2.1 admin queue routes', () => {
  it('GET returns the week to Ali', async () => {
    const r = await request(adminApp()).get(`${ADMIN}?brandId=${BRAND}`).set('Authorization', ali());
    expect(r.status).toBe(200);
    expect(r.body).toEqual(WEEK);
    expect(mockQueue.readWeek).toHaveBeenCalledWith(BRAND, expect.any(Date), undefined);
  });

  it('BE7.1: allow_link reaches the service only when it is true, and must be a boolean', async () => {
    const go = (body: object) => request(adminApp()).post(`${ADMIN}/${SLOT}/approve?brandId=${BRAND}`).set('Authorization', ali()).send(body);
    expect((await go({ revision: 2, allow_link: true })).status).toBe(200);
    expect(mockQueue.approveSlot).toHaveBeenLastCalledWith(BRAND, SLOT, 2, expect.anything(), expect.any(Date), { allowLink: true });
    await go({ revision: 2, allow_link: false });
    expect(mockQueue.approveSlot.mock.calls[1]).toHaveLength(5);
    expect((await go({ revision: 2, allow_link: 'yes' })).status).toBe(400);
  });

  it('approve passes the revision and Ali as the actor (admin id and email)', async () => {
    const r = await request(adminApp()).post(`${ADMIN}/${SLOT}/approve?brandId=${BRAND}`).set('Authorization', ali()).send({ revision: 2 });
    expect(r.status).toBe(200);
    expect(mockQueue.approveSlot).toHaveBeenCalledWith(BRAND, SLOT, 2, { adminId: ALI_ID, email: 'ali@colaberry.com' }, expect.any(Date));
  });

  it('edit, reschedule and skip reach the service with validated input', async () => {
    const app = adminApp();
    expect((await request(app).post(`${ADMIN}/${SLOT}/edit?brandId=${BRAND}`).set('Authorization', ali()).send({ revision: 2, body: 'New copy' })).body.invalidated).toBe(true);
    expect((await request(app).post(`${ADMIN}/${SLOT}/reschedule?brandId=${BRAND}`).set('Authorization', ali()).send({ revision: 2, scheduled_for: '2026-12-14T08:00:00-06:00' })).status).toBe(200);
    expect(mockQueue.rescheduleSlot.mock.calls[0][3]).toEqual(new Date('2026-12-14T14:00:00Z'));
    expect((await request(app).post(`${ADMIN}/${SLOT}/skip?brandId=${BRAND}`).set('Authorization', ali()).send({})).body.slot.state).toBe('skipped');
  });

  it('401 without a session; 403 for an admin not permitted on the brand, and the service is never called', async () => {
    const app = adminApp();
    expect((await request(app).get(`${ADMIN}?brandId=${BRAND}`)).status).toBe(401);
    expect((await request(app).post(`${ADMIN}/${SLOT}/approve?brandId=${BRAND}`).send({ revision: 2 })).status).toBe(401);
    expect((await request(app).get(`${ADMIN}?brandId=${BRAND}`).set('Authorization', other())).status).toBe(403);
    expect((await request(app).post(`${ADMIN}/${SLOT}/approve?brandId=${BRAND}`).set('Authorization', other()).send({ revision: 2 })).status).toBe(403);
    expect(mockQueue.readWeek).not.toHaveBeenCalled();
    expect(mockQueue.approveSlot).not.toHaveBeenCalled();
  });

  describe('BE2.6 audit: only the brand\'s approver works the queue, not everyone permitted on the brand', () => {
    const everyone: PermissionCheck = async () => true; // a super_admin or brand.write admin passes the brand rule
    const openApp = () => { const a = express(); a.use(express.json()); a.use(brandContentQueueRoutes(adminQueueAccess(everyone))); return a; };
    const superAdmin = () => `Bearer ${jwt.sign({ sub: '9d0e2a4f-6f1d-4e10-8b0a-4a511b1f0c3e', email: 'boss@colaberry.com', role: 'super_admin' }, SECRET)}`;

    it('a permitted admin who is not the approver gets 403 on read and on every decision, and the service is never called', async () => {
      for (const auth of [other(), superAdmin()]) {
        expect((await request(openApp()).get(`${ADMIN}?brandId=${BRAND}`).set('Authorization', auth)).status).toBe(403);
        expect((await request(openApp()).post(`${ADMIN}/${SLOT}/approve?brandId=${BRAND}`).set('Authorization', auth).send({ revision: 2 })).status).toBe(403);
        expect((await request(openApp()).post(`${ADMIN}/${SLOT}/skip?brandId=${BRAND}`).set('Authorization', auth).send({})).status).toBe(403);
      }
      expect(mockQueue.readWeek).not.toHaveBeenCalled();
      expect(mockQueue.approveSlot).not.toHaveBeenCalled();
      expect(mockQueue.skipSlot).not.toHaveBeenCalled();
    });

    it('the approver is matched on the admin id: Ali is the approver here and acts', async () => {
      expect((await request(openApp()).get(`${ADMIN}?brandId=${BRAND}`).set('Authorization', ali())).status).toBe(200);
    });

    it('with no approver set, only Ali (any email case) may act; a super_admin may not', async () => {
      mockGetByBrand.mockResolvedValue({ ...PROGRAM, fields: { approver_admin_id: null } });
      const aliUpper = `Bearer ${jwt.sign({ sub: ALI_ID, email: 'Ali@Colaberry.com', role: 'admin' }, SECRET)}`;
      expect((await request(openApp()).get(`${ADMIN}?brandId=${BRAND}`).set('Authorization', aliUpper)).status).toBe(200);
      expect((await request(openApp()).get(`${ADMIN}?brandId=${BRAND}`).set('Authorization', superAdmin())).status).toBe(403);
    });
  });

  it.each([
    ['a bad brandId', `${ADMIN}/${SLOT}/approve?brandId=nope`, { revision: 2 }],
    ['a bad slot id', `${ADMIN}/not-a-uuid/approve?brandId=${BRAND}`, { revision: 2 }],
    ['no revision', `${ADMIN}/${SLOT}/approve?brandId=${BRAND}`, {}],
    ['revision 0', `${ADMIN}/${SLOT}/approve?brandId=${BRAND}`, { revision: 0 }],
    ['an unknown field', `${ADMIN}/${SLOT}/approve?brandId=${BRAND}`, { revision: 2, force: true }],
    ['an empty edit body', `${ADMIN}/${SLOT}/edit?brandId=${BRAND}`, { revision: 2, body: '   ' }],
    ['an oversized edit body', `${ADMIN}/${SLOT}/edit?brandId=${BRAND}`, { revision: 2, body: 'x'.repeat(3001) }],
    ['a time with no offset', `${ADMIN}/${SLOT}/reschedule?brandId=${BRAND}`, { revision: 2, scheduled_for: '2026-12-14T08:00:00' }],
  ])('400 for %s, and nothing is called', async (_l, url, body) => {
    expect((await request(adminApp()).post(url).set('Authorization', ali()).send(body)).status).toBe(400);
    expect(mockQueue.approveSlot).not.toHaveBeenCalled();
    expect(mockQueue.editSlot).not.toHaveBeenCalled();
  });

  it('404 for a brand with no program, classed NoProgram so the page can tell it from a switched-off engine', async () => {
    const r = await request(adminApp()).get(`${ADMIN}?brandId=3f0d1c39-77f2-4b8e-9f43-0c6b8e7f2a11`).set('Authorization', ali());
    expect(r.status).toBe(404);
    expect(r.body.error_class).toBe('NoProgram');
  });

  it('a workflow refusal keeps its status and class (stale revision = 409)', async () => {
    mockQueue.approveSlot.mockRejectedValue(new WorkflowError('You approved revision 1; the post is now revision 2.', 409, 'StaleRevision'));
    const r = await request(adminApp()).post(`${ADMIN}/${SLOT}/approve?brandId=${BRAND}`).set('Authorization', ali()).send({ revision: 1 });
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: 'You approved revision 1; the post is now revision 2.', error_class: 'StaleRevision' });
  });

  it('anything else is a 500 with nothing leaked, logged with its class', async () => {
    mockQueue.skipSlot.mockRejectedValue(Object.assign(new Error('db password=hunter2'), { name: 'SequelizeConnectionError' }));
    const r = await request(adminApp()).post(`${ADMIN}/${SLOT}/skip?brandId=${BRAND}`).set('Authorization', ali()).send({});
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('hunter2');
    expect(errSpy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('brand_queue_admin_skip_failed');
  });
});

describe('BE2.1 board queue routes (SYNAPSE)', () => {
  it('the approver (matched by email, any case) acts with their admin id, so the event records them', async () => {
    const r = await request(boardApp()).post(`${BOARD}/${SLOT}/approve?brandId=${BRAND}`).set('x-board', 'ali@colaberry.com').send({ revision: 2 });
    expect(r.status).toBe(200);
    expect(mockQueue.approveSlot).toHaveBeenCalledWith(BRAND, SLOT, 2, { adminId: ALI_ID, email: 'ali@colaberry.com' }, expect.any(Date));
    expect((await request(boardApp()).get(`${BOARD}?brandId=${BRAND}`).set('x-board', 'ali@colaberry.com')).body).toEqual(WEEK);
  });

  it('anyone else signed in to the board gets 403; no board identity is 401', async () => {
    expect((await request(boardApp()).get(`${BOARD}?brandId=${BRAND}`).set('x-board', 'saitejesh@colaberry.com')).status).toBe(403);
    expect((await request(boardApp()).post(`${BOARD}/${SLOT}/skip?brandId=${BRAND}`).set('x-board', 'saitejesh@colaberry.com').send({})).status).toBe(403);
    expect((await request(boardApp()).get(`${BOARD}?brandId=${BRAND}`)).status).toBe(401);
    expect(mockQueue.readWeek).not.toHaveBeenCalled();
    expect(mockQueue.skipSlot).not.toHaveBeenCalled();
  });

  it('with no approver set, only Ali may act', async () => {
    mockGetByBrand.mockResolvedValue({ ...PROGRAM, fields: { approver_admin_id: null } });
    expect((await request(boardApp()).get(`${BOARD}?brandId=${BRAND}`).set('x-board', 'ali@colaberry.com')).status).toBe(200);
    expect((await request(boardApp()).get(`${BOARD}?brandId=${BRAND}`).set('x-board', 'kes@colaberry.com')).status).toBe(403);
  });

  describe('BE2.3 GET /api/board/brand-engine/brands (which brands this person approves)', () => {
    const OTHER = '6c1f2f0a-58f5-4a49-9a7c-0d1f7b8e2c33';
    const NOBODY_APPROVER = '9d8e7c6b-5a49-4c3b-8a2d-1e0f9a8b7c6d';
    const lister = jest.fn(async () => [
      { program: PROGRAM as never, name: 'The Workflow Architect' },
      { program: { ...PROGRAM, id: 'p2', brand_id: OTHER, fields: { approver_admin_id: 'someone-else' } } as never, name: 'Other brand' },
      { program: { ...PROGRAM, id: 'p3', brand_id: NOBODY_APPROVER, fields: { approver_admin_id: null } } as never, name: 'No approver set' },
    ]);
    const others: AdminLookup = { ...lookup, emailOf: async (id) => (id === ALI_ID ? 'ali@colaberry.com' : id === 'someone-else' ? 'kes@colaberry.com' : null) };
    const app = (list = lister) => {
      const a = express();
      a.use((req: Request, _res: Response, next: NextFunction) => {
        const email = req.header('x-board');
        if (email) req.board = { email, name: email, known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [], sessionId: 's1' } as typeof req.board;
        next();
      });
      a.use(boardBrandEngineRoutes(boardQueueAccess(others), list));
      return a;
    };
    const BRANDS = '/api/board/brand-engine/brands';

    it('Ali sees his brand and the one with no approver set; never a brand someone else approves', async () => {
      const r = await request(app()).get(BRANDS).set('x-board', 'Ali@Colaberry.com');
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ brands: [{ brand_id: BRAND, name: 'The Workflow Architect' }, { brand_id: NOBODY_APPROVER, name: 'No approver set' }] });
    });

    it('the other brand\'s approver sees only that brand; anyone else gets an empty list (the tab stays hidden)', async () => {
      expect((await request(app()).get(BRANDS).set('x-board', 'kes@colaberry.com')).body).toEqual({ brands: [{ brand_id: OTHER, name: 'Other brand' }] });
      expect((await request(app()).get(BRANDS).set('x-board', 'saitejesh@colaberry.com')).body).toEqual({ brands: [] });
    });

    it('no board identity is 401; a failed read is a logged 500 that leaks nothing', async () => {
      expect((await request(app()).get(BRANDS)).status).toBe(401);
      const r = await request(app(jest.fn(async () => { throw Object.assign(new Error('db secret detail'), { name: 'ConnectionError' }); }))).get(BRANDS).set('x-board', 'ali@colaberry.com');
      expect(r.status).toBe(500);
      expect(JSON.stringify(r.body)).not.toContain('secret');
      expect(errSpy.mock.calls.flat().join(' ')).toContain('brand_queue_board_brands_failed');
    });
  });

  it('an approver whose admin row is gone acts with a null id, never someone else\'s', async () => {
    const access = boardQueueAccess({ emailOf: async () => 'ali@colaberry.com', idOf: async () => null });
    const actor = await access.actorFor({ board: { email: 'ali@colaberry.com' } } as unknown as Request, PROGRAM as never);
    expect(actor).toEqual({ adminId: null, email: 'ali@colaberry.com' });
  });
});
