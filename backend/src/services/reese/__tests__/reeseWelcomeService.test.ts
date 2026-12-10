/**
 * reeseWelcomeService — two intros, each exactly once, neither able to break a
 * login.
 *
 * The interesting cases are failure and concurrency, not the happy path: an
 * intro that arrives twice is worse than one that arrives late, and one that
 * breaks a login is worse than no intro at all.
 */
jest.mock('../../../models/ReeseWelcome', () => ({
  __esModule: true,
  default: { findOne: jest.fn(), create: jest.fn() },
}));
jest.mock('../../../models/Enrollment', () => ({
  __esModule: true,
  default: { findByPk: jest.fn() },
}));
jest.mock('../../../models/Cohort', () => ({
  __esModule: true,
  default: { findByPk: jest.fn() },
}));
jest.mock('../reeseIdentitySeed', () => ({
  getReeseEnrollmentId: jest.fn(), isReeseEnabled: jest.fn(), getReeseAdminUserId: jest.fn(),
}));
jest.mock('../reeseInitiateDmService', () => ({ initiateDm: jest.fn() }));
jest.mock('../reeseWorkLedgerEvents', () => ({ emitReeseLedgerEvent: jest.fn() }));
// Real-enforcement scoping, Phase 3 (R211) — the new gate on sendOnce()'s
// real send. Defaults to allow in every existing test below (regression:
// identical behavior to before this gate existed); denial gets its own
// dedicated describe block. Welcomes carry their own R2 tier (C126), so
// reeseAutonomousOutreachService.ts is no longer imported or mocked here.
jest.mock('../../workLedger/agentActionAuthorizationBridge', () => ({ authorizeTicketDispatch: jest.fn() }));
jest.mock('../reeseGovernedActionLog', () => ({ recordHeldAction: jest.fn(), recordSentAction: jest.fn() }));
// W47: whether this login belongs to an Enterprise Client's company. Default false: today's behaviour.
const mockIsClient = jest.fn();
jest.mock('../../enterpriseIntake/enterpriseClientMembership', () => ({ belongsToEnterpriseClient: (...a: unknown[]) => mockIsClient(...a) }));
jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());
import { stopDouble, CLEAR, ON, UNREADABLE } from '../../__tests__/helpers/automatedSendStopDouble';

import ReeseWelcome from '../../../models/ReeseWelcome';
import Enrollment from '../../../models/Enrollment';
import Cohort from '../../../models/Cohort';
import { getReeseEnrollmentId, isReeseEnabled, getReeseAdminUserId } from '../reeseIdentitySeed';
import { initiateDm } from '../reeseInitiateDmService';
import { emitReeseLedgerEvent } from '../reeseWorkLedgerEvents';
import { authorizeTicketDispatch } from '../../workLedger/agentActionAuthorizationBridge';
import { recordHeldAction, recordSentAction } from '../reeseGovernedActionLog';
import {
  maybeSendWelcomes,
  isGreetable,
  accountWelcomeMessage,
  studentWelcomeMessage,
  isRealClassCohort,
  firstNameOf,
} from '../reeseWelcomeService';

const mockFindOne = ReeseWelcome.findOne as unknown as jest.Mock;
const mockCreate = ReeseWelcome.create as unknown as jest.Mock;
const mockEnrollment = Enrollment.findByPk as unknown as jest.Mock;
const mockCohort = Cohort.findByPk as unknown as jest.Mock;
const mockReeseId = getReeseEnrollmentId as unknown as jest.Mock;
const mockIsReeseEnabled = isReeseEnabled as unknown as jest.Mock;
const mockInitiate = initiateDm as unknown as jest.Mock;
const mockGetReeseAdminUserId = getReeseAdminUserId as unknown as jest.Mock;
const mockEmitReeseLedgerEvent = emitReeseLedgerEvent as unknown as jest.Mock;
const mockAuthorizeTicketDispatch = authorizeTicketDispatch as unknown as jest.Mock;
const mockRecordHeldAction = recordHeldAction as unknown as jest.Mock;
const mockRecordSentAction = recordSentAction as unknown as jest.Mock;

const PERSON = '11111111-1111-4111-8111-111111111111';
const REESE = '99999999-9999-4999-8999-999999999999';
const ORIGINAL_FLAG = process.env.REESE_WELCOME_ENABLED;
const ORIGINAL_EPOCH = process.env.REESE_WELCOME_EPOCH;
// Every test runs against a fixed epoch, so "new" and "pre-existing" are
// explicit rather than dependent on when the suite happens to run.
const EPOCH = '2026-08-18T21:47:00Z';
const NEW = new Date('2026-08-19T00:00:00Z');   // enrolled after go-live
const OLD = new Date('2026-07-07T00:00:00Z');   // an existing student

