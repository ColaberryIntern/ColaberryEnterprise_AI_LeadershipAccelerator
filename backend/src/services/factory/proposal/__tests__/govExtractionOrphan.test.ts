/**
 * The orphan block, end to end - RND-26.
 *
 * `govExtractionReaper.test.ts` proves the UPDATE is correct. This proves the two things
 * the reap exists to unblock, at the two call sites a user actually reaches:
 *
 *   1. Re-uploading a ZIP whose job was orphaned starts a NEW job instead of handing back
 *      the dead one's id. Two ZIPs in production were in exactly that state.
 *   2. Polling a job whose process died answers `failed`, not `running`. One row read as
 *      "analyzing" on the board for 874 hours.
 */
const FLAGS = { govAiVetting: false };
jest.mock('../../../../config/featureFlags', () => ({ FLAGS }));

const jobFindOne = jest.fn();
const jobCreate = jest.fn();
const jobFindByPk = jest.fn();
const jobUpdate = jest.fn();
jest.mock('../../../../models/GovExtractionJob', () => ({
  __esModule: true,
  default: {
    findOne: (...a: any[]) => jobFindOne(...a),
    create: (...a: any[]) => jobCreate(...a),
    findByPk: (...a: any[]) => jobFindByPk(...a),
    update: (...a: any[]) => jobUpdate(...a),
  },
}));
jest.mock('../govSourceBundleStore', () => ({ loadGovSourceBundleScoped: async () => null }));
jest.mock('fs/promises', () => ({ __esModule: true, default: { readFile: async () => Buffer.from('zip') } }));

import { Op } from 'sequelize';
import { startGovExtraction, getGovExtractionStatus } from '../govExtractionJobService';
import { GOV_EXTRACTION_STALE_AFTER_MS, GOV_EXTRACTION_REAPED_MESSAGE } from '../govExtractionReaper';

const INPUT = { tenantId: 't1', qualificationKey: 'gws:abc', sourceBundleId: 'b1', sha256: 'sha-1' };
const minutesAgo = (m: number) => new Date(Date.now() - m * 60 * 1000);

/** A stored row as the model hands it back. */
const row = (over: Record<string, unknown> = {}) => ({
  id: 'job-dead', tenant_id: 't1', qualification_key: 'gws:abc', source_bundle_id: 'b1',
  sha256: 'sha-1', status: 'running', result_json: null, error_message: null,
  created_at: minutesAgo(60), completed_at: null, update: jest.fn(),
  ...over,
});

const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jobUpdate.mockResolvedValue([1]);
  jobFindOne.mockResolvedValue(null);
  jobCreate.mockResolvedValue({ id: 'job-new' });
  jobFindByPk.mockResolvedValue(null); // the fire-and-forget worker finds nothing and returns
});

afterEach(() => jest.restoreAllMocks());

