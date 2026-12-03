/** Ali's bid decision on a gov contract (2026-12-03): deciding until "We're bidding"; idempotent writes; a read that never throws. */
import { decidedSet, isDeciding, setGovDecision } from '../boardGovDecision';

describe('isDeciding', () => {
  it('a live contract is deciding until decided, whatever the platform stage; a passed one never is', () => {
    for (const stage of ['qualifying', 'in_build', 'submitted']) expect(isDeciding(stage, undefined)).toBe(true);
    expect(isDeciding('in_build', { by: 'ali@colaberry.com', at: 'x' })).toBe(false);
    expect(isDeciding('passed', undefined)).toBe(false);
  });
});

describe('setGovDecision', () => {
  it("'bid' inserts and keeps the first decider (ON CONFLICT DO NOTHING); 'deciding' deletes", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const rows = (async (sql: string, r: Record<string, unknown>) => { calls.push([sql, r]); return []; }) as any;
    await setGovDecision('p1', 'bid', 'ali@colaberry.com', rows);
    await setGovDecision('p1', 'bid', 'kes@colaberry.com', rows);
    await setGovDecision('p1', 'deciding', 'ali@colaberry.com', rows);
    expect(calls[0][0]).toMatch(/INSERT INTO board_gov_decisions .* ON CONFLICT \(project_id\) DO NOTHING/);
    expect(calls[1][1]).toEqual({ projectId: 'p1', by: 'kes@colaberry.com' });
    expect(calls[2][0]).toMatch(/^DELETE FROM board_gov_decisions WHERE project_id = :projectId/);
  });
  it('a write error propagates (the route answers 500)', async () => {
    await expect(setGovDecision('p1', 'bid', 'a', (async () => { throw new Error('down'); }) as any)).rejects.toThrow('down');
  });
});

describe('decidedSet', () => {
  it('maps decided contracts with who and when; no ids means no query', async () => {
    let queried = 0;
    const rows = (async () => { queried++; return [{ project_id: 'p1', decided_by: 'ali@colaberry.com', decided_at: new Date('2026-12-03T12:00:00Z') }]; }) as any;
    expect(await decidedSet([], rows)).toEqual(new Map()); expect(queried).toBe(0);
    const m = await decidedSet(['p1', 'p2'], rows);
    expect(m!.get('p1')).toEqual({ by: 'ali@colaberry.com', at: '2026-12-03T12:00:00.000Z' });
    expect(m!.has('p2')).toBe(false);
  });
  it('a read failure (e.g. the table is not there yet) gives null and is logged, never throws', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const err = Object.assign(new Error('relation "board_gov_decisions" does not exist'), { name: 'SequelizeDatabaseError' });
      expect(await decidedSet(['p1'], (async () => { throw err; }) as any)).toBeNull();
      expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({ event: 'board_gov_decision_read_failed', error_class: 'SequelizeDatabaseError' });
    } finally { warn.mockRestore(); }
  });
});
