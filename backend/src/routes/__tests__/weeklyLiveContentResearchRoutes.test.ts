jest.mock('../../services/weeklyLive/content/planInputs', () => ({
  ...jest.requireActual('../../services/weeklyLive/content/planInputs'),
  gatherPlanInputs: jest.fn(),
}));
jest.mock('../../services/weeklyLive/content/contentStore', () => ({
  ...jest.requireActual('../../services/weeklyLive/content/contentStore'),
  savePlan: jest.fn(),
}));
jest.mock('../../services/weeklyLive/content/contentDeliver', () => ({ deliverContentPlan: jest.fn() }));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { deliverContentPlan } from '../../services/weeklyLive/content/contentDeliver';
import { savePlan } from '../../services/weeklyLive/content/contentStore';
import { gatherPlanInputs } from '../../services/weeklyLive/content/planInputs';
import router from '../weeklyLivePlanRoutes';

/**
 * Building a content plan from a research ask (WL6.4): the buzz rules run server side, and a run that
 * could not finish is never posted to Piyush.
 */
const app = express(); app.use(express.json()); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const SID = '7a5a2e1c-1111-4c3e-9b11-9f0c0a0b0c0d';
const path = `/api/admin/live/sessions/${SID}/content-plan`;

const RESEARCH = {
  trends: [{ topic: 'gta 6', names: ['gta 6', 'gta vi'], likeOursQueries: ['gta 6 parody'] }],
  stories: [{ kind: 'revolutionary', label: 'nvidia', query: 'nvidia', names: ['nvidia'] }],
};

const proof = { label: 'nvidia', pass: true, fresh: true, proof: null };
const buzz = {
  pass: true,
  topic: { pass: true, days: 7, checked: 20, meeting: 5, proof: [] },
  likeOurs: { pass: true, days: 30, checked: 20, meeting: 4, proof: [] },
  reason: 'buzzing', humanCheck: 'looks right',
};

const ok = (over: Record<string, unknown> = {}) => ({
  trends: [{ label: 'gta 6', buzz }],
  stories: { revolutionary: proof },
  units: 303, checked: 2, failures: [], complete: true,
  ...over,
});

const post = (body: unknown, auth: string | null = bearer()) => {
  let r = request(app).post(path);
  if (auth) r = r.set('Authorization', auth);
  return r.send(body as object);
};

const base = { airDate: '2026-12-14', classTopic: 'Claude Code workflows' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  (gatherPlanInputs as jest.Mock).mockResolvedValue(ok());
  (savePlan as jest.Mock).mockResolvedValue({ saved: ['A', 'B', 'C', 'D'], skipped: [] });
  (deliverContentPlan as jest.Mock).mockResolvedValue({ outcome: { posted: true, todoId: 1, commentId: 2, revision: 1 } });
});