const claimRow = () => ({ update: jest.fn().mockResolvedValue(undefined) });
const outcomes = (rs: Array<{ kind: string; outcome: string }>) =>
  Object.fromEntries(rs.map((r) => [r.kind, r.outcome]));

beforeEach(() => {
  jest.clearAllMocks();
  stopDouble.reset();
  delete process.env.REESE_WELCOME_ENABLED;
  process.env.REESE_WELCOME_EPOCH = EPOCH;
  mockIsReeseEnabled.mockResolvedValue(true);
  mockReeseId.mockResolvedValue(REESE);
  mockFindOne.mockResolvedValue(null);
  mockEnrollment.mockResolvedValue({ full_name: 'Ali Muwwakkil', tier: 'guest', cohort_id: null, created_at: NEW });
  mockCohort.mockResolvedValue(null);
  mockCreate.mockImplementation(async () => claimRow());
  mockInitiate.mockResolvedValue({ roomId: 'room-1', messageId: 'msg-1' });
  mockGetReeseAdminUserId.mockResolvedValue('reese-admin-1');
  mockEmitReeseLedgerEvent.mockResolvedValue(undefined);
  mockAuthorizeTicketDispatch.mockResolvedValue({ decisionId: null, verdict: 'would_allow', reason: 'ok', allowed: true });
  mockRecordHeldAction.mockResolvedValue('written');
  mockRecordSentAction.mockResolvedValue('written');
  mockIsClient.mockResolvedValue(false);
});

afterEach(() => {
  if (ORIGINAL_FLAG === undefined) delete process.env.REESE_WELCOME_ENABLED;
  else process.env.REESE_WELCOME_ENABLED = ORIGINAL_FLAG;
  if (ORIGINAL_EPOCH === undefined) delete process.env.REESE_WELCOME_EPOCH;
  else process.env.REESE_WELCOME_EPOCH = ORIGINAL_EPOCH;
});

describe('kill switch (stop guard R4, X5)', () => {
  it.each([['on', ON], ['unreadable', UNREADABLE]])('switch %s at stop A: no row written, no DM', async (_l, v) => {
    stopDouble.always(v);
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'held_kill_switch' });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockAuthorizeTicketDispatch).not.toHaveBeenCalled();
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('switch turned on before stop B: the claim becomes the terminal "held" with detail kill_switch, no DM', async () => {
    stopDouble.sequence(CLEAR, ON);
    const row = claimRow();
    mockCreate.mockImplementation(async () => row);
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'held_kill_switch', student: 'not_applicable' });
    expect(row.update).toHaveBeenCalledWith({ outcome: 'held', detail: 'kill_switch' });
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('a failed "held" write at stop B is logged as structured JSON, never swallowed, and still no DM', async () => {
    stopDouble.sequence(CLEAR, ON);
    const row = { update: jest.fn().mockRejectedValue(Object.assign(new Error('db down'), { code: 'ECONNREFUSED' })) };
    mockCreate.mockImplementation(async () => row);
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'held_kill_switch', student: 'not_applicable' });
      const lines = err.mock.calls.map((c) => { try { return JSON.parse(String(c[0])); } catch { return null; } }).filter(Boolean);
      expect(lines).toContainEqual(expect.objectContaining({
        event: 'reese_welcome.held_mark_failed', error_class: 'UpstreamUnavailable',
        context: expect.objectContaining({ enrollment_id: PERSON, kind: 'account', intended_outcome: 'held' }),
      }));
      expect(mockInitiate).not.toHaveBeenCalled();
    } finally { err.mockRestore(); warn.mockRestore(); }
  });

  it('flag off afterwards: the held claim is never sent (the claim makes it already_sent)', async () => {
    mockFindOne.mockResolvedValue({ outcome: 'held', detail: 'kill_switch' });
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'already_sent', student: 'not_applicable' });
    expect(mockInitiate).not.toHaveBeenCalled();
  });
});

/**
 * The bug that reached production on 2026-08-18: "first login" was defined as
 * "no row in the ledger", which is equally true of a genuinely new person and
 * of every existing student on the day the table is created. Six students of
 * 7-62 days' standing were introduced to a mentor they had already been
 * talking to, and 340 more were queued behind them.
 */
