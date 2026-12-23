/**
 * 2026-12-22 hardening: a dossier the first research run could not get is tried again by the sweep, without
 * touching the options or anything already sent, and without paying for a run the daily cap would refuse.
 */
const mockFindByPk = jest.fn();
const mockFindAll = jest.fn();
const mockStaticUpdate = jest.fn();
const mockRecordFind = jest.fn();
const mockBuild = jest.fn();
jest.mock('../../../models/EnterpriseIntake', () => ({ __esModule: true, default: {
  findByPk: (...a: unknown[]) => mockFindByPk(...a), findAll: (...a: unknown[]) => mockFindAll(...a), update: (...a: unknown[]) => mockStaticUpdate(...a) } }));
jest.mock('../../../models/ProjectUnderstandingRecord', () => ({ __esModule: true, default: { findByPk: (...a: unknown[]) => mockRecordFind(...a) } }));
jest.mock('../companyDossier', () => ({ buildDossier: (...a: unknown[]) => mockBuild(...a), factCount: () => 4 }));
jest.mock('../enterpriseIntakeResearch', () => ({ siteFor: () => 'kahn.test' }));

/* eslint-disable import/first */
import { Op } from 'sequelize';
import { MAX_DOSSIER_ATTEMPTS, backfillDossier, dossierStatusOf, needsBackfill, syncDossierBackfill } from '../dossierBackfill';
/* eslint-enable import/first */

const DOSSIER = { industry: 'HVAC', location: 'Dallas', sources: ['https://kahn.test/'], sections: {}, dropped: 0, cost_usd: 0.28, generated_at: 'x' };
const status = (reason: string, attempts: number) => ({ reason, message: 'm', attempts, at: 'x' });
interface Row {
  id: string; company: string; department: string; process: string; understanding_id: string;
  research: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- test reads nested dossier fields
  update: jest.Mock;
}
const row = (research: Record<string, unknown>): Row => {
  const r = { id: 'i-1', company: 'Kahn', department: 'Service', process: 'p', understanding_id: 'u-1', research } as Row;
  r.update = jest.fn(async (v: Record<string, unknown>): Promise<Row> => Object.assign(r, v));
  return r;
};
const deps = () => ({ usedToday: jest.fn(async () => 0), post: jest.fn(async () => undefined) });

