const queryMock = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => queryMock(...a) } }));
jest.mock('../../explorerCampusService', () => ({ getOutreach: jest.fn() }));
/**
 * Mocked to cut the model chain, not for convenience. `explorerContactabilityService` pulls in
 * `models/index`, whose `Model.init` calls need a real Sequelize instance, which the mocked
 * database module above deliberately is not. The only thing this module contributes here is
 * the suppressed-status list, so it is supplied directly.
 */
jest.mock('../../explorerContactabilityService', () => ({
  SUPPRESSED_LEAD_STATUSES: ['unsubscribed', 'bounced'],
}));

import { actionLabel, loadJourneyTargets } from '../journeySummaryData';
import { getOutreach } from '../../explorerCampusService';
import type { ExplorerActionType } from '../../../../types/explorerGrowth';

/** Every action the Governor can choose. Kept here so the test fails if the union grows. */
const ALL_ACTIONS: ExplorerActionType[] = [
  'SEND_EMAIL', 'SEND_SMS', 'SCHEDULE_VOICE', 'SHOW_IN_APP_NUDGE', 'RECOMMEND_LESSON',
  'INVITE_TO_EVENT', 'SEND_ALI_OUTREACH', 'ENTER_SUBCAMPAIGN', 'EXIT_SUBCAMPAIGN',
  'CREATE_HUMAN_TASK', 'RECOVER_FRICTION', 'WAIT', 'SUPPRESS_CONTACT',
];

/** The decisions that mean "do not act", which must never become a next step. */
const NON_ACTIONS: ExplorerActionType[] = ['WAIT', 'SUPPRESS_CONTACT'];

const baseRow = (over: Record<string, unknown> = {}) => ({
  lead_id: 7,
  enrollment_id: 'enr-7',
  email_normalized: 'x@example.test',
  ghl_contact_id: 'ghl-7',
  lead_source: 'free_signup',
  lead_status: 'active',
  interest_area: null,
  ...over,
});

/** base, then events, then decisions, in the order `loadJourneyTargets` asks. */
function withPool(decisions: Record<string, unknown>[], events: Record<string, unknown>[] = []) {
  queryMock.mockReset();
  queryMock
    .mockResolvedValueOnce([baseRow()])
    .mockResolvedValueOnce(events)
    .mockResolvedValueOnce(decisions);
  (getOutreach as jest.Mock).mockResolvedValue({ rows: [] });
}

/**
 * The target pool's ORDERING, which is a safety property rather than presentation.
 *
 * The run verifies the FIRST contact it writes and aborts the whole pass if the value did not
 * persist, so the order of this query decides whether a misconfigured sub-account aborts the
 * run or goes unnoticed. With no `ORDER BY`, Postgres was free to return the rows in any
 * order, and on 2026-11-29 the pool held 73 leads routed to a sub-account with no journey
 * field: the run would have written about 905 cards or zero depending on which lead came out
 * first.
 *
 * The suite reads the first statement only, which is why the mock can return an empty pool:
 * `loadJourneyTargets` short-circuits on an empty base result, so no other query or service
 * needs standing up to assert the thing under test.
 */
const sqlOf = (call: number): string => String(queryMock.mock.calls[call][0]);

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue([]);
});

describe('the journey target pool is ordered', () => {
  it('asks the database for the pool in a defined order', async () => {
    await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    expect(queryMock).toHaveBeenCalled();
    expect(sqlOf(0)).toMatch(/ORDER BY/i);
  });

  it('CONTROL: it really is the pool query being read, not another statement', async () => {
    // Without this, the assertion above would also pass against any query that happened to
    // carry an ORDER BY, and the test would be checking nothing in particular.
    await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    const sql = sqlOf(0);
    expect(sql).toMatch(/FROM explorer_journey_profiles p/);
    expect(sql).toMatch(/JOIN leads l ON l\.id = p\.lead_id/);
  });

  it('orders TOTALLY, so Postgres cannot break a tie differently between runs', async () => {
    // `p.lead_id` alone is not guaranteed unique: nothing in the schema forbids two profiles
    // pointing at one lead. A partial order would leave the tie to the planner and put the
    // non-determinism straight back.
    await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    const sql = sqlOf(0);
    const clause = sql.slice(sql.search(/ORDER BY/i));
    expect(clause).toMatch(/p\.lead_id/);
    expect(clause).toMatch(/p\.enrollment_id/);
    // The profile's own key must come after the lead id, as the tie-break rather than the
    // primary sort.
    expect(clause.indexOf('enrollment_id')).toBeGreaterThan(clause.indexOf('lead_id'));
  });

  it('short-circuits on an empty pool without asking anything else', async () => {
    // Pins the assumption the three tests above rely on.
    const out = await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    expect(out).toEqual([]);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });
});

