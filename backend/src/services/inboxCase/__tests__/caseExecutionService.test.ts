import { randomUUID } from 'crypto';
import { makeFakeModel } from './testHelpers/fakeModel';

const fakeInboxCase = makeFakeModel();
const fakeInboxCaseAction = makeFakeModel();
const fakeInboxCaseItem = makeFakeModel();
const fakeInboxCaseEvent = makeFakeModel();

jest.mock('../../../models/InboxCase', () => ({ __esModule: true, default: fakeInboxCase }));
jest.mock('../../../models/InboxCaseAction', () => ({ __esModule: true, default: fakeInboxCaseAction }));
jest.mock('../../../models/InboxCaseItem', () => ({ __esModule: true, default: fakeInboxCaseItem }));
jest.mock('../../../models/InboxCaseEvent', () => ({ __esModule: true, default: fakeInboxCaseEvent }));

const mockNoActionExecutor = jest.fn(async () => ({ ok: true }));
const mockMarkWaitingExecutor = jest.fn(async () => ({ ok: true }));
const mockEmailArchiveExecutor = jest.fn(async () => ({ message_id: 'archived-1' }));
const mockFailingExecutor = jest.fn(async () => {
  throw Object.assign(new Error('provider unavailable'), { error_class: 'ProviderTimeoutError' });
});
const mockEmailSendExecutor = jest.fn<Promise<unknown>, any[]>();

jest.mock('../caseActionExecutors', () => ({
  ACTION_EXECUTORS: {
    NO_ACTION: (...args: any[]) => mockNoActionExecutor(...args),
    MARK_WAITING: (...args: any[]) => mockMarkWaitingExecutor(...args),
    EMAIL_LABEL: (...args: any[]) => mockEmailArchiveExecutor(...args),
    BASECAMP_COMMENT: (...args: any[]) => mockFailingExecutor(...args),
    EMAIL_SEND: (...args: any[]) => mockEmailSendExecutor(...args),
  },
  ClassifiedExecutionError: class ClassifiedExecutionError extends Error {
    error_class: string;
    constructor(errorClass: string, message: string) {
      super(message);
      this.error_class = errorClass;
    }
  },
}));

// caseRepository (used here for getCaseOrThrow/transitionCase) now syncs the
// Tickets board on every transition. caseTicketService transitively imports
// the full models barrel via ticketService.ts, which would poison every
// other model mock in this file — stub it out entirely.
jest.mock('../caseTicketService', () => ({
  ensureCaseTicket: jest.fn(async () => {}),
  syncTicketForCase: jest.fn(async () => {}),
  postCaseProgressNote: jest.fn(async () => {}),
}));

jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { executeApprovedActions, reconcileStuckActions, MaxRetriesExceededError } from '../caseExecutionService';
import { stopDouble, CLEAR, ON } from '../../__tests__/helpers/automatedSendStopDouble';

beforeEach(() => {
  stopDouble.reset();
  mockEmailSendExecutor.mockReset();
  mockEmailSendExecutor.mockResolvedValue({ message_id: 'm1' });
  fakeInboxCase.rows.clear();
  fakeInboxCaseAction.rows.clear();
  fakeInboxCaseItem.rows.clear();
  fakeInboxCaseEvent.rows.clear();
  mockNoActionExecutor.mockClear();
  mockMarkWaitingExecutor.mockClear();
  mockEmailArchiveExecutor.mockClear();
  mockFailingExecutor.mockClear();
});

async function seedCase(state = 'AWAITING_APPROVAL') {
  return fakeInboxCase.create({ title: 'Test case', mode: 'TOPIC', state, correlation_id: randomUUID(), reopen_count: 0 });
}

async function seedAction(caseId: string, overrides: Partial<any> = {}) {
  return fakeInboxCaseAction.create({
    case_id: caseId,
    action_type: 'NO_ACTION',
    target_source: 'case',
    preview: 'preview',
    payload: {},
    risk_level: 'LOW',
    requires_individual_approval: false,
    status: 'APPROVED',
    depends_on_action_ids: [],
    idempotency_key: randomUUID(),
    attempt_count: 0,
    acting_admin: 'system',
    correlation_id: randomUUID(),
    ...overrides,
  });
}

describe('executeApprovedActions — happy path', () => {
  it('executes every APPROVED action and marks it SUCCEEDED with a receipt', async () => {
    const c = await seedCase();
    const a = await seedAction(c.id);

    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(result.succeeded).toBe(1);
    expect(result.failed).toBe(0);
    expect(a.status).toBe('SUCCEEDED');
    expect(a.external_receipt).toEqual({ ok: true });
    expect(mockNoActionExecutor).toHaveBeenCalledTimes(1);
  });

  it('transitions the case from AWAITING_APPROVAL to EXECUTING at the start of a run', async () => {
    const c = await seedCase();
    await seedAction(c.id);
    await executeApprovedActions(c.id, 'ali@colaberry.com');
    // No failures in this test -> case stays EXECUTING awaiting Verify.
    expect(c.state).toBe('EXECUTING');
  });

  it('skips actions that are not APPROVED (e.g. still PROPOSED or already REJECTED)', async () => {
    const c = await seedCase();
    await seedAction(c.id, { status: 'PROPOSED' });
    await seedAction(c.id, { status: 'REJECTED' });
    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');
    expect(result.executed).toBe(0);
  });
});