beforeEach(() => {
  jest.clearAllMocks();
  mockStaticUpdate.mockResolvedValue([1]);
  mockRecordFind.mockResolvedValue({ items: [{ dimension: 'pain_points', value: 'missed windows' }] });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('which intakes need a dossier', () => {
  it('retries a timeout, unreadable JSON or the daily cap; never the kill switch or a filled one', () => {
    expect(needsBackfill({ dossier: null, dossier_status: status('failed', 1) })).toBe(true);
    expect(needsBackfill({ dossier: null, dossier_status: status('unreadable', 2) })).toBe(true);
    expect(needsBackfill({ dossier: null, dossier_status: status('daily_cap', 0) })).toBe(true);
    expect(needsBackfill({ dossier: null, dossier_status: status('off', 1) })).toBe(false);
    expect(needsBackfill({ dossier: DOSSIER, dossier_status: status('failed', 1) })).toBe(false);
    expect(needsBackfill({ dossier: null, dossier_status: status('failed', MAX_DOSSIER_ATTEMPTS) })).toBe(false);
    expect(needsBackfill({ summary: 'older research, no status' })).toBe(false);
    expect(needsBackfill(null)).toBe(false);
  });

  it('the daily cap never uses up a try; other failures do', () => {
    expect(dossierStatusOf('daily_cap', 'cap', 0).attempts).toBe(0);
    expect(dossierStatusOf('failed', 'timeout', 1).attempts).toBe(2);
    expect(dossierStatusOf('failed', 'x'.repeat(500), 0).message).toHaveLength(200);
  });
});

describe('backfillDossier', () => {
  it('fills the dossier, clears the status, posts it once, and leaves the options alone', async () => {
    const r = row({ summary: 'S', dossier: null, dossier_status: status('failed', 1), keep: 'me' });
    mockFindByPk.mockResolvedValue(r);
    mockBuild.mockResolvedValue({ ok: true, dossier: DOSSIER });
    const d = deps();
    expect(await backfillDossier('i-1', d)).toBe('filled');
    expect(r.update).toHaveBeenCalledTimes(1);
    expect(r.update.mock.calls[0][0]).toEqual({ research: { summary: 'S', keep: 'me', dossier: DOSSIER, dossier_status: null } });
    expect(d.post).toHaveBeenCalledWith(r, DOSSIER);
    expect(mockStaticUpdate).toHaveBeenLastCalledWith({ research_claimed_at: null }, { where: { id: 'i-1' } }); // claim released
  });

  it('a second run finds nothing to do (idempotent), and never calls the search', async () => {
    mockFindByPk.mockResolvedValue(row({ dossier: DOSSIER, dossier_status: null }));
    expect(await backfillDossier('i-1', deps())).toBe('not_needed');
    expect(mockBuild).not.toHaveBeenCalled();
    expect(mockStaticUpdate).not.toHaveBeenCalled();
  });

  it('another process holding the intake means busy, with no search (concurrency)', async () => {
    mockFindByPk.mockResolvedValue(row({ dossier: null, dossier_status: status('failed', 1) }));
    mockStaticUpdate.mockResolvedValueOnce([0]);
    expect(await backfillDossier('i-1', deps())).toBe('busy');
    expect(mockBuild).not.toHaveBeenCalled();
  });

  it('a failed search uses a try; the daily cap does not', async () => {
    const r = row({ dossier: null, dossier_status: status('failed', 1) });
    mockFindByPk.mockResolvedValue(r);
    mockBuild.mockResolvedValue({ ok: false, reason: 'failed', message: 'timeout' });
    expect(await backfillDossier('i-1', deps())).toBe('failed');
    expect((r.research.dossier_status as { attempts: number }).attempts).toBe(2);
    mockBuild.mockResolvedValue({ ok: false, reason: 'daily_cap', message: 'cap' });
    await backfillDossier('i-1', deps());
    expect((r.research.dossier_status as { attempts: number }).attempts).toBe(2);
  });

  it('a Basecamp failure after filling is logged, and the dossier stays filled', async () => {
    const r = row({ dossier: null, dossier_status: status('unreadable', 1) });
    mockFindByPk.mockResolvedValue(r);
    mockBuild.mockResolvedValue({ ok: true, dossier: DOSSIER });
    const d = deps();
    d.post.mockRejectedValue(new Error('Basecamp 503'));
    expect(await backfillDossier('i-1', d)).toBe('filled');
    expect(r.research.dossier).toBe(DOSSIER);
    expect(String((console.error as jest.Mock).mock.calls[0][0])).toContain('enterprise_intake_dossier_backfill_post_failed');
  });

  it('never throws: a database error is logged and reported as failed, and the claim is released', async () => {
    const r = row({ dossier: null, dossier_status: status('failed', 1) });
    r.update.mockRejectedValue(new Error('db down'));
    mockFindByPk.mockResolvedValue(r);
    mockBuild.mockResolvedValue({ ok: true, dossier: DOSSIER });
    expect(await backfillDossier('i-1', deps())).toBe('failed');
    expect(mockStaticUpdate).toHaveBeenLastCalledWith({ research_claimed_at: null }, { where: { id: 'i-1' } });
  });

  it('a missing intake is reported, not thrown', async () => {
    mockFindByPk.mockResolvedValue(null);
    expect(await backfillDossier('nope', deps())).toBe('missing');
  });
});

describe('syncDossierBackfill', () => {
  it('asks only for researched intakes with a retryable status under the cap, oldest first, a few per run', async () => {
    mockFindAll.mockResolvedValue([]);
    expect(await syncDossierBackfill(2)).toEqual({ filled: 0, failed: 0 });
    const q = mockFindAll.mock.calls[0][0];
    expect(q.limit).toBe(2);
    expect(q.order).toEqual([['researched_at', 'ASC']]);
    const sql = (q.where[Op.and] as Array<{ val: string }>).map((x) => x.val).join(' ');
    expect(q.where.researched_at).toEqual({ [Op.ne]: null });
    expect(sql).toContain("IN ('failed','unreadable','daily_cap')");
    expect(sql).toContain(`< ${MAX_DOSSIER_ATTEMPTS}`);
  });
});
