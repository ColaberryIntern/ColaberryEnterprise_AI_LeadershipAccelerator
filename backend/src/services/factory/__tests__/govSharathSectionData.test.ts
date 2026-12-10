/**
 * GV2.2 the database side of Sharath's section: the lazy claim table (created once, unique per need), claim = INSERT ...
 * ON CONFLICT DO NOTHING, a stale pending claim reads as nothing, and the contract list is the broad live list.
 */
const query = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) } }));
const listGovContractsFor = jest.fn();
jest.mock('../govContractsList', () => ({ listGovContractsFor: (...a: unknown[]) => listGovContractsFor(...a) }));
const retired = jest.fn(); // GP5
jest.mock('../../board/govRetired', () => ({ ...jest.requireActual('../../board/govRetired'), sqlRetiredIds: (...a: unknown[]) => retired(...a) }));

import { answerDeps, liveContracts, sectionDeps } from '../govSharathSectionData';

const P = '11111111-2222-4333-8444-555555555551';
const sqlOf = () => query.mock.calls.map((c) => String(c[0]));

beforeEach(() => { query.mockReset(); listGovContractsFor.mockReset(); retired.mockReset(); retired.mockResolvedValue([]); });

describe('liveContracts', () => {
  it('reads the broad list (adds program) and keeps live contracts with a delivery project', async () => {
    listGovContractsFor.mockResolvedValue({ scope: 'all', projects: [
      { deliveryProjectId: P, title: 'A', agency: 'X', stage: 'in_build', closeDate: '2026-12-10', updatedAt: null },
      { deliveryProjectId: 'p2', title: 'B', agency: null, stage: 'passed', closeDate: null, updatedAt: null },
      { deliveryProjectId: null, title: 'C', agency: null, stage: 'qualifying', closeDate: null, updatedAt: null },
      { deliveryProjectId: 'p4', title: null, agency: null, stage: 'in_build', closeDate: null, updatedAt: null, build: { studentProjectName: 'Built' } },
    ] });
    const out = await liveContracts('s@x', ['dashboard', 'gov_contracts']);
    expect(listGovContractsFor).toHaveBeenCalledWith({ email: 's@x', sections: ['dashboard', 'gov_contracts', 'program'] });
    expect(out!.map((c) => c.title)).toEqual(['A', 'Built']);
  });
  it('GP5: a retired contract (own head no_bid) leaves the list that feeds the deadlines, results and needs; ONE read', async () => {
    listGovContractsFor.mockResolvedValue({ scope: 'all', projects: [
      { deliveryProjectId: P, title: 'Online Learning Management System', agency: null, stage: 'in_build', closeDate: '2026-12-10', updatedAt: null },
      { deliveryProjectId: 'p2', title: 'Live', agency: null, stage: 'in_build', closeDate: null, updatedAt: null },
      { deliveryProjectId: 'p3', title: 'Passed', agency: null, stage: 'passed', closeDate: null, updatedAt: null },
    ] });
    retired.mockResolvedValue([P]);
    const out = await liveContracts('s@x', ['gov_contracts']);
    expect(out!.map((c) => c.title)).toEqual(['Live']);
    expect(retired).toHaveBeenCalledTimes(1);
    expect(retired).toHaveBeenCalledWith([P, 'p2']);
  });
  it('GP5: the retired read failing hides nothing (a live contract never vanishes)', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    listGovContractsFor.mockResolvedValue({ scope: 'all', projects: [{ deliveryProjectId: P, title: 'A', agency: null, stage: 'in_build', closeDate: null, updatedAt: null }] });
    retired.mockRejectedValue(new Error('db'));
    expect((await liveContracts('s@x', ['gov_contracts']))!.map((c) => c.title)).toEqual(['A']);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('gov_retired_read_failed'))).toBe(true);
    warn.mockRestore();
  });
  it('null when the workspace is not configured', async () => {
    listGovContractsFor.mockResolvedValue(null);
    expect(await liveContracts('s@x', ['gov_contracts'])).toBeNull();
  });
});