/**
 * THE NEXT STEP IS READ BY SOMEBODY ON THE PHONE, so it gets the same treatment as every
 * other line on the card: plain words, or no line at all.
 *
 * Measured in production on 2026-11-30, which is what these tests pin:
 *   - 612 decisions exist across 153 enrollments, newest 2026-09-02, so none is inside the
 *     30 day window and no card carries a next step today. That is why these are unit tests
 *     against a mocked pool rather than an observation of live cards.
 *   - of the 153 NEWEST decisions, 130 are SEND_EMAIL, 12 RECOMMEND_LESSON and 11 WAIT.
 *     The 11 are leads the Governor decided to leave alone, reason "hard stop: converted".
 *   - every stored `reason` is an audit string of the form
 *     `state=ACTIVATING | never engaged | dormant (>14d) | campaign=... | consent: ...`.
 */
describe('actionLabel', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); });

  it('has an entry for every action in the union', () => {
    // Exhaustiveness is enforced by the compiler through Record<ExplorerActionType, ...>.
    // This asserts it again at runtime so a cast or an `any` cannot quietly defeat it.
    for (const a of ALL_ACTIONS) expect(actionLabel(a)).not.toBe(undefined);
  });

  it('never renders a raw action code to a caller', () => {
    // The bug this replaces: the old map covered 3 codes, one of which (HOLD) is not even in
    // the union, so 11 of the 13 real codes fell through to `?? action` and printed raw.
    for (const a of ALL_ACTIONS) {
      const label = actionLabel(a);
      if (label === null) continue;
      expect(label).not.toBe(a);
      expect(label).not.toMatch(/^[A-Z][A-Z_]+$/);
    }
  });

  it('gives no label to a decision that means do not act', () => {
    for (const a of NON_ACTIONS) expect(actionLabel(a)).toBeNull();
  });

  it('treats a null action as the WAIT the model says it is, not as "Follow up"', () => {
    // The model's own words: "Null means WAIT - still a recorded decision, not an absence of
    // one." The previous behaviour returned "Follow up" here, which told a caller to chase a
    // lead the system had decided to leave alone.
    expect(actionLabel(null)).toBeNull();
    expect(actionLabel('')).toBeNull();
    expect(actionLabel(null)).not.toBe('Follow up');
  });

  it('omits an unknown code and reports it as a contract violation', () => {
    expect(actionLabel('SOMETHING_NEW')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const line = JSON.parse(warn.mock.calls[0][0] as string);
    expect(line.event).toBe('unknown_action_code');
    expect(line.error_class).toBe('ContractViolation');
    expect(line.context.selected_action).toBe('SOMETHING_NEW');
  });

  it('CONTROL: a known code neither warns nor is dropped', () => {
    // Without this, the test above would also pass if everything warned and returned null.
    expect(actionLabel('SEND_EMAIL')).toBe('Send the next email');
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('the next step on the card', () => {
  const FRESH = { enrollment_id: 'enr-7', decision_date: new Date('2026-11-29T00:00:00Z') };

  it('carries the label and the date, and no reason field at all', async () => {
    withPool([{ ...FRESH, selected_action: 'SEND_EMAIL' }]);
    const [target] = await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    expect(target.input.nextStep).toEqual({
      action: 'Send the next email',
      decidedOn: new Date('2026-11-29T00:00:00Z'),
    });
    // Stated as an exact shape above, and again here, because the audit string leaking onto
    // the card is the defect this change exists to remove.
    expect(Object.keys(target.input.nextStep as object)).toEqual(['action', 'decidedOn']);
  });

  it('carries NO next step when the newest decision was to wait', async () => {
    // 11 of the 153 newest decisions in production are this case.
    withPool([{ ...FRESH, selected_action: 'WAIT' }]);
    const [target] = await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    expect(target.input.nextStep).toBeNull();
  });

  it('carries NO next step when the newest decision was to suppress contact', async () => {
    withPool([{ ...FRESH, selected_action: 'SUPPRESS_CONTACT' }]);
    const [target] = await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    expect(target.input.nextStep).toBeNull();
  });

  it('carries NO next step for a null action, rather than inventing a follow-up', async () => {
    withPool([{ ...FRESH, selected_action: null }]);
    const [target] = await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    expect(target.input.nextStep).toBeNull();
  });

  it('does not even ask the database for the audit reason', async () => {
    // Not reading it is a stronger guarantee than reading it and choosing not to print it.
    withPool([{ ...FRESH, selected_action: 'SEND_EMAIL' }]);
    await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    const decisionsSql = String(queryMock.mock.calls[2][0]);
    // CONTROL first: prove this is the decisions statement and not another one.
    expect(decisionsSql).toMatch(/FROM explorer_journey_decisions d/);
    expect(decisionsSql).toMatch(/d\.selected_action/);
    expect(decisionsSql).not.toMatch(/d\.reason/);
  });
});
