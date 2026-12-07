jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockLoadStories = jest.fn();
jest.mock('../../services/board/boardStories', () => ({ loadStories: (...a: unknown[]) => mockLoadStories(...a) }));
jest.mock('../campusRoutes', () => ({
  logFailure: jest.fn(),
  sendValidated: (res: any, schema: any, body: any) => { schema.parse(body); res.json(body); },
}));

import express from 'express';
import request from 'supertest';
import { schoolRoutes } from '../board/boardSchoolRoutes';

/** SE1.3 (CC-20261205-sch1): GET /api/board/school/stories, the student's active project stories. */
const STORY = { id: 't1', projectId: 'p1', storyId: 'S1', title: 'Connect the data', status: 'todo', position: 1, verified: false, verifiedAt: null,
  dueOn: '2026-12-21', blockedBy: [], release: 'R1', isTurn: true };

function appWith(activeProjectId: (id: string) => Promise<string | null>, who: object, supportRoom = jest.fn(async (c: string) => ({ id: `support-room-${c}` }))) {
  const app = express();
  app.use((req, _res, next) => { (req as any).board = who; next(); });
  app.use(schoolRoutes({ activeProjectId, supportRoom }));
  return app;
}
const STUDENT = { email: 'ada@example.com', student: { enrollmentId: 'enr-ada', cohortId: 'c1', activeProjectId: 'stale-cached' } };

beforeEach(() => jest.clearAllMocks());

describe('GET /api/board/school/stories', () => {
  it('reads the active project FRESH for the student\'s own enrollment (not the cached identity copy) and returns its stories', async () => {
    const lookup = jest.fn(async () => 'p1');
    mockLoadStories.mockResolvedValue(new Map([['p1', [STORY]]]));
    const r = await request(appWith(lookup, STUDENT)).get('/api/board/school/stories').expect(200);
    expect(lookup).toHaveBeenCalledWith('enr-ada');
    expect(mockLoadStories).toHaveBeenCalledWith(['p1']);
    expect(r.body).toEqual({ projectId: 'p1', stories: [STORY], portalUrl: '/portal/projects' });
    expect(r.body.stories[0]).toMatchObject({ isTurn: true, dueOn: '2026-12-21' });
  });

  it('no project yet: an empty list and no story read (the week-3 nudge decides what to show)', async () => {
    const r = await request(appWith(async () => null, STUDENT)).get('/api/board/school/stories').expect(200);
    expect(r.body).toEqual({ projectId: null, stories: [], portalUrl: '/portal/projects' });
    expect(mockLoadStories).not.toHaveBeenCalled();
  });

  it('a non-student board session gets 401 access_ended and nothing is read', async () => {
    const lookup = jest.fn();
    const r = await request(appWith(lookup, { email: 'kes@colaberry.com', known: true })).get('/api/board/school/stories');
    expect(r.status).toBe(401); expect(r.body.reason).toBe('access_ended'); expect(lookup).not.toHaveBeenCalled();
  });

  it('a database failure is one logged sentence, 500, never a stack trace', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await request(appWith(async () => { throw new Error('db down'); }, STUDENT)).get('/api/board/school/stories');
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('db down');
    spy.mockRestore();
  });

  it('is idempotent: the same call twice gives the same answer', async () => {
    mockLoadStories.mockResolvedValue(new Map([['p1', [STORY]]]));
    const app = appWith(async () => 'p1', STUDENT);
    const a = await request(app).get('/api/board/school/stories');
    const b = await request(app).get('/api/board/school/stories');
    expect(a.body).toEqual(b.body);
  });
});

describe('GET /api/board/school/connect', () => {
  it("returns the student's own batch and its #support room (ensured for THEIR cohort only)", async () => {
    const supportRoom = jest.fn(async (c: string) => ({ id: `support-room-${c}` }));
    const r = await request(appWith(async () => null, STUDENT, supportRoom)).get('/api/board/school/connect').expect(200);
    expect(r.body).toEqual({ cohortId: 'c1', supportRoomId: 'support-room-c1', aiSupport: [] });
    expect(supportRoom).toHaveBeenCalledWith('c1');
  });
  it('a student with no batch yet gets no support room and nothing is created', async () => {
    const supportRoom = jest.fn();
    const who = { ...STUDENT, student: { ...STUDENT.student, cohortId: null } };
    const r = await request(appWith(async () => null, who, supportRoom as any)).get('/api/board/school/connect').expect(200);
    expect(r.body).toEqual({ cohortId: null, supportRoomId: null, aiSupport: [] }); expect(supportRoom).not.toHaveBeenCalled();
  });
  // SW5.2 (Ali, 2026-12-07: "registered AI Agents like Maya, Reese and Dara ... should show as support members that are always online").
  it('lists the AI support desks for THIS student, off-duty desks with no enrollment id', async () => {
    const aiSupport = jest.fn(async () => [{ id: 'reese' as const, name: 'Reese', title: 'Mentor desk', enrollmentId: 'enr-reese' }, { id: 'maya' as const, name: 'Maya', title: 'Admissions', enrollmentId: null }]);
    const app = express(); app.use((req, _res, next) => { (req as any).board = STUDENT; next(); });
    app.use(schoolRoutes({ activeProjectId: async () => null, supportRoom: async (c) => ({ id: 'sr-' + c }), aiSupport }));
    const r = await request(app).get('/api/board/school/connect').expect(200);
    expect(r.body.aiSupport).toEqual([{ id: 'reese', name: 'Reese', title: 'Mentor desk', enrollmentId: 'enr-reese' }, { id: 'maya', name: 'Maya', title: 'Admissions', enrollmentId: null }]);
    expect(aiSupport).toHaveBeenCalledWith('enr-ada');
  });
  it('a failed desk lookup lists no AI support and Connect still answers', async () => {
    const app = express(); app.use((req, _res, next) => { (req as any).board = STUDENT; next(); });
    app.use(schoolRoutes({ activeProjectId: async () => null, supportRoom: async (c) => ({ id: 'sr-' + c }), aiSupport: async () => { throw new Error('desk db down'); } }));
    const r = await request(app).get('/api/board/school/connect').expect(200);
    expect(r.body).toEqual({ cohortId: 'c1', supportRoomId: 'sr-c1', aiSupport: [] });
  });
  it('a non-student gets 401 access_ended; a store failure is a 500 without the error text', async () => {
    expect((await request(appWith(async () => null, { email: 'x@y.co' })).get('/api/board/school/connect')).status).toBe(401);
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await request(appWith(async () => null, STUDENT, jest.fn(async () => { throw new Error('db down'); }) as any)).get('/api/board/school/connect');
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('db down');
    spy.mockRestore();
  });
});
