import { withProgressFlags } from '../govProgressCards';
import type { ProgressCardRow } from '../govProgressStore';

/** GP4 attempt 2: the queue's gov cards carry the poster's flags from ONE batched read, so the chips show unopened. */
const A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000002', C = 'cccccccc-0000-4000-8000-000000000003';
const TUE = new Date('2026-12-08T18:00:00Z'); // Tuesday noon Central
const card = (projectId: string) => ({ projectId, title: projectId.slice(0, 1) });
const row = (projectId: string, o: Partial<ProgressCardRow> = {}): ProgressCardRow => ({ projectId, lastActivityAt: null, failures: 0, working: true, ...o });

it('happy: one read for the deduped ids; stale (Friday → Tuesday) and paused (3 failures) flags per card', async () => {
  const read = jest.fn(async () => [row(A, { lastActivityAt: '2026-12-04T20:00:00.000Z', failures: 3 }), row(B, { lastActivityAt: '2026-12-07T20:00:00.000Z', failures: 2 })]);
  const out = await withProgressFlags([card(A), card(B), card(A)], TUE, read);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith([A, B]);
  expect(out.map((c) => c.progress)).toEqual([
    { noUpdateSince: '2026-12-04T20:00:00.000Z', updatesPaused: true },
    { noUpdateSince: null, updatesPaused: false },
    { noUpdateSince: '2026-12-04T20:00:00.000Z', updatesPaused: true },
  ]);
  expect(out[0]).toMatchObject({ projectId: A, title: 'a' }); // the card's own fields kept
});

it('a submitted or decided contract is never "no update"; paused still shows', async () => {
  const out = await withProgressFlags([card(A)], TUE, async () => [row(A, { lastActivityAt: '2026-11-02T20:00:00.000Z', failures: 3, working: false })]);
  expect(out[0].progress).toEqual({ noUpdateSince: null, updatesPaused: true });
});

it('failure: every card unchanged (no progress key) and ONE warn', async () => {
  const warn = jest.fn();
  const out = await withProgressFlags([card(A), card(B)], TUE, async () => { throw new Error('db down'); }, warn);
  expect(out).toEqual([card(A), card(B)]);
  expect(out.some((c) => 'progress' in c)).toBe(false);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0][0]).toBe('gov_progress_flags_failed');
});

it('none: no cards → no read; a card the read does not return → no progress key (unknown)', async () => {
  const read = jest.fn(async () => [row(A)]);
  expect(await withProgressFlags([], TUE, read)).toEqual([]);
  expect(read).not.toHaveBeenCalled();
  const out = await withProgressFlags([card(A), card(C)], TUE, read);
  expect(out[0].progress).toEqual({ noUpdateSince: null, updatesPaused: false });
  expect('progress' in out[1]).toBe(false);
});

it('idempotent: the same cards and rows give the same answer twice, and the input cards are not changed', async () => {
  const cards = [card(A), card(B)];
  const read = async () => [row(A, { failures: 5 }), row(B, { lastActivityAt: '2026-12-01T20:00:00.000Z' })];
  const one = await withProgressFlags(cards, TUE, read), two = await withProgressFlags(cards, TUE, read);
  expect(two).toEqual(one);
  expect(cards).toEqual([card(A), card(B)]);
});

// CC-20261211-7558: the card's "No update" also sees Basecamp (the feed's cached copy, never a Basecamp call on the poll).
it('a contract with a Basecamp comment since the platform went quiet is not flagged; others still are', async () => {
  const read = async () => [row(A, { lastActivityAt: '2026-12-04T20:00:00.000Z' }), row(B, { lastActivityAt: '2026-12-04T20:00:00.000Z' })];
  const bcAt = jest.fn((id: string) => (id === A ? '2026-12-08T15:00:00.000Z' : null));
  const out = await withProgressFlags([card(A), card(B)], TUE, read, () => undefined, bcAt);
  expect(out.map((c) => c.progress?.noUpdateSince)).toEqual([null, '2026-12-04T20:00:00.000Z']);
});

it('a Basecamp peek that throws is ignored and warned once per card; the platform flags stand', async () => {
  const warn = jest.fn();
  const out = await withProgressFlags([card(A)], TUE, async () => [row(A, { lastActivityAt: '2026-12-04T20:00:00.000Z' })], warn, () => { throw new Error('cache'); });
  expect(out[0].progress?.noUpdateSince).toBe('2026-12-04T20:00:00.000Z');
  expect(warn).toHaveBeenCalledWith('gov_bc_activity_peek_failed', expect.any(Error));
});