describe('an empty ledger does not mean everyone is new', () => {
  it('never greets someone who enrolled before the feature existed', async () => {
    mockEnrollment.mockResolvedValue({ full_name: 'Million A', tier: 'member', cohort_id: null, created_at: OLD });

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'predates_feature' });
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('writes NO rows for them, so a backfill stays distinguishable', async () => {
    mockEnrollment.mockResolvedValue({ full_name: 'Million A', tier: 'member', cohort_id: null, created_at: OLD });

    await maybeSendWelcomes(PERSON);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('still greets someone who enrolled after go-live', async () => {
    mockEnrollment.mockResolvedValue({ full_name: 'New Person', tier: 'guest', cohort_id: null, created_at: NEW });

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'sent', student: 'not_applicable' });
  });

  // Phase 2 (2026-09-18) — R13's own finding: welcome sends never wrote to
  // the real Work Ledger. No ticket exists for a welcome (TOOL_INVENTORY.md),
  // so ticketId is honestly null, not fabricated.
  it('emits a real work-ledger event for the send, with no ticket (welcomes create none)', async () => {
    mockEnrollment.mockResolvedValue({ full_name: 'New Person', tier: 'guest', cohort_id: null, created_at: NEW });

    await maybeSendWelcomes(PERSON);

    expect(mockEmitReeseLedgerEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        ticketId: null, actorType: 'ai_staff', actorId: 'reese-admin-1', intent: 'reese.welcome_account',
        domain: 'student_support', actionClass: 'dm_message', targetType: 'enrollment', targetId: PERSON,
        result: 'success', sourceRecordType: 'room_message', sourceRecordId: 'msg-1',
      }),
    );
    // Approval-correlation fix (2026-10-02) — the ledger event's real eventId
    // (not traceId) matches the authorization check's own eventId exactly.
    const [authArgs] = mockAuthorizeTicketDispatch.mock.calls[0];
    const [ledgerArgs] = mockEmitReeseLedgerEvent.mock.calls[0];
    expect(ledgerArgs.eventId).toBe(authArgs.eventId);
    expect(ledgerArgs.traceId).not.toBe(authArgs.eventId);
  });

  it('fails CLOSED on an unknown enrollment age', async () => {
    mockEnrollment.mockResolvedValue({ full_name: 'No Date', tier: 'guest', cohort_id: null, created_at: null });

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'predates_feature' });
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('fails CLOSED on an unparseable epoch override rather than greeting everyone', async () => {
    process.env.REESE_WELCOME_EPOCH = 'not-a-date';
    // Falls back to the production go-live default, so an old enrollment is
    // still refused — a typo in config must not open the floodgates.
    mockEnrollment.mockResolvedValue({ full_name: 'Million A', tier: 'member', cohort_id: null, created_at: OLD });

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'predates_feature' });
  });
});

describe('isGreetable', () => {
  const cutoff = new Date(EPOCH);
  it('accepts an enrollment at or after the cutoff', () => {
    expect(isGreetable(NEW, cutoff)).toBe(true);
    expect(isGreetable(cutoff, cutoff)).toBe(true);
  });
  it('refuses one before it, and anything unknown', () => {
    expect(isGreetable(OLD, cutoff)).toBe(false);
    expect(isGreetable(null, cutoff)).toBe(false);
    expect(isGreetable('nonsense', cutoff)).toBe(false);
  });
});

