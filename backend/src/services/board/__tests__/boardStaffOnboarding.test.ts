/** SYNAPSE staff onboarding (2026-12-03): who is on the roster, each person's stage, and the order the card shows them in. */
import { LIVE_WEEK_MS, compareVersions, isCompanyEmail, loadStaffOnboarding, stageOf } from '../boardStaffOnboarding';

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
    expect(await loadStaffOnboarding('ali@colaberry.com', (async () => []) as any, NOW)).toEqual({ people: [], counts: { not_signed_in: 0, signed_in: 0, live_this_week: 0 }, latest: null });
    await expect(loadStaffOnboarding('ali@colaberry.com', (async () => { throw new Error('down'); }) as any, NOW)).rejects.toThrow('down');
  });
});

describe('1.73.2: each person\'s SYNAPSE version and edition against the published one', () => {
  const vrows = (async () => [
    { email: 'kes@colaberry.com', name: 'Kes', role: 'admin', signed_in_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-03T17:00:00Z', board_version: '1.73.2', board_edition: 'staff' },
    { email: 'sohail@colaberry.com', name: 'Sohail', role: 'marketing', signed_in_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-03T17:00:00Z', board_version: '1.73.10', board_edition: 'staff' },
    { email: 'jackie@colaberry.com', name: 'Jackie', role: 'ops', signed_in_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-03T17:00:00Z', board_version: '1.70.4', board_edition: 'staff' },
    { email: 'swati@colaberry.com', name: 'Swati', role: 'curriculum', signed_in_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-03T17:00:00Z', board_version: null, board_edition: null },
    { email: 'aleem@colaberry.com', name: 'Aleem', role: 'px', signed_in_at: null, last_seen_at: null },
  ]) as any;
  const by = (o: { people: Array<{ name: string }> }, n: string) => o.people.find((p) => p.name === n)!;

  it('current, ahead and behind compare as numbers (1.73.10 is newer than 1.73.2); unknown is null, never a guess', async () => {
    const out = await loadStaffOnboarding('ali@colaberry.com', vrows, NOW, '1.73.2');
    expect(out.latest).toBe('1.73.2');
    expect(by(out, 'Kes')).toMatchObject({ version: '1.73.2', edition: 'staff', upToDate: true });
    expect(by(out, 'Sohail')).toMatchObject({ version: '1.73.10', upToDate: true });
    expect(by(out, 'Jackie')).toMatchObject({ version: '1.70.4', upToDate: false });
    expect(by(out, 'Swati')).toMatchObject({ version: null, edition: null, upToDate: null });
    expect(by(out, 'Aleem')).toMatchObject({ version: null, edition: null, upToDate: null });
  });

  it('no published version (manifest unreadable) or a malformed one: nobody is called current or behind', async () => {
    for (const latest of [null, 'garbage', '1.73']) {
      const out = await loadStaffOnboarding('ali@colaberry.com', vrows, NOW, latest);
      expect(out.latest).toBeNull();
      expect(out.people.every((p) => p.upToDate === null)).toBe(true);
    }
  });

  it('the query takes the newest board\'s version per person, ignoring check-ins that did not say', async () => {
    let sql = '';
    await loadStaffOnboarding('ali@colaberry.com', (async (q: string) => { sql = q; return []; }) as any, NOW, '1.73.2');
    expect(sql).toMatch(/array_agg\(b\.board_version ORDER BY b\.last_seen_at DESC NULLS LAST\) FILTER \(WHERE b\.board_version IS NOT NULL\)\)\[1\]/);
  });

  it('compareVersions: numeric per part, null for anything that is not x.y.z', () => {
    expect(compareVersions('1.73.2', '1.73.2')).toBe(0);
    expect(compareVersions('1.73.10', '1.73.9')).toBe(1);
    expect(compareVersions('1.9.0', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1);
    expect(compareVersions(null, '1.0.0')).toBeNull();
    expect(compareVersions('1.0', '1.0.0')).toBeNull();
    expect(compareVersions('1.0.0-beta', '1.0.0')).toBeNull();
  });
});
