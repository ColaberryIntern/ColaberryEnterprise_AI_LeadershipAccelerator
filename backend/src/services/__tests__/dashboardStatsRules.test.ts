import * as fs from 'fs';
import * as path from 'path';
import { Op } from 'sequelize';
import {
  REVENUE_CREDIT_REASON,
  REVENUE_DEPOSIT_WHERE,
  PAYING_ENROLLMENT_WHERE,
  isSeatCountedCohort,
  sumSeatsRemaining,
  SeatCohort,
} from '../dashboardStatsRules';

/**
 * The Daily Admin Digest (2026-11-29) over-reported revenue and seats remaining.
 * Revenue included alumni DISCOUNT credits; seats included the
 * Explorer (100,000) and internship (9,999) containers. These tests pin both rules.
 */

const cohort = (o: Partial<SeatCohort>): SeatCohort => ({
  status: 'open', cohort_type: 'accelerator', max_seats: 20, seats_taken: 5, ...o,
});

describe('revenue credit scope', () => {
  it('counts only unspent Open House deposits as revenue', () => {
    expect(REVENUE_DEPOSIT_WHERE).toEqual({ status: 'available', reason: 'open_house_deposit' });
  });

  it.each(['alumni_annual_2026', 'open_house_scholarship_annual', 'open_house_flash_annual', 'cohort_postponement_credit'])(
    'never counts a %s discount credit',
    (reason) => {
      expect(REVENUE_DEPOSIT_WHERE.reason).not.toBe(reason);
    },
  );

  it('matches the reason openHouseCreditService actually writes (drift guard)', () => {
    // Read as text: importing the service pulls in subscriptionService's model graph.
    const src = fs.readFileSync(path.join(__dirname, '..', 'openHouseCreditService.ts'), 'utf8');
    expect(src).toContain(`OPEN_HOUSE_CREDIT_REASON = '${REVENUE_CREDIT_REASON}'`);
  });
});

describe('paying enrollments', () => {
  it('requires money, not just payment_status paid (comp grants are paid at $0)', () => {
    expect(PAYING_ENROLLMENT_WHERE.payment_status).toBe('paid');
    expect(PAYING_ENROLLMENT_WHERE.status).toBe('active');
    expect((PAYING_ENROLLMENT_WHERE.amount_paid as Record<symbol, number>)[Op.gt]).toBe(0);
  });
});

describe('seat counting', () => {
  it.each([
    ['accelerator', true], ['standard', true], [null, true], [undefined, true],
    ['explorer', false], ['ai_internship', false], ['business', false], ['sponsor', false],
  ])('cohort_type %s counted = %s', (type, expected) => {
    expect(isSeatCountedCohort(type as string | null | undefined)).toBe(expected);
  });

  it('reproduces the 2026-11-29 digest and drops the containers', () => {
    const cohorts = [
      cohort({ cohort_type: 'explorer', max_seats: 100000, seats_taken: 0 }),
      cohort({ cohort_type: 'ai_internship', max_seats: 9999, seats_taken: 0 }),
      cohort({ max_seats: 99, seats_taken: 4 }),
    ];
    expect(sumSeatsRemaining(cohorts)).toBe(95);
  });

  it('ignores closed classes', () => {
    expect(sumSeatsRemaining([cohort({ status: 'closed' }), cohort({})])).toBe(15);
  });

  it('an overbooked class adds 0 instead of hiding another class\'s seats', () => {
    expect(sumSeatsRemaining([cohort({ max_seats: 20, seats_taken: 30 }), cohort({})])).toBe(15);
  });

  it('is 0 for no cohorts and tolerates missing numbers', () => {
    expect(sumSeatsRemaining([])).toBe(0);
    expect(sumSeatsRemaining([cohort({ max_seats: undefined as unknown as number })])).toBe(0);
  });

  it('is deterministic: same input twice gives the same answer', () => {
    const input = [cohort({}), cohort({ cohort_type: 'explorer', max_seats: 100000 })];
    expect(sumSeatsRemaining(input)).toBe(sumSeatsRemaining(input));
  });
});
