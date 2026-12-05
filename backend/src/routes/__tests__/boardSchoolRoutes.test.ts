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

function appWith(activeProjectId: (id: string) => Promise<string | null>, who: object) {
  const app = express();
  app.use((req, _res, next) => { (req as any).board = who; next(); });
  app.use(schoolRoutes({ activeProjectId }));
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
