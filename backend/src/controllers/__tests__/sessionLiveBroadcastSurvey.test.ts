jest.mock('../../services/sessionLiveStateService', () => ({ ...jest.requireActual('../../services/sessionLiveStateService'), setBroadcast: jest.fn() }));
jest.mock('../../services/weeklyLive/survey/surveyStore', () => ({ markOpened: jest.fn() }));
jest.mock('../../services/broadcast/broadcastClipMarkerService', () => ({ recordClipMarker: jest.fn().mockResolvedValue(undefined) }));

import type { Request, Response } from 'express';
import { handleSetBroadcast } from '../sessionLiveController';
import { setBroadcast } from '../../services/sessionLiveStateService';
import { markOpened } from '../../services/weeklyLive/survey/surveyStore';

/** WL5.6: the deck broadcasts a class survey (no options) and its first broadcast starts the KPI clock. */
const SID = '5b8a95b7-1a88-42d5-b257-fd786d071f6e';
const call = async (body: object) => {
  const res = { statusCode: 200, body: null as unknown, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } };
  const next = jest.fn();
  await handleSetBroadcast({ params: { id: SID }, body } as unknown as Request, res as unknown as Response, next);
  await new Promise((r) => setImmediate(r));
  return { res, next };
};
const survey = (q: object = {}) => ({ phase: 'question', slide_index: 6, question: { key: 'eats-your-week', kind: 'survey', q: 'What eats your week?', ask: 'Pick one to automate.', options: [], theater: { state: 'voting' }, ...q } });

beforeEach(() => { jest.clearAllMocks(); (markOpened as jest.Mock).mockResolvedValue(undefined); });

it('accepts a survey with no options, stores it as a survey, and records the open once per broadcast', async () => {
  const { res } = await call(survey());
  expect(res.statusCode).toBe(200);
  const stored = (setBroadcast as jest.Mock).mock.calls[0][1];
  expect(stored.question).toMatchObject({ key: 'eats-your-week', kind: 'survey', options: [], ask: 'Pick one to automate.', answer: null, revealed: false, theater: { state: 'voting' } });
  expect(markOpened).toHaveBeenCalledWith(SID, 'eats-your-week', 'What eats your week?', 'Pick one to automate.');
});

it('a survey key outside the slide-key shape is a 400 and stores nothing', async () => {
  const { res } = await call(survey({ key: 'Bad Key!' }));
  expect(res.statusCode).toBe(400);
  expect(setBroadcast).not.toHaveBeenCalled();
});

it('a poll still needs options (unchanged), and records no survey', async () => {
  const { res } = await call({ phase: 'question', question: { key: 'k', kind: 'poll', q: 'Q', options: [] } });
  expect(res.statusCode).toBe(400);
  expect(markOpened).not.toHaveBeenCalled();
});

it('a failed open record never fails the advance: it is logged', async () => {
  (markOpened as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('down'), { name: 'SequelizeConnectionError' }));
  const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const { res } = await call(survey());
  await new Promise((r) => setTimeout(r, 10));
  expect(res.statusCode).toBe(200);
  expect(err.mock.calls.map((c) => String(c[0])).join('\n')).toContain('weekly_live.survey.open_failed');
});