describe('stop guard R4: EMAIL_SEND while automated sending is stopped', () => {
  it('stop A: the email stays APPROVED, no attempt used, never FAILED; its archive waits; Basecamp work still runs', async () => {
    stopDouble.always(ON);
    const c = await seedCase();
    const send = await seedAction(c.id, { action_type: 'EMAIL_SEND' });
    const archive = await seedAction(c.id, { action_type: 'EMAIL_LABEL', depends_on_action_ids: [send.id] });
    const note = await seedAction(c.id, { action_type: 'NO_ACTION' });

    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(mockEmailSendExecutor).not.toHaveBeenCalled();
    expect(send.status).toBe('APPROVED');
    expect(send.attempt_count).toBe(0);
    expect(archive.status).toBe('APPROVED');
    expect(note.status).toBe('SUCCEEDED');
    expect(result.failed).toBe(0);
    expect(c.state).not.toBe('FAILED');
  });

  it('stop B: a block thrown by the executor is reverted to APPROVED with the attempt given back', async () => {
    stopDouble.sequence(CLEAR);
    mockEmailSendExecutor.mockRejectedValue(Object.assign(new Error('Automated send stopped (flag_on) for inbox_case_email'), { error_class: 'AutomatedSendBlocked' }));
    const c = await seedCase();
    const send = await seedAction(c.id, { action_type: 'EMAIL_SEND' });

    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(send.status).toBe('APPROVED');
    expect(send.attempt_count).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('flag off releases nothing on its own: only the next Execute run (a person) sends it', async () => {
    stopDouble.always(ON);
    const c = await seedCase();
    const send = await seedAction(c.id, { action_type: 'EMAIL_SEND' });
    await executeApprovedActions(c.id, 'ali@colaberry.com');
    stopDouble.reset();
    expect(mockEmailSendExecutor).not.toHaveBeenCalled();
    await executeApprovedActions(c.id, 'ali@colaberry.com');
    expect(mockEmailSendExecutor).toHaveBeenCalledTimes(1);
    expect(send.status).toBe('SUCCEEDED');
  });
});

describe('executeApprovedActions — dependency ordering and failure blocking', () => {
  it('a failed action blocks its dependent (archive) action from executing — SKIPPED, not executed', async () => {
    const c = await seedCase();
    const basecampAction = await seedAction(c.id, { action_type: 'BASECAMP_COMMENT' }); // wired to mockFailingExecutor
    const archiveAction = await seedAction(c.id, { action_type: 'EMAIL_LABEL', depends_on_action_ids: [basecampAction.id] });

    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(basecampAction.status).toBe('FAILED');
    expect(archiveAction.status).toBe('SKIPPED');
    expect(mockEmailArchiveExecutor).not.toHaveBeenCalled(); // never attempted
    expect(result.failed).toBe(1);
    expect(result.skipped).toBe(1);
  });

  it("T19 (Ali: 'when the email is addressed, move it out the inbox'): an archive whose reply Ali REJECTED still runs — rejected means addressed", async () => {
    const c = await seedCase();
    const reply = await seedAction(c.id, { action_type: 'EMAIL_SEND', status: 'REJECTED' });
    const archive = await seedAction(c.id, { action_type: 'EMAIL_LABEL', depends_on_action_ids: [reply.id] });

    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(archive.status).toBe('SUCCEEDED');
    expect(mockEmailArchiveExecutor).toHaveBeenCalledTimes(1);
    expect(result.skipped).toBe(0);
  });

  it('T19: a FAILED or SKIPPED dependency still keeps the mail in the inbox (archive SKIPPED)', async () => {
    const c = await seedCase();
    const reply = await seedAction(c.id, { action_type: 'EMAIL_SEND', status: 'SKIPPED' });
    const archive = await seedAction(c.id, { action_type: 'EMAIL_ARCHIVE', depends_on_action_ids: [reply.id] });

    await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(archive.status).toBe('SKIPPED');
    expect(mockEmailArchiveExecutor).not.toHaveBeenCalled();
  });

  it('T19: the relaxation is for archives only — a non-archive action behind a REJECTED dependency is still SKIPPED', async () => {
    const c = await seedCase();
    const comment = await seedAction(c.id, { action_type: 'BASECAMP_COMMENT', status: 'REJECTED' });
    const waiting = await seedAction(c.id, { action_type: 'MARK_WAITING', depends_on_action_ids: [comment.id] });

    await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(waiting.status).toBe('SKIPPED');
    expect(mockMarkWaitingExecutor).not.toHaveBeenCalled();
  });

  it('archive actions execute only after their dependencies succeed', async () => {
    const c = await seedCase();
    const waiting = await seedAction(c.id, { action_type: 'MARK_WAITING' });
    const archive = await seedAction(c.id, { action_type: 'EMAIL_LABEL', depends_on_action_ids: [waiting.id] });

    await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(waiting.status).toBe('SUCCEEDED');
    expect(archive.status).toBe('SUCCEEDED');
    expect(mockEmailArchiveExecutor).toHaveBeenCalledTimes(1);
  });

  it('transitions the case to FAILED when any action fails', async () => {
    const c = await seedCase();
    await seedAction(c.id, { action_type: 'BASECAMP_COMMENT' });
    await executeApprovedActions(c.id, 'ali@colaberry.com');
    expect(c.state).toBe('FAILED');
  });
});

describe('executeApprovedActions — rejects execution from the wrong case state', () => {
  it('rejects executing a case still in NEEDS_ALI', async () => {
    const c = await seedCase('NEEDS_ALI');
    await seedAction(c.id);
    await expect(executeApprovedActions(c.id, 'ali@colaberry.com')).rejects.toThrow();
  });

  it('allows re-invoking execute on a case already in EXECUTING (retry semantics)', async () => {
    const c = await seedCase('EXECUTING');
    await seedAction(c.id);
    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');
    expect(result.succeeded).toBe(1);
  });
});

describe('reconcileStuckActions — interrupted-run recovery', () => {
  it('promotes a stuck EXECUTING action with an existing receipt to SUCCEEDED (never re-executes)', async () => {
    const c = await seedCase();
    const stuck = await seedAction(c.id, { status: 'EXECUTING', external_receipt: { message_id: 'already-sent' } });

    await reconcileStuckActions(c.id);

    expect(stuck.status).toBe('SUCCEEDED');
  });

  it('resets a stuck EXECUTING action with NO receipt back to APPROVED so it retries safely', async () => {
    const c = await seedCase();
    const stuck = await seedAction(c.id, { status: 'EXECUTING', external_receipt: null });

    await reconcileStuckActions(c.id);

    expect(stuck.status).toBe('APPROVED');
  });

  it('a full execute() run reconciles a stuck action from a prior interrupted run before proceeding', async () => {
    const c = await seedCase('EXECUTING');
    const stuck = await seedAction(c.id, { status: 'EXECUTING', external_receipt: null, action_type: 'NO_ACTION' });

    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(stuck.status).toBe('SUCCEEDED'); // reconciled to APPROVED, then executed fresh
    expect(result.succeeded).toBe(1);
  });
});

describe('executeApprovedActions — "Retry Failed" bug fix: a FAILED action is retryable, bounded', () => {
  it('re-entering execute() from case state FAILED resets a retryable FAILED action to APPROVED and retries it (happy path)', async () => {
    const c = await seedCase('FAILED');
    const failedAction = await seedAction(c.id, { action_type: 'MARK_WAITING', status: 'FAILED', attempt_count: 1, error_class: 'RateLimitError' });

    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(failedAction.status).toBe('SUCCEEDED');
    expect(result.succeeded).toBe(1);
    expect(mockMarkWaitingExecutor).toHaveBeenCalledTimes(1);
  });

  it('a retry that fails again returns the case to FAILED with attempt_count incremented (failure path)', async () => {
    const c = await seedCase('FAILED');
    const failedAction = await seedAction(c.id, { action_type: 'BASECAMP_COMMENT', status: 'FAILED', attempt_count: 1 });

    await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(failedAction.status).toBe('FAILED');
    expect(failedAction.attempt_count).toBe(2);
    expect(c.state).toBe('FAILED');
  });

  it('an action at the retry cap is excluded and, with nothing else approved, throws MaxRetriesExceededError instead of silently doing nothing (boundary)', async () => {
    const c = await seedCase('FAILED');
    const exhausted = await seedAction(c.id, { action_type: 'BASECAMP_COMMENT', status: 'FAILED', attempt_count: 5 });

    await expect(executeApprovedActions(c.id, 'ali@colaberry.com')).rejects.toThrow(MaxRetriesExceededError);
    expect(mockFailingExecutor).not.toHaveBeenCalled(); // never re-attempted past the cap
    expect(exhausted.status).toBe('FAILED'); // untouched, not silently reset
  });

  it('a case with no FAILED or APPROVED actions is a true no-op on retry (idempotency)', async () => {
    const c = await seedCase('EXECUTING');
    const already = await seedAction(c.id, { status: 'SUCCEEDED', external_receipt: { ok: true } });

    const result = await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(result).toEqual({ executed: 0, succeeded: 0, failed: 0, skipped: 0 });
    expect(already.status).toBe('SUCCEEDED');
  });
});

describe('executeApprovedActions — never duplicates a side effect on retry', () => {
  it('an action already SUCCEEDED is not re-executed on a second Execute call', async () => {
    const c = await seedCase('EXECUTING');
    const already = await seedAction(c.id, { status: 'SUCCEEDED', external_receipt: { ok: true } });

    await executeApprovedActions(c.id, 'ali@colaberry.com');

    expect(mockNoActionExecutor).not.toHaveBeenCalled();
    expect(already.status).toBe('SUCCEEDED');
  });
});
