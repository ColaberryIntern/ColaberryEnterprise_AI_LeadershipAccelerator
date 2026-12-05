import type { Request, Response } from 'express';

const mockRecord = jest.fn();
const mockGuidance = jest.fn();
const mockFinished = jest.fn();
let mockCampusOn = true;
jest.mock('../../services/campus/campusActivityService', () => ({
  recordTourStep: (...a: unknown[]) => mockRecord(...a),
  recordGuidanceEvent: (...a: unknown[]) => mockGuidance(...a),
  readFinishedTours: (...a: unknown[]) => mockFinished(...a),
}));
jest.mock('../../services/campus/campusPilot', () => ({ campusOnFor: () => mockCampusOn }));
jest.mock('../campusRoutes', () => ({ logFailure: jest.fn() }));
jest.mock('../../middlewares/participantAuth', () => ({ requireParticipant: jest.fn() }));
// eslint-disable-next-line import/first
import { postTourProgressRoute, TourProgressBody, postGuidanceEventRoute, getTourProgressRoute } from '../campusTourProgressRoutes';
// eslint-disable-next-line import/first
import router from '../campusTourProgressRoutes';
// eslint-disable-next-line import/first
import { requireParticipant } from '../../middlewares/participantAuth';

/**
 * POST /api/portal/campus/tour/progress (Explorer Growth, 2026-10-26): the learner comes only from the token; a malformed or
 * impossible step is 400; the campus being off is 403; a database failure is 500; a good step is 204 and recorded once.
 */
function call(body: unknown): { status: number; json: unknown } {
  const out = { status: 0, json: undefined as unknown };
  const res = {
    status(s: number) { out.status = s; return this; },
    json(j: unknown) { out.json = j; return this; },
    end() { return this; },
  } as unknown as Response;
  const req = { body, participant: { sub: 'enr-1' } } as unknown as Request;
  return Object.assign(out, { promise: postTourProgressRoute(req, res) }) as never;
}
const run = async (body: unknown) => { const o = call(body) as unknown as { promise: Promise<void>; status: number; json: unknown }; await o.promise; return o; };

beforeEach(() => { mockRecord.mockReset(); mockRecord.mockResolvedValue(undefined); mockCampusOn = true; });

it('records a step for the token\'s learner and answers 204', async () => {
  const o = await run({ tour: 'explorer', stop: 3, total: 8 });
  expect(o.status).toBe(204);
  expect(mockRecord).toHaveBeenCalledWith('enr-1', { tour: 'explorer', stop: 3, total: 8, finished: false });
});

it('a finish is recorded as finished', async () => {
  await run({ tour: 'member', stop: 9, total: 9, finished: true });
  expect(mockRecord).toHaveBeenCalledWith('enr-1', { tour: 'member', stop: 9, total: 9, finished: true });
});

it.each([
  ['a stop past the end', { tour: 'explorer', stop: 9, total: 8 }],
  ['stop zero', { tour: 'explorer', stop: 0, total: 8 }],
  ['an unknown tour', { tour: 'staff', stop: 1, total: 8 }],
  ['an extra field (strict)', { tour: 'explorer', stop: 1, total: 8, enrollment_id: 'someone-else' }],
  ['no body', undefined],
])('%s is 400 and records nothing', async (_n, body) => {
  const o = await run(body);
  expect(o.status).toBe(400);
  expect(mockRecord).not.toHaveBeenCalled();
});

it('campus off is 403', async () => {
  mockCampusOn = false;
  expect((await run({ tour: 'explorer', stop: 1, total: 8 })).status).toBe(403);
  expect(mockRecord).not.toHaveBeenCalled();
});

it('a database failure is 500 with a stable class', async () => {
  mockRecord.mockRejectedValue(new Error('db down'));
  const o = await run({ tour: 'explorer', stop: 1, total: 8 });
  expect(o.status).toBe(500);
  expect(o.json).toEqual({ error: 'Could not record the tour step', error_class: 'TourProgressUnavailable' });
});

it('the schema refuses a stop past the total', () => {
  expect(TourProgressBody.safeParse({ tour: 'explorer', stop: 8, total: 8 }).success).toBe(true);
  expect(TourProgressBody.safeParse({ tour: 'explorer', stop: 8.5, total: 8 }).success).toBe(false);
});

/**
 * Aleem's principle 5 (2026-12-04): POST /api/portal/campus/guidance/event and GET /api/portal/campus/tour/progress.
 */
