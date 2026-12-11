jest.mock('../../services/weeklyLive/shorts/channelResults', () => ({
  ...jest.requireActual('../../services/weeklyLive/shorts/channelResults'),
  runChannelResults: jest.fn(),
}));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { runChannelResults } from '../../services/weeklyLive/shorts/channelResults';
import router from '../weeklyLivePlanRoutes';

/** What our own Shorts did: full administrators only, validated query, checked response, read-only. */
const app = express(); app.use(express.json()); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const PATH = '/api/admin/live/channel-results';
const get = (qs = '', auth: string | null = bearer()) => { let r = request(app).get(`${PATH}${qs}`); if (auth) r = r.set('Authorization', auth); return r.send(); };

const CHANNEL = 'UCb23caPCK7xW8roOkr_iKRA';
const SHORT = { id: 'a', url: 'https://www.youtube.com/shorts/a', title: 'A Short', views: 49, ageDays: 1, seconds: 30, role: 'unrecorded' as const };
const RESULTS = {
  channelId: CHANNEL, readAt: '2026-12-11T15:00:00.000Z', shorts: [SHORT], channelMedian: 49,
  rows: [{ role: 'unrecorded' as const, count: 1, median: 49, best: SHORT, worst: SHORT }], unrecorded: 1,
  lines: ['Channel median across 1 Shorts: 49 views.'],
};

const KEEP = process.env.WEEKLY_LIVE_CHANNEL_ID;
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  delete process.env.WEEKLY_LIVE_CHANNEL_ID;
  (runChannelResults as jest.Mock).mockResolvedValue(RESULTS);
});
afterAll(() => { if (KEEP === undefined) delete process.env.WEEKLY_LIVE_CHANNEL_ID; else process.env.WEEKLY_LIVE_CHANNEL_ID = KEEP; });

it('401 without a login, 403 for every scoped role and for sales', async () => {
  expect((await get(`?channelId=${CHANNEL}`, null)).status).toBe(401);
  for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) {
    expect([mgmt_role, (await get(`?channelId=${CHANNEL}`, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
  }
  expect((await get(`?channelId=${CHANNEL}`, bearer({ role: 'sales' }))).status).toBe(403);
  expect(runChannelResults).not.toHaveBeenCalled();
});

it('an admin reads the channel and gets the rows and the sentences', async () => {
  const r = await get(`?channelId=${CHANNEL}`);
  expect(r.status).toBe(200);
  expect(r.body.channelMedian).toBe(49);
  expect(r.body.lines[0]).toContain('Channel median');
  expect(runChannelResults).toHaveBeenCalledWith({ channelId: CHANNEL, withinDays: undefined, maxPages: undefined });
});

it('falls back to the configured channel when none is passed', async () => {
  process.env.WEEKLY_LIVE_CHANNEL_ID = CHANNEL;
  expect((await get()).status).toBe(200);
  expect(runChannelResults).toHaveBeenCalledWith({ channelId: CHANNEL, withinDays: undefined, maxPages: undefined });
});

it('says plainly that there is no channel to read rather than guessing one', async () => {
  const r = await get();
  expect(r.status).toBe(400);
  expect(r.body.error).toContain('WEEKLY_LIVE_CHANNEL_ID');
  expect(runChannelResults).not.toHaveBeenCalled();
});

it('ignores a malformed configured channel instead of asking YouTube for it', async () => {
  process.env.WEEKLY_LIVE_CHANNEL_ID = 'not-a-channel';
  expect((await get()).status).toBe(400);
  expect(runChannelResults).not.toHaveBeenCalled();
});

it.each([
  ['a channel id of the wrong shape', '?channelId=UCtooshort'],
  ['a channel id that does not begin UC', '?channelId=XXb23caPCK7xW8roOkr_iKRA'],
  ['a window of zero days', `?channelId=${CHANNEL}&withinDays=0`],
  ['a window beyond two years', `?channelId=${CHANNEL}&withinDays=731`],
  ['more pages than the quota allows', `?channelId=${CHANNEL}&maxPages=13`],
  ['an unknown parameter', `?channelId=${CHANNEL}&orderBy=views`],
])('rejects %s with 400 before YouTube is called', async (_name, qs) => {
  expect((await get(qs)).status).toBe(400);
  expect(runChannelResults).not.toHaveBeenCalled();
});

it('passes a window and a page budget through when they are given', async () => {
  await get(`?channelId=${CHANNEL}&withinDays=30&maxPages=2`);
  expect(runChannelResults).toHaveBeenCalledWith({ channelId: CHANNEL, withinDays: 30, maxPages: 2 });
});

it('YouTube down or over quota: 502 with a plain message, no internals', async () => {
  (runChannelResults as jest.Mock).mockRejectedValue(Object.assign(new Error('key=SECRET quotaExceeded'), { name: 'RateLimitError' }));
  const r = await get(`?channelId=${CHANNEL}`);
  expect(r.status).toBe(502);
  expect(JSON.stringify(r.body)).not.toContain('SECRET');
});

it('never answers 200 with a shape that does not match its declared type', async () => {
  (runChannelResults as jest.Mock).mockResolvedValue({ ...RESULTS, channelMedian: 'lots' });
  const r = await get(`?channelId=${CHANNEL}`);
  expect(r.status).toBe(500);
  expect(r.body.error).toContain('channelMedian');
});

it('in production it logs the breach and still answers, rather than refusing the read', async () => {
  const keep = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    (runChannelResults as jest.Mock).mockResolvedValue({ ...RESULTS, channelMedian: 'lots' });
    const r = await get(`?channelId=${CHANNEL}`);
    expect(r.status).toBe(200);
    expect(console.error).toHaveBeenCalled();
  } finally {
    if (keep === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = keep;
  }
});

it('a contract breach is never reported as a YouTube problem', async () => {
  (runChannelResults as jest.Mock).mockResolvedValue({ ...RESULTS, channelMedian: 'lots' });
  const r = await get(`?channelId=${CHANNEL}`);
  expect(r.status).not.toBe(502);
  expect(JSON.stringify(r.body)).not.toContain('YouTube');
});
