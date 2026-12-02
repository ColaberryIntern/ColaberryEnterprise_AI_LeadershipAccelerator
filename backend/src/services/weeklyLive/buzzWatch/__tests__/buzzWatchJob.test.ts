jest.mock('../buzzWatchStore', () => ({ dueWatches: jest.fn(), saveResult: jest.fn(), claimAlert: jest.fn(), releaseAlert: jest.fn() }));
jest.mock('../../../emailService', () => ({ guardedSendMail: jest.fn(), resolveEmailRecipient: jest.fn() }));
jest.mock('../../recap/recapSendService', () => ({ RECAP_FROM: 'Ali <ali@colaberry.com>' }));

import * as store from '../buzzWatchStore';
import { runBuzzWatch } from '../buzzWatchJob';
import type { Watch } from '../buzzWatchRules';

/** WL9.2 nightly job: once per date, one email per drop, quota stops the night, failures keep the last result. */
const s = store as jest.Mocked<typeof store>;
const NOW = new Date('2026-12-03T08:00:00Z'); // 2 AM Central, Dec 3
const part = (pass: boolean) => ({ pass, days: 3, checked: 5, meeting: pass ? 4 : 1, proof: [] });
const result = (pass: boolean) => ({ pass, topic: part(true), likeOurs: part(pass), reason: pass ? 'Both parts pass.' : 'Jokes like ours: 1 of 3.', humanCheck: 'h', topicName: 't', checkedAt: '', searches: 2 });
const watch = (id: string, last_pass: boolean | null): Watch => ({ id, slot: 'B', topic: `topic ${id}`, names: [], queries: ['q'], post_on: '2026-12-04', last_checked_on: last_pass === null ? null : '2026-12-02', last_pass, last_reason: null, last_result: last_pass === null ? null : result(last_pass), alerted_on: null });

let check: jest.Mock; let send: jest.Mock;
const run = (over = {}) => runBuzzWatch({ now: NOW, check, send, isEnabled: () => true, ...over });
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined);
  check = jest.fn(); send = jest.fn().mockResolvedValue(undefined);
  s.saveResult.mockResolvedValue(true); s.claimAlert.mockResolvedValue(true); s.releaseAlert.mockResolvedValue(undefined);
});

it('does nothing at all when the kill switch is off', async () => {
  const r = await run({ isEnabled: () => false });
  expect(r).toMatchObject({ ran: false, reason: 'disabled' });
  expect(s.dueWatches).not.toHaveBeenCalled(); expect(check).not.toHaveBeenCalled();
});

it('checks each due watch on the Central date and stores the result', async () => {
  s.dueWatches.mockResolvedValue([watch('a', null), watch('b', true)]);
  check.mockResolvedValue(result(true));
  const r = await run();
  expect(s.dueWatches).toHaveBeenCalledWith('2026-12-03');
  expect(check).toHaveBeenCalledWith({ topic: 'topic a', names: [], likeOursQueries: ['q'] });
  expect(r.outcomes.map((o) => o.outcome)).toEqual(['first', 'held']);
  expect(send).not.toHaveBeenCalled();
});

it('never re-checks a watch already checked tonight or past its post date, even if the store returns it', async () => {
  s.dueWatches.mockResolvedValue([
    { ...watch('done', true), last_checked_on: '2026-12-03' },
    { ...watch('past', true), post_on: '2026-12-02' },
    watch('due', true),
  ]);
  check.mockResolvedValue(result(true));
  const r = await run();
  expect(check).toHaveBeenCalledTimes(1);
  expect(r.outcomes.map((o) => o.id)).toEqual(['due']);
});

it('a pass that turns into a fail sends exactly one email, to Ali, naming the Short', async () => {
  s.dueWatches.mockResolvedValue([watch('b', true)]);
  check.mockResolvedValue(result(false));
  const r = await run();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toBe('ali@colaberry.com');
  expect(send.mock.calls[0][1]).toContain('Short B "topic b" no longer passes');
  expect(r.outcomes[0]).toMatchObject({ outcome: 'dropped', alerted: true });
});

it('a second run the same night sends nothing: the alert claim is already taken', async () => {
  s.dueWatches.mockResolvedValue([watch('b', true)]);
  check.mockResolvedValue(result(false));
  s.claimAlert.mockResolvedValue(false);
  const r = await run();
  expect(send).not.toHaveBeenCalled();
  expect(r.outcomes[0]).toMatchObject({ outcome: 'dropped', alerted: false });
});

it('still failing, or recovering, sends nothing', async () => {
  s.dueWatches.mockResolvedValue([watch('a', false), watch('b', false)]);
  check.mockResolvedValueOnce(result(false)).mockResolvedValueOnce(result(true));
  const r = await run();
  expect(r.outcomes.map((o) => o.outcome)).toEqual(['still_failing', 'recovered']);
  expect(send).not.toHaveBeenCalled();
});

it('YouTube over quota stops the night and stores nothing', async () => {
  s.dueWatches.mockResolvedValue([watch('a', true), watch('b', true)]);
  check.mockRejectedValue(Object.assign(new Error('YouTube API rejected: quotaExceeded'), { status: 403 }));
  const r = await run();
  expect(r.stoppedForQuota).toBe(true);
  expect(check).toHaveBeenCalledTimes(1);
  expect(s.saveResult).not.toHaveBeenCalled();
});

it('one watch failing on a network error keeps its last result and the run goes on', async () => {
  s.dueWatches.mockResolvedValue([watch('a', true), watch('b', true)]);
  check.mockRejectedValueOnce(Object.assign(new Error('YouTube API 503'), { name: 'Error' })).mockResolvedValueOnce(result(true));
  const r = await run();
  expect(r.outcomes.map((o) => o.outcome)).toEqual(['youtube_failed', 'held']);
  expect(s.saveResult).toHaveBeenCalledTimes(1);
  expect(r.stoppedForQuota).toBe(false);
});

it('when the email fails, the claim is given back and tonight is not stored, so the next run retries', async () => {
  s.dueWatches.mockResolvedValue([watch('b', true)]);
  check.mockResolvedValue(result(false));
  send.mockRejectedValue(Object.assign(new Error('smtp down'), { name: 'SmtpError' }));
  const r = await run();
  expect(s.releaseAlert).toHaveBeenCalledWith('b', '2026-12-03');
  expect(s.saveResult).not.toHaveBeenCalled();
  expect(r.outcomes[0]).toMatchObject({ outcome: 'alert_failed', error_class: 'SmtpError' });
});

it('a result already stored tonight is reported as already checked', async () => {
  s.dueWatches.mockResolvedValue([watch('a', true)]);
  check.mockResolvedValue(result(true)); s.saveResult.mockResolvedValue(false);
  expect((await run()).outcomes[0].outcome).toBe('already_checked');
});