describe('the two messages', () => {
  it('both lead with mentor, not admissions', () => {
    expect(accountWelcomeMessage('Ali')).toMatch(/Forward Deployed AI Engineer mentor/);
    expect(studentWelcomeMessage('Ali', 'July 2026')).toMatch(/your mentor/i);
  });

  it('mentions admissions only as something Reese can also help with', () => {
    const m = accountWelcomeMessage('Ali');
    expect(m).toMatch(/admissions/i);
    // Not the opening claim — mentor is.
    expect(m.indexOf('mentor')).toBeLessThan(m.indexOf('admissions'));
  });

  it('does not repeat the account pitch in the student intro', () => {
    expect(studentWelcomeMessage('Ali', 'July 2026')).not.toMatch(/admissions/i);
  });

  it('names the cohort when known, and reads correctly when not', () => {
    expect(studentWelcomeMessage('Ali', 'July 2026')).toMatch(/July 2026/);
    expect(studentWelcomeMessage('Ali', null)).toMatch(/You're in\./);
  });

  it('discloses AI operation on first contact', () => {
    expect(accountWelcomeMessage('Ali')).toMatch(/AI-operated/i);
  });

  it('addresses by first name, and reads correctly with none', () => {
    expect(accountWelcomeMessage('Ali').startsWith('Hi Ali — ')).toBe(true);
    expect(accountWelcomeMessage('').startsWith('Hi — ')).toBe(true);
  });

  it('keeps the locked voice: no mascot energy', () => {
    expect(accountWelcomeMessage('Ali')).not.toMatch(/!/);
    expect(studentWelcomeMessage('Ali', 'July 2026')).not.toMatch(/!/);
  });
});

describe('firstNameOf', () => {
  it('takes the first token, and tolerates nothing', () => {
    expect(firstNameOf('Ali Muwwakkil')).toBe('Ali');
    expect(firstNameOf(null)).toBe('');
    expect(firstNameOf('   ')).toBe('');
  });
});

describe('isRealClassCohort — who counts as a student', () => {
  it('accepts a real class', () => {
    expect(isRealClassCohort({ name: 'July 2026', cohort_type: 'standard' })).toBe(true);
  });
  it('rejects the Explorer/prospect/demo buckets', () => {
    expect(isRealClassCohort({ name: 'Explorer' })).toBe(false);
    expect(isRealClassCohort({ name: 'Open House Prospects' })).toBe(false);
  });
  it('rejects a private business workspace', () => {
    expect(isRealClassCohort({ name: 'Acme', cohort_type: 'business' })).toBe(false);
  });
  it('rejects nothing at all', () => {
    expect(isRealClassCohort(null)).toBe(false);
  });
});

describe('a fresh account, not yet a student', () => {
  it('sends the account intro only', async () => {
    const r = await maybeSendWelcomes(PERSON);

    expect(outcomes(r)).toEqual({ account: 'sent', student: 'not_applicable' });
    expect(mockInitiate).toHaveBeenCalledTimes(1);
    expect(mockInitiate).toHaveBeenCalledWith(PERSON, accountWelcomeMessage('Ali'));
  });
});

describe('W47: an Enterprise Client or their teammate', () => {
  it('gets no account intro on any call, and nothing is written', async () => {
    mockIsClient.mockResolvedValue(true);
    const r = await maybeSendWelcomes(PERSON);
    expect(outcomes(r)).toEqual({ account: 'enterprise_client' });
    expect(mockIsClient).toHaveBeenCalledWith(PERSON);
    expect(mockInitiate).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('still gets the student intro if they later join a real class', async () => {
    mockIsClient.mockResolvedValue(true);
    mockEnrollment.mockResolvedValue({ full_name: 'Ali Muwwakkil', tier: 'member', cohort_id: 'c1', created_at: NEW });
    mockCohort.mockResolvedValue({ name: 'July 2026', cohort_type: 'standard' });
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'superseded', student: 'sent' });
  });
});

describe('joining a class', () => {
  beforeEach(() => {
    mockEnrollment.mockResolvedValue({ full_name: 'Ali Muwwakkil', tier: 'member', cohort_id: 'c1', created_at: NEW });
    mockCohort.mockResolvedValue({ name: 'July 2026', cohort_type: 'standard' });
  });

  it('sends the student intro once the account intro already exists', async () => {
    // Account intro on file; student intro not.
    mockFindOne.mockImplementation(async ({ where }: any) =>
      where.kind === 'account' ? { id: 'existing' } : null);

    const r = await maybeSendWelcomes(PERSON);

    expect(outcomes(r)).toEqual({ account: 'already_sent', student: 'sent' });
    expect(mockInitiate).toHaveBeenCalledTimes(1);
    expect(mockInitiate).toHaveBeenCalledWith(PERSON, studentWelcomeMessage('Ali', 'July 2026'));
  });

  it('gives someone whose FIRST contact is already enrolled the student intro ONLY', async () => {
    const r = await maybeSendWelcomes(PERSON);

    expect(outcomes(r)).toEqual({ account: 'superseded', student: 'sent' });
    // One message, not two in the same second.
    expect(mockInitiate).toHaveBeenCalledTimes(1);
    expect(mockInitiate).toHaveBeenCalledWith(PERSON, studentWelcomeMessage('Ali', 'July 2026'));
  });

  it('RETIRES the account intro rather than leaving it to fire on a later login', async () => {
    await maybeSendWelcomes(PERSON);

    // A row is still claimed for 'account' — that is what stops a stale
    // "have a look around" message turning up next week.
    const kinds = mockCreate.mock.calls.map((c: any[]) => [c[0].kind, c[0].outcome]);
    expect(kinds).toContainEqual(['account', 'superseded']);
    expect(kinds).toContainEqual(['student', 'sent']);
  });

  it('counts a member with no cohort as a student', async () => {
    mockEnrollment.mockResolvedValue({ full_name: 'Ali M', tier: 'member', cohort_id: null, created_at: NEW });
    mockCohort.mockResolvedValue(null);

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'superseded', student: 'sent' });
  });

  it('does NOT count an Explorer-cohort guest as a student', async () => {
    mockEnrollment.mockResolvedValue({ full_name: 'Ali M', tier: 'guest', cohort_id: 'c9', created_at: NEW });
    mockCohort.mockResolvedValue({ name: 'Explorer', cohort_type: 'standard' });

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'sent', student: 'not_applicable' });
  });
});

