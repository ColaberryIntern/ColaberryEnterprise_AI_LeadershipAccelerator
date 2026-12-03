/** SYNAPSE staff onboarding (2026-12-03): who is on the roster, each person's stage, and the order the card shows them in. */
import { LIVE_WEEK_MS, isCompanyEmail, loadStaffOnboarding, stageOf } from '../boardStaffOnboarding';

const NOW = Date.parse('2026-12-03T18:00:00Z');

describe('isCompanyEmail', () => {
  it('only @colaberry.com addresses (Ali: "Only @colaberry.com staff")', () => {
    expect(isCompanyEmail('sohail@colaberry.com')).toBe(true);
    expect(isCompanyEmail(' Sai@Colaberry.com ')).toBe(true);
    for (const e of ['ruth@gmail.com', 'x@colaberry.com.evil.io', 'x@notcolaberry.com', '', null, undefined, 'a b@colaberry.com']) expect(isCompanyEmail(e)).toBe(false);
  });
});

describe('stageOf', () => {
  it('never signed in; signed in but quiet for over a week; checked in within the week (the boundary counts as live)', () => {
    expect(stageOf(null, null, NOW)).toBe('not_signed_in');
    expect(stageOf('2026-11-01T00:00:00Z', null, NOW)).toBe('signed_in');
    expect(stageOf('2026-11-01T00:00:00Z', new Date(NOW - LIVE_WEEK_MS - 1), NOW)).toBe('signed_in');
    expect(stageOf('2026-11-01T00:00:00Z', new Date(NOW - LIVE_WEEK_MS), NOW)).toBe('live_this_week');
    expect(stageOf('2026-12-03T17:00:00Z', '2026-12-03T17:59:00Z', NOW)).toBe('live_this_week');
  });
});

describe('loadStaffOnboarding', () => {
  const rows = (async () => [
    { email: 'sohail@colaberry.com', name: 'Sohail Syed', role: 'marketing', signed_in_at: null, last_seen_at: null },
    { email: 'kes@colaberry.com', name: 'Kesetebirhan Delele', role: 'admin', signed_in_at: new Date('2026-12-01T00:00:00Z'), last_seen_at: new Date('2026-12-03T17:00:00Z') },
    { email: 'aleem@colaberry.com', name: 'Mohammed Abdul Aleem', role: 'product_experience', signed_in_at: null, last_seen_at: null },
    { email: 'swati@colaberry.com', name: null, role: 'curriculum', signed_in_at: '2026-11-02T00:00:00Z', last_seen_at: '2026-11-03T00:00:00Z' },
    { email: 'ali@colaberry.com', name: 'Ali Muwwakkil', role: 'owner', signed_in_at: new Date('2026-11-01T00:00:00Z'), last_seen_at: new Date('2026-12-03T17:59:00Z') },
    { email: 'ruth@gmail.com', name: 'Ruth', role: 'curriculum', signed_in_at: null, last_seen_at: null },
  ]) as any;

  it('company staff only, not the viewer; not-yet-onboarded first, then by name; counts per stage', async () => {
    const out = await loadStaffOnboarding('ALI@colaberry.com', rows, NOW);
    expect(out.people.map((p) => [p.name, p.stage])).toEqual([
      ['Mohammed Abdul Aleem', 'not_signed_in'], ['Sohail Syed', 'not_signed_in'], ['swati', 'signed_in'], ['Kesetebirhan Delele', 'live_this_week']]);
    expect(out.counts).toEqual({ not_signed_in: 2, signed_in: 1, live_this_week: 1 });
    expect(out.people[3]).toMatchObject({ email: 'kes@colaberry.com', role: 'admin', lastSeenAt: '2026-12-03T17:00:00.000Z' });
    expect(out.people[0].lastSeenAt).toBeNull();
  });

  it('the query reads only staff with a management role on @colaberry.com and the board sign-in table', async () => {
    let sql = '';
    await loadStaffOnboarding('ali@colaberry.com', (async (q: string) => { sql = q; return []; }) as any, NOW);
    expect(sql).toMatch(/cm\.role = 'staff' AND cm\.mgmt_role IS NOT NULL/);
    expect(sql).toMatch(/LIKE '%@colaberry\.com'/);
    expect(sql).toMatch(/LEFT JOIN board_sessions/);
  });

  it('empty roster: no people, zero counts; a database error propagates (the route answers 500)', async () => {
    expect(await loadStaffOnboarding('ali@colaberry.com', (async () => []) as any, NOW)).toEqual({ people: [], counts: { not_signed_in: 0, signed_in: 0, live_this_week: 0 } });
    await expect(loadStaffOnboarding('ali@colaberry.com', (async () => { throw new Error('down'); }) as any, NOW)).rejects.toThrow('down');
  });
});