describe('startGovExtraction: an orphan must not block the same bytes forever', () => {
  it('reaps this qualification BEFORE deciding whether a job is in flight', async () => {
    await startGovExtraction(INPUT);
    await settle();

    expect(jobUpdate).toHaveBeenCalledTimes(1);
    // Order is the whole point: the reuse check below trusts `running` to mean a process
    // is working, so the reap has to have happened first.
    expect(jobUpdate.mock.invocationCallOrder[0]).toBeLessThan(jobFindOne.mock.invocationCallOrder[0]);
  });

  it('reaps ONLY this tenant and qualification, never another upload\'s rows', async () => {
    await startGovExtraction(INPUT);
    await settle();

    const where = jobUpdate.mock.calls[0][1].where;
    expect(where.tenant_id).toBe('t1');
    expect(where.qualification_key).toBe('gws:abc');
  });

  it('THE FIX: the reuse query refuses a row older than the window', async () => {
    await startGovExtraction(INPUT);
    await settle();

    const where = jobFindOne.mock.calls[0][0].where;
    expect(where.created_at[Op.gte]).toBeInstanceOf(Date);
    const bound = (where.created_at[Op.gte] as Date).getTime();
    // Within a second of "now minus the window", allowing for clock drift across the call.
    expect(Math.abs(Date.now() - GOV_EXTRACTION_STALE_AFTER_MS - bound)).toBeLessThan(1000);
  });

  it('starts a FRESH job when the reap failed and a dead row is still there', async () => {
    // Belt and braces, and the case that matters: the reuse bound must be correct on its
    // own, because a reap can fail and a row can be orphaned in the seconds since.
    jobUpdate.mockRejectedValue(new Error('deadlock detected'));
    jobFindOne.mockResolvedValue(null); // the bound excluded the stale row

    const out = await startGovExtraction(INPUT);
    await settle();

    expect(out.jobId).toBe('job-new');
    expect(jobCreate).toHaveBeenCalledTimes(1);
  });

  it('still reuses a job that is genuinely in flight, so one upload is not run twice', async () => {
    // The behaviour the fix must not break.
    jobFindOne.mockResolvedValue(row({ id: 'job-live', created_at: minutesAgo(1) }));

    const out = await startGovExtraction(INPUT);
    await settle();

    expect(out.jobId).toBe('job-live');
    expect(jobCreate).not.toHaveBeenCalled();
  });
});

describe('getGovExtractionStatus: a dead job reads as failed, not analyzing', () => {
  it('THE 874-HOUR BUG: a stale running row answers failed with the retry instruction', async () => {
    jobFindOne.mockResolvedValue(row({ created_at: minutesAgo(60 * 24 * 36) }));

    const out = await getGovExtractionStatus('job-dead', 't1', 'gws:abc');

    expect(out).toEqual({ status: 'failed', error: GOV_EXTRACTION_REAPED_MESSAGE });
  });

  it('a job still inside the window reads as running, so polling keeps working', async () => {
    jobFindOne.mockResolvedValue(row({ created_at: minutesAgo(2) }));

    expect(await getGovExtractionStatus('job-1', 't1', 'gws:abc')).toEqual({ status: 'running' });
  });

  it('a queued job inside the window still reads as queued', async () => {
    jobFindOne.mockResolvedValue(row({ status: 'queued', created_at: minutesAgo(1) }));

    expect(await getGovExtractionStatus('job-1', 't1', 'gws:abc')).toEqual({ status: 'queued' });
  });

  it('a POLL DOES NOT WRITE - it is the hottest path in this service', async () => {
    jobFindOne.mockResolvedValue(row({ created_at: minutesAgo(60 * 24 * 36) }));

    await getGovExtractionStatus('job-dead', 't1', 'gws:abc');

    expect(jobUpdate).not.toHaveBeenCalled();
  });

  it('a completed job is still read from its stored result, however old', async () => {
    // The guard must key on status, not age. A finished extraction from last month is a
    // perfectly good answer.
    jobFindOne.mockResolvedValue(row({
      status: 'completed', created_at: minutesAgo(60 * 24 * 36),
      completed_at: minutesAgo(60 * 24 * 36), result_json: { requirements: [{ id: 'REQ-001' }] },
    }));

    const out = await getGovExtractionStatus('job-old', 't1', 'gws:abc');

    expect(out).toEqual({ status: 'completed', result: { requirements: [{ id: 'REQ-001' }] } });
  });

  it('a real failure keeps its OWN message rather than the reaper\'s', async () => {
    jobFindOne.mockResolvedValue(row({
      status: 'failed', created_at: minutesAgo(60 * 24 * 36), error_message: 'The ZIP is not a valid archive.',
    }));

    expect(await getGovExtractionStatus('job-f', 't1', 'gws:abc'))
      .toEqual({ status: 'failed', error: 'The ZIP is not a valid archive.' });
  });

  it('an unknown job is still null, so the route can answer 404', async () => {
    jobFindOne.mockResolvedValue(null);
    expect(await getGovExtractionStatus('nope', 't1', 'gws:abc')).toBeNull();
  });
});