async function invoke(fn: (req: Request, res: Response) => Promise<void>, body?: unknown): Promise<{ status: number; json: unknown }> {
  const out = { status: 200, json: undefined as unknown };
  const res = {
    status(s: number) { out.status = s; return this; },
    json(j: unknown) { out.json = j; return this; },
    end() { return this; },
  } as unknown as Response;
  await fn({ body, participant: { sub: 'enr-1' } } as unknown as Request, res);
  return out;
}
const EID = '6f1c7a52-2c1e-4b0f-9d3a-1f2e3d4c5b6a';

describe('guidance events', () => {
  beforeEach(() => { mockGuidance.mockReset(); mockGuidance.mockResolvedValue(undefined); mockFinished.mockReset(); });

  it('records an event for the token\'s learner, nulls for what was not sent, and answers 204', async () => {
    const o = await invoke(postGuidanceEventRoute, { event_id: EID, event: 'tour_started', surface: 'tour', tour: 'member', source: 'gate' });
    expect(o.status).toBe(204);
    expect(mockGuidance).toHaveBeenCalledWith('enr-1', { eventId: EID, event: 'tour_started', surface: 'tour', tour: 'member', stop: null, total: null, source: 'gate' });
  });

  it.each([
    ['no event id', { event: 'tour_started', surface: 'tour' }],
    ['an event id that is not a uuid', { event_id: 'abc', event: 'tour_started', surface: 'tour' }],
    ['an unknown event', { event_id: EID, event: 'anything_goes', surface: 'tour' }],
    ['an unknown surface', { event_id: EID, event: 'tour_started', surface: 'somewhere' }],
    ['an unknown source', { event_id: EID, event: 'tour_started', surface: 'tour', source: 'email' }],
    ['a stop past the total', { event_id: EID, event: 'tour_stop', surface: 'tour', stop: 7, total: 6 }],
    ['an extra field (strict)', { event_id: EID, event: 'tour_started', surface: 'tour', enrollment_id: 'someone-else' }],
    ['no body', undefined],
  ])('%s is 400 and records nothing', async (_n, body) => {
    expect((await invoke(postGuidanceEventRoute, body)).status).toBe(400);
    expect(mockGuidance).not.toHaveBeenCalled();
  });

  it('campus off is 403 for both routes', async () => {
    mockCampusOn = false;
    expect((await invoke(postGuidanceEventRoute, { event_id: EID, event: 'tour_started', surface: 'tour' })).status).toBe(403);
    expect((await invoke(getTourProgressRoute)).status).toBe(403);
    expect(mockGuidance).not.toHaveBeenCalled();
    expect(mockFinished).not.toHaveBeenCalled();
  });

  it('a database failure is 500 with a stable class', async () => {
    mockGuidance.mockRejectedValue(new Error('db down'));
    const o = await invoke(postGuidanceEventRoute, { event_id: EID, event: 'tour_paused', surface: 'tour', tour: 'explorer', stop: 2, total: 3 });
    expect(o).toEqual({ status: 500, json: { error: 'Could not record the guidance event', error_class: 'GuidanceEventUnavailable' } });
  });

  it('GET returns the finished tours for the token\'s learner', async () => {
    mockFinished.mockResolvedValue(['explorer']);
    expect(await invoke(getTourProgressRoute)).toEqual({ status: 200, json: { finished: ['explorer'] } });
    expect(mockFinished).toHaveBeenCalledWith('enr-1');
  });

  it('GET failure is 500 with a stable class', async () => {
    mockFinished.mockRejectedValue(new Error('db down'));
    expect(await invoke(getTourProgressRoute)).toEqual({ status: 500, json: { error: 'Could not read tour progress', error_class: 'TourProgressUnavailable' } });
  });

  it('every route sits behind requireParticipant (401 without a token)', () => {
    const stack = (router as unknown as { stack: { route: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] } }[] }).stack;
    const routes = stack.map((l) => ({ path: l.route.path, method: Object.keys(l.route.methods)[0], first: l.route.stack[0].handle }));
    expect(routes).toEqual(expect.arrayContaining([
      { path: '/api/portal/campus/guidance/event', method: 'post', first: requireParticipant },
      { path: '/api/portal/campus/tour/progress', method: 'get', first: requireParticipant },
      { path: '/api/portal/campus/tour/progress', method: 'post', first: requireParticipant },
    ]));
  });
});
