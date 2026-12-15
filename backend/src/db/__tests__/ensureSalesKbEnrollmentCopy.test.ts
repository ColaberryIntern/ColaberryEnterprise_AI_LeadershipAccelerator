jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
// eslint-disable-next-line import/first
import { sequelize } from '../../config/database';
// eslint-disable-next-line import/first
import {
  NEW_ENROLLMENT_SENTENCE, OLD_ENROLLMENT_SENTENCE, UPDATE_SQL, ensureSalesKbEnrollmentCopy, fixEnrollmentCopy,
} from '../ensureSalesKbEnrollmentCopy';

const q = sequelize.query as unknown as jest.Mock;

/** The exact live answer read from /api/v1/knowledge/sales on 2026-12-13. */
const LIVE_ANSWER =
  'Go to enterprise.colaberry.ai, select your membership plan (Annual at $149/mo or Month-to-Month at $199/mo), and complete checkout. Enrollment for the current cohort is open now.';

describe('fixEnrollmentCopy', () => {
  it('replaces only the cohort sentence and keeps the rest of the answer', () => {
    const out = fixEnrollmentCopy(LIVE_ANSWER);
    expect(out).toContain('Go to enterprise.colaberry.ai, select your membership plan');
    expect(out).toContain(NEW_ENROLLMENT_SENTENCE);
    expect(out).not.toContain(OLD_ENROLLMENT_SENTENCE);
  });

  // idempotency: a second pass changes nothing
  it('is a no-op on already-fixed text', () => {
    const once = fixEnrollmentCopy(LIVE_ANSWER);
    expect(fixEnrollmentCopy(once)).toBe(once);
    expect(NEW_ENROLLMENT_SENTENCE).not.toContain(OLD_ENROLLMENT_SENTENCE);
  });

  it('matches the KB format entry (first Monday of the following month)', () => {
    expect(NEW_ENROLLMENT_SENTENCE).toContain('first Monday of the following month');
    expect(NEW_ENROLLMENT_SENTENCE).not.toMatch(/\bfree\b/i);
  });
});

describe('ensureSalesKbEnrollmentCopy', () => {
  beforeEach(() => {
    q.mockReset();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('updates matching rows with the old and new sentence as bound parameters', async () => {
    q.mockResolvedValueOnce([{ id: 'abc', answer_template: LIVE_ANSWER }]).mockResolvedValueOnce([[], { rowCount: 1 }]);
    const out = await ensureSalesKbEnrollmentCopy();
    expect(out).toEqual({ rows: 1, ids: ['abc'] });
    expect(q).toHaveBeenNthCalledWith(2, UPDATE_SQL, {
      replacements: { oldSentence: OLD_ENROLLMENT_SENTENCE, newSentence: NEW_ENROLLMENT_SENTENCE },
    });
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining(LIVE_ANSWER.slice(0, 40)));
  });

  // idempotency at the boot level: converged database, no write
  it('does not write when no row still has the old sentence', async () => {
    q.mockResolvedValueOnce([]);
    expect(await ensureSalesKbEnrollmentCopy()).toEqual({ rows: 0, ids: [] });
    expect(q).toHaveBeenCalledTimes(1);
  });

  // failure path: never throws into boot
  it('logs and returns an error instead of throwing when the query fails', async () => {
    q.mockRejectedValueOnce(new Error('relation "cora_kb_entries" does not exist'));
    const out = await ensureSalesKbEnrollmentCopy();
    expect(out.rows).toBe(0);
    expect(out.error).toContain('cora_kb_entries');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('sales_kb_enrollment_copy_failed'));
  });

  it('only ever touches answer_template on cora_kb_entries, matched on the exact sentence', () => {
    expect(UPDATE_SQL).toMatch(/UPDATE cora_kb_entries/);
    expect(UPDATE_SQL).toMatch(/POSITION\(:oldSentence IN answer_template\) > 0/);
    expect(UPDATE_SQL).not.toMatch(/question_pattern\s*=/);
  });
});
