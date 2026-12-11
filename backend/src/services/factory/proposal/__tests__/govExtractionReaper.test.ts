/**
 * govExtractionReaper - RND-26.
 *
 * Production had 8 extraction jobs stuck in `running`, aged 215 to 874 hours, because
 * `executeExtractionJob` is fire-and-forget and a dying process never writes
 * `completed_at`. Two of the eight had no completed run of their bytes, which means two
 * ZIPs could never be re-extracted: `startGovExtraction` handed back the dead job's id
 * every time.
 *
 * The reap is a bounded UPDATE, so most of what matters here is the WHERE clause. These
 * assert what it may touch and - more importantly - what it must not.
 */
const jobUpdate = jest.fn();
jest.mock('../../../../models/GovExtractionJob', () => ({
  __esModule: true,
  default: { update: (...a: any[]) => jobUpdate(...a) },
}));

import { Op } from 'sequelize';
import {
  reapStaleGovExtractions,
  staleBefore,
  GOV_EXTRACTION_STALE_AFTER_MS,
  GOV_EXTRACTION_REAPED_MESSAGE,
} from '../govExtractionReaper';

const NOW = new Date('2026-12-11T12:00:00Z');

/** The two halves of the UPDATE call: the values written, and the rows chosen. */
const written = () => jobUpdate.mock.calls[0][0] as Record<string, unknown>;
const chosen = () => jobUpdate.mock.calls[0][1].where as Record<string, any>;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jobUpdate.mockResolvedValue([0]);
});

afterEach(() => jest.restoreAllMocks());

describe('the staleness window', () => {
  it('is 15 minutes, which is ~16x the slowest healthy job ever observed', () => {
    // 93 completed jobs in production: max 54.5s, p99 51.8s, avg 10.4s. The window is
    // pinned to a number rather than left implicit so widening it is a deliberate act.
    expect(GOV_EXTRACTION_STALE_AFTER_MS).toBe(15 * 60 * 1000);
    expect(GOV_EXTRACTION_STALE_AFTER_MS).toBeGreaterThan(54.5 * 1000 * 10);
  });

  it('counts backwards from the given moment', () => {
    expect(staleBefore(NOW).toISOString()).toBe('2026-12-11T11:45:00.000Z');
  });
});

describe('reapStaleGovExtractions', () => {
  it('closes the row out, so it is neither reusable nor still "analyzing"', async () => {
    await reapStaleGovExtractions({ now: NOW });

    expect(jobUpdate).toHaveBeenCalledTimes(1);
    // `completed_at` is the field that does the work: `startGovExtraction` stops reusing
    // the row and the board stops reading it as in flight.
    expect(written().completed_at).toBe(NOW);
    expect(written().status).toBe('failed');
    expect(written().error_message).toBe(GOV_EXTRACTION_REAPED_MESSAGE);
  });

  it('tells the reader what to DO, not just that something broke', async () => {
    // The row is surfaced on the board, so the message is user-facing copy.
    expect(GOV_EXTRACTION_REAPED_MESSAGE).toContain('Upload the ZIP again');
  });

  it('only touches unfinished jobs, so a completed result is never overwritten', async () => {
    await reapStaleGovExtractions({ now: NOW });

    expect(chosen().status[Op.in]).toEqual(['queued', 'running']);
  });

  it('only touches jobs older than the window, so a live job is never killed', async () => {
    await reapStaleGovExtractions({ now: NOW });

    expect(chosen().created_at[Op.lt]).toEqual(staleBefore(NOW));
  });

  it('scopes to one tenant and qualification when asked', async () => {
    await reapStaleGovExtractions({ tenantId: 't1', qualificationKey: 'gws:abc', now: NOW });

    expect(chosen().tenant_id).toBe('t1');
    expect(chosen().qualification_key).toBe('gws:abc');
  });

  it('sweeps every tenant when unscoped, and says so by OMITTING the filter', async () => {
    // An unscoped sweep must not quietly become a scoped one; `undefined` in a Sequelize
    // where clause is not the same as absent.
    await reapStaleGovExtractions({ now: NOW });

    expect(chosen()).not.toHaveProperty('tenant_id');
    expect(chosen()).not.toHaveProperty('qualification_key');
  });

  it('reports how many it closed', async () => {
    jobUpdate.mockResolvedValue([3]);
    expect(await reapStaleGovExtractions({ now: NOW })).toBe(3);
  });

  it('IDEMPOTENT: a second reap finds nothing, because the first left no match', async () => {
    jobUpdate.mockResolvedValueOnce([3]).mockResolvedValueOnce([0]);

    expect(await reapStaleGovExtractions({ now: NOW })).toBe(3);
    expect(await reapStaleGovExtractions({ now: NOW })).toBe(0);
    // Same WHERE both times - the clause itself is what makes the repeat a no-op, not a
    // flag or a cursor the caller has to carry.
    expect(jobUpdate.mock.calls[1][1].where).toEqual(jobUpdate.mock.calls[0][1].where);
  });

  it('logs the reap so the count is visible without reading the table', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jobUpdate.mockResolvedValue([2]);

    await reapStaleGovExtractions({ tenantId: 't1', now: NOW });

    const line = JSON.parse(String(warn.mock.calls[0][0]));
    expect(line.event).toBe('gov_extraction_jobs_reaped');
    expect(line.context.reaped).toBe(2);
    expect(line.context.stale_after_ms).toBe(GOV_EXTRACTION_STALE_AFTER_MS);
  });

  it('stays quiet when there was nothing to reap', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await reapStaleGovExtractions({ now: NOW });
    expect(warn).not.toHaveBeenCalled();
  });

  it('NEVER THROWS: a failed reap returns 0 and lets the caller carry on', async () => {
    // The extraction this was clearing the way for matters more than the tidying.
    jobUpdate.mockRejectedValue(new Error('deadlock detected'));

    await expect(reapStaleGovExtractions({ now: NOW })).resolves.toBe(0);
  });

  it('a failed reap is LOUD, so the swallow cannot hide a broken reaper', async () => {
    // Without this, a reaper that never works would pass every test above by returning 0.
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jobUpdate.mockRejectedValue(new Error('deadlock detected'));

    await reapStaleGovExtractions({ now: NOW });

    const line = JSON.parse(String(error.mock.calls[0][0]));
    expect(line.event).toBe('gov_extraction_reap_failed');
    expect(line.outcome).toBe('failure');
    expect(line.error_class).toBe('Error');
  });
});