describe('each intro exactly once, ever', () => {
  it('sends nothing when both are already on file', async () => {
    mockFindOne.mockResolvedValue({ id: 'existing' });
    mockEnrollment.mockResolvedValue({ full_name: 'Ali M', tier: 'member', cohort_id: null, created_at: NEW });

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'already_sent', student: 'already_sent' });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('claims the row BEFORE sending', async () => {
    const claim = claimRow();
    mockCreate.mockResolvedValue(claim);

    await maybeSendWelcomes(PERSON);

    // Ordering IS the concurrency guarantee, so it is asserted rather than
    // inferred from reading the implementation.
    expect(mockCreate.mock.invocationCallOrder[0]).toBeLessThan(mockInitiate.mock.invocationCallOrder[0]);
    expect(claim.update).toHaveBeenCalledWith({ room_id: 'room-1', message_id: 'msg-1' });
  });

  it('stays silent when it LOSES the unique-index race to a concurrent login', async () => {
    mockCreate.mockRejectedValue(
      Object.assign(new Error('duplicate key'), { name: 'SequelizeUniqueConstraintError' }),
    );

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'already_sent', student: 'not_applicable' });
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('Real-enforcement scoping (R211): a denied welcome is held — no initiateDm, claim marked "held" not "sent", never reported as a real send', async () => {
    const claim = claimRow();
    mockCreate.mockResolvedValue(claim);
    mockAuthorizeTicketDispatch.mockResolvedValue({ decisionId: 'ar-1', verdict: 'would_block', reason: 'level_forbids:write', allowed: false });

    const result = outcomes(await maybeSendWelcomes(PERSON));

    expect(result.account).toBe('held_for_approval');
    expect(mockInitiate).not.toHaveBeenCalled();
    expect(claim.update).toHaveBeenCalledWith({ outcome: 'held', detail: 'level_forbids:write' });
    expect(mockEmitReeseLedgerEvent).not.toHaveBeenCalled();
  });

  it('records the hold in the activity log too, not only on the reese_welcomes row', async () => {
    mockCreate.mockResolvedValue(claimRow());
    mockAuthorizeTicketDispatch.mockResolvedValue({ decisionId: 'ar-1', verdict: 'would_block', reason: 'level_forbids:write', allowed: false });

    await maybeSendWelcomes(PERSON);

    expect(mockRecordHeldAction).toHaveBeenCalledTimes(1);
    expect(mockRecordHeldAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'reese_welcome_account',
      riskTier: 'R2',
      verdict: 'would_block',
      reasonCode: 'level_forbids:write',
      decisionId: 'ar-1',
      unitKey: `enrollment:${PERSON}:account`,
    }));
    expect(mockRecordSentAction).not.toHaveBeenCalled();
  });

  it('records the hold under the SAME action name the authorization call used', async () => {
    mockCreate.mockResolvedValue(claimRow());
    mockAuthorizeTicketDispatch.mockResolvedValue({ decisionId: 'ar-1', verdict: 'would_block', reason: 'held', allowed: false });

    await maybeSendWelcomes(PERSON);

    // A divergence here would silently stop the activity row joining to its
    // approval_requests row by action.
    expect(mockRecordHeldAction.mock.calls[0][0].action)
      .toBe(mockAuthorizeTicketDispatch.mock.calls[0][0].action);
  });

  it('a log layer that is down still leaves the welcome held, never sent', async () => {
    const claim = claimRow();
    mockCreate.mockResolvedValue(claim);
    mockAuthorizeTicketDispatch.mockResolvedValue({ decisionId: 'ar-1', verdict: 'would_block', reason: 'held', allowed: false });
    mockRecordHeldAction.mockResolvedValue('log_unavailable');

    const result = outcomes(await maybeSendWelcomes(PERSON));

    expect(result.account).toBe('held_for_approval');
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('a real welcome is recorded as success, so the log does not read 100% held', async () => {
    await maybeSendWelcomes(PERSON);

    expect(mockRecordHeldAction).not.toHaveBeenCalled();
    expect(mockRecordSentAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'reese_welcome_account',
      riskTier: 'R2',
      reason: 'welcome_sent',
    }));
  });

  it('the authorization check runs BEFORE the real send, with no ticket (a real welcome has none) and the real risk tier', async () => {
    await maybeSendWelcomes(PERSON);

    expect(mockAuthorizeTicketDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        ticketId: null,
        resourceType: 'reese_welcome',
        resourceId: PERSON,
        agentName: 'Reese',
        action: 'reese_welcome_account',
        riskTier: 'R2',
      }),
    );
    expect(mockCreate.mock.invocationCallOrder[0]).toBeLessThan(mockAuthorizeTicketDispatch.mock.invocationCallOrder[0]);
    expect(mockAuthorizeTicketDispatch.mock.invocationCallOrder[0]).toBeLessThan(mockInitiate.mock.invocationCallOrder[0]);
  });
});