it('401 without a login, 403 for every scoped role and for sales', async () => {
  expect((await post({ ...base, research: RESEARCH }, null)).status).toBe(401);
  for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) {
    expect([mgmt_role, (await post({ ...base, research: RESEARCH }, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
  }
  expect((await post({ ...base, research: RESEARCH }, bearer({ role: 'sales' }))).status).toBe(403);
  expect(gatherPlanInputs).not.toHaveBeenCalled();
});

it('runs the checks and builds the plan from what came back', async () => {
  const r = await post({ ...base, research: RESEARCH });
  expect(r.status).toBe(200);
  expect(gatherPlanInputs).toHaveBeenCalledWith(RESEARCH);
  expect(r.body.research).toEqual({ checked: 2, units: 303, failures: [], complete: true });
  // The plan must be built FROM what came back, not from the body. A takes the first passing trend's
  // label as its title, and C carries the story keyed by its kind: both are only there if the gathered
  // inputs reached buildContentPlan.
  const short = (slot: string) => r.body.plan.shorts.find((x: { slot: string }) => x.slot === slot);
  expect(short('A')).toMatchObject({ role: 'viral_parody', title: 'gta 6' });
  expect(short('A').buzz).toMatchObject({ pass: true, reason: 'buzzing' });
  expect(short('C').stories).toEqual([{ kind: 'revolutionary', label: 'nvidia', pass: true, fresh: true, proof: null }]);
});

it('still accepts finished verdicts, so the hand path is not broken', async () => {
  const r = await post({ ...base, trends: [{ label: 'gta 6', buzz }] });
  expect(r.status).toBe(200);
  expect(gatherPlanInputs).not.toHaveBeenCalled();
  expect(r.body.research).toBeUndefined();
});

it('refuses both at once, because it would be unclear which the plan judged', async () => {
  const r = await post({ ...base, research: RESEARCH, trends: [{ label: 'gta 6', buzz }] });
  expect(r.status).toBe(400);
  expect(r.body.error).toMatch(/either/i);
  expect(gatherPlanInputs).not.toHaveBeenCalled();
  expect(savePlan).not.toHaveBeenCalled();
});

it('a bad ask is answered 400 with its reason, and nothing is saved', async () => {
  (gatherPlanInputs as jest.Mock).mockRejectedValue(Object.assign(new Error('two stories are both exciting: one story per kind, so neither is dropped'), { name: 'ValidationError' }));
  const r = await post({ ...base, research: RESEARCH });
  expect(r.status).toBe(400);
  expect(r.body.error).toMatch(/both exciting/);
  expect(savePlan).not.toHaveBeenCalled();
});

it('a research failure that is not the caller fault is a 500, not a plan built on nothing', async () => {
  (gatherPlanInputs as jest.Mock).mockRejectedValue(Object.assign(new Error('boom'), { name: 'TimeoutError' }));
  const r = await post({ ...base, research: RESEARCH });
  expect(r.status).toBe(500);
  expect(savePlan).not.toHaveBeenCalled();
});

describe('an incomplete research run', () => {
  const incomplete = ok({ trends: [], complete: false, checked: 1, failures: [{ what: 'gta 6', kind: 'trend', errorClass: 'RateLimitError' }] });

  it('is still built and saved, because the assembled plan is worth keeping', async () => {
    (gatherPlanInputs as jest.Mock).mockResolvedValue(incomplete);
    const r = await post({ ...base, research: RESEARCH });
    expect(r.status).toBe(200);
    expect(savePlan).toHaveBeenCalled();
    expect(r.body.research.complete).toBe(false);
    expect(r.body.research.failures[0]).toMatchObject({ what: 'gta 6', errorClass: 'RateLimitError' });
  });

  it('is NEVER posted, even when deliver was asked for', async () => {
    (gatherPlanInputs as jest.Mock).mockResolvedValue(incomplete);
    const r = await post({ ...base, research: RESEARCH, deliver: true });
    expect(r.status).toBe(200);
    expect(deliverContentPlan).not.toHaveBeenCalled();
    expect(r.body.delivery).toBeNull();
    expect(r.body.deliveryHeld).toMatch(/not posted/i);
  });

  it('does post when the run finished, so the hold is the failure and not the research path', async () => {
    const r = await post({ ...base, research: RESEARCH, deliver: true });
    expect(r.status).toBe(200);
    expect(deliverContentPlan).toHaveBeenCalled();
    expect(r.body.delivery).toMatchObject({ posted: true });
    expect(r.body.deliveryHeld).toBeUndefined();
  });

  it('logs the hold with its failures, so the silence is visible in the log too', async () => {
    (gatherPlanInputs as jest.Mock).mockResolvedValue(incomplete);
    const spy = jest.spyOn(console, 'error');
    await post({ ...base, research: RESEARCH, deliver: true });
    const lines = spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('research_incomplete'));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ outcome: 'failure', error_class: 'UpstreamUnavailable' });
  });
});

it.each([
  ['an unknown field', { ...base, research: { trends: [], nope: 1 } }],
  ['a trend with no topic', { ...base, research: { trends: [{ topic: '', names: [], likeOursQueries: [] }] } }],
  ['a story of no known kind', { ...base, research: { stories: [{ kind: 'hilarious', label: 'x', query: 'x', names: [] }] } }],
  ['more trends than the cap', { ...base, research: { trends: Array.from({ length: 9 }, (_, i) => ({ topic: `t${i}`, names: [], likeOursQueries: [] })) } }],
])('400 for %s', async (_what, body) => {
  const r = await post(body);
  expect(r.status).toBe(400);
  expect(gatherPlanInputs).not.toHaveBeenCalled();
});

it('names and joke queries may be left out', async () => {
  const r = await post({ ...base, research: { trends: [{ topic: 'gta 6' }] } });
  expect(r.status).toBe(200);
  expect(gatherPlanInputs).toHaveBeenCalledWith({ trends: [{ topic: 'gta 6', names: [], likeOursQueries: [] }] });
});

it('builds from the gathered inputs even when the body also has none of its own', async () => {
  // Guards the wiring itself: if the handler read the body instead of the gathered result, A would have
  // no title and C no stories, and the plan would quietly look like a week with nothing to work from.
  const r = await post({ ...base, research: RESEARCH });
  const short = (slot: string) => r.body.plan.shorts.find((x: { slot: string }) => x.slot === slot);
  expect(short('A').title).not.toBe('');
  expect(short('C').stories).toHaveLength(1);
  expect(r.body.plan.problems.join(' ')).not.toMatch(/A: no trend|C: no story/i);
});
