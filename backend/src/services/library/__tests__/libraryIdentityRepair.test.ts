/**
 * Unit tests for the missing-lead repair's command line (LB4.5, CC-20261201-hn2n; C15, D1). The repair itself runs on real
 * Postgres in libraryDecide.integration.test.ts ("D1: a lead deleted after a clear result ...").
 */
import { LEAD_REFERENCES, parseRepairArgs } from '../../../scripts/libraryIdentityRepair';

describe('libraryIdentityRepair: command line', () => {
  it('a lead id alone is a dry run', () => {
    expect(parseRepairArgs(['--lead', '42'])).toEqual({ leadId: 42, apply: false });
  });
  it('--apply makes it the repair', () => {
    expect(parseRepairArgs(['--lead', '42', '--apply'])).toEqual({ leadId: 42, apply: true });
    expect(parseRepairArgs(['--apply', '--lead', '7'])).toEqual({ leadId: 7, apply: true });
  });
  it.each([[[]], [['--lead']], [['--lead', '0']], [['--lead', '-3']], [['--lead', 'abc']], [['--lead', '1.5']], [['--lead', '12345678901']],
    [['--lead', '4', '--force']], [['--lead', 'a@b.test']]])('refuses %j without echoing the value', (argv) => {
    let message = '';
    try { parseRepairArgs(argv as string[]); } catch (e) { message = (e as Error).message; }
    expect(message).toMatch(/^usage: --lead/);
    expect(message).not.toMatch(/@|abc|force/);
  });
  it('covers every lead column without a foreign key, and only those (explorer_journey_profiles has one)', () => {
    expect(LEAD_REFERENCES.map((r) => r.table)).toEqual(['enrollments', 'growth_journey_profiles', 'growth_journey_enrollments', 'platform_identity_links']);
    for (const r of LEAD_REFERENCES) {
      expect(r.count).toMatch(/^SELECT count\(\*\)::int AS n FROM /);
      expect(r.fix).not.toMatch(/explorer_journey_profiles|FROM leads|UPDATE leads/);
    }
  });
});