describe('guards', () => {
  it('never introduces Reese to Reese', async () => {
    expect(outcomes(await maybeSendWelcomes(REESE))).toEqual({ account: 'is_reese' });
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('does nothing when the Reese identity is not seeded yet', async () => {
    mockReeseId.mockResolvedValue(null);
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'reese_not_seeded' });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('honours the kill switch without touching the database', async () => {
    process.env.REESE_WELCOME_ENABLED = 'false';
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'disabled' });
    expect(mockFindOne).not.toHaveBeenCalled();
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('Product Phase 1, R2: honours Reese\'s own ai_agents.enabled flag too, independent of the env var', async () => {
    mockIsReeseEnabled.mockResolvedValue(false);
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'disabled' });
    expect(mockFindOne).not.toHaveBeenCalled();
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('Product Phase 1, R2: Reese enabled and the env flag on leaves welcomes unchanged', async () => {
    mockIsReeseEnabled.mockResolvedValue(true);
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'sent', student: 'not_applicable' });
    expect(mockInitiate).toHaveBeenCalledTimes(1);
  });

  it('skips a missing enrollment rather than claiming rows for it', async () => {
    mockEnrollment.mockResolvedValue(null);
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'enrollment_not_found' });
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

describe('never breaks a login', () => {
  it('records a failed send on the claim and resolves rather than throwing', async () => {
    const claim = claimRow();
    mockCreate.mockResolvedValue(claim);
    mockInitiate.mockRejectedValue(new Error('dm room unavailable'));

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'send_failed', student: 'not_applicable' });
    expect(claim.update).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'failed', detail: expect.stringContaining('dm room unavailable') }),
    );
  });

  it('resolves rather than throwing when the identity lookup itself blows up', async () => {
    mockReeseId.mockRejectedValue(new Error('db down'));
    await expect(maybeSendWelcomes(PERSON)).resolves.toEqual([{ kind: 'account', outcome: 'send_failed' }]);
  });

  it('does not retry an intro whose send previously failed', async () => {
    // The claim row survives a failed send, so the fast path finds it next
    // time. Deliberate: an intro arriving days late reads as broken, not as
    // recovery.
    mockFindOne.mockResolvedValue({ id: 'failed-claim', outcome: 'failed' });
    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'already_sent', student: 'not_applicable' });
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('still sends the student intro later if the account intro had failed', async () => {
    // The guest-then-enrol path: the account intro was attempted and failed on
    // an earlier login, so its row exists. Joining a class must still produce
    // the student intro — one intro failing cannot suppress the other.
    mockEnrollment.mockResolvedValue({ full_name: 'Ali M', tier: 'member', cohort_id: null, created_at: NEW });
    mockFindOne.mockImplementation(async ({ where }: any) =>
      where.kind === 'account' ? { id: 'failed-claim', outcome: 'failed' } : null);

    expect(outcomes(await maybeSendWelcomes(PERSON))).toEqual({ account: 'already_sent', student: 'sent' });
    // firstNameOf('Ali M') is 'Ali' — the greeting uses the first token only.
    expect(mockInitiate).toHaveBeenCalledWith(PERSON, studentWelcomeMessage('Ali', null));
  });
});