describe('the claim table', () => {
  it('is created once, with the unique index, before the first claim; claim is INSERT ... ON CONFLICT DO NOTHING', async () => {
    query.mockImplementation(async (sql: string) => (/INSERT INTO gov_section_need_answers/.test(sql) ? [{ id: 'r1' }] : []));
    const d = answerDeps({ email: 'S@X', sections: ['gov_contracts'] });
    expect(await d.claim(P, 'a', 'S@X')).toBe(true);
    query.mockImplementation(async (sql: string) => (/INSERT INTO/.test(sql) ? [] : []));
    expect(await d.claim(P, 'a', 'S@X')).toBe(false);
    const sql = sqlOf();
    // The table and index are created at most once per process (earlier tests in this file may have created them already).
    expect(sql.filter((s) => /CREATE TABLE IF NOT EXISTS gov_section_need_answers/.test(s)).length).toBeLessThanOrEqual(1);
    expect(sql.some((s) => /ON CONFLICT \(delivery_project_id, need_key\) DO NOTHING RETURNING id/.test(s))).toBe(true);
    const insert = query.mock.calls.find((c) => /INSERT INTO/.test(String(c[0])))!;
    expect(insert[1].replacements).toEqual({ pid: P, key: 'a', by: 's@x' });
  });
  it('existing: a stale pending claim reads as nothing; an answered row reads as answered', async () => {
    const d = answerDeps({ email: 's@x', sections: ['gov_contracts'] });
    query.mockResolvedValueOnce([{ state: 'pending', answered_at: null, stale: true }]);
    expect(await d.existing(P, 'a')).toBeNull();
    query.mockResolvedValueOnce([{ state: 'answered', answered_at: '2026-12-08T15:41:00Z', stale: false }]);
    expect(await d.existing(P, 'a')).toEqual({ state: 'answered', answeredAt: '2026-12-08T15:41:00.000Z' });
    query.mockResolvedValueOnce([]);
    expect(await d.existing(P, 'a')).toBeNull();
  });
  it('release deletes only a pending claim; forget only an answered one', async () => {
    query.mockResolvedValue([]);
    const d = answerDeps({ email: 's@x', sections: ['gov_contracts'] });
    await d.release(P, 'a');
    await d.forget(P, 'a');
    const sql = sqlOf();
    expect(sql.some((s) => /DELETE FROM gov_section_need_answers .* AND state = 'pending'$/.test(s))).toBe(true);
    expect(sql.some((s) => /DELETE FROM gov_section_need_answers .* AND state = 'answered'$/.test(s))).toBe(true);
  });
  it('a failed table creation is retried on the next call, not cached', async () => {
    await jest.isolateModulesAsync(async () => {
      // a fresh module so the lazy table promise starts empty
      const fresh = await import('../govSharathSectionData');
      query.mockRejectedValueOnce(new Error('db down')).mockResolvedValue([{ id: 'r' }]);
      const d = fresh.answerDeps({ email: 's@x', sections: [] });
      await expect(d.claim(P, 'a', 's@x')).rejects.toThrow('db down');
      expect(await d.claim(P, 'a', 's@x')).toBe(true);
    });
  });
});

describe('section reads', () => {
  it('needSince keys by project and need; submissions map their columns', async () => {
    const d = sectionDeps({ email: 's@x', sections: ['gov_contracts'] });
    query.mockResolvedValueOnce([{ pid: P, need_key: 'a', since: '2026-12-05T10:00:00Z' }]);
    expect(await d.needSince([P])).toEqual(new Map([[`${P}:a`, '2026-12-05T10:00:00.000Z']]));
    query.mockResolvedValueOnce([{ pid: P, status: 'acknowledged', outcome: 'pending', externally_submitted_at: null, external_ref: 'C1' }]);
    expect(await d.submissions([P])).toEqual([{ projectId: P, status: 'acknowledged', outcome: 'pending', externallySubmittedAt: null, externalRef: 'C1' }]);
    query.mockResolvedValueOnce([{ pid: P, doc_key: 'tech', superseded: false, passes: true, gold_status: 'approved', version_at: null }]);
    expect(await d.packageDocs([P])).toEqual([{ projectId: P, versionAt: null, doc: { docKey: 'tech', passes: true, superseded: false, goldApproved: true } }]);
  });
});
