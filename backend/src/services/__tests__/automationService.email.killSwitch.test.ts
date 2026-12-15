/**
 * Release 5 fix B8: the lead's first automated email (interest / executive overview).
 *
 * Before release 5 a kill-switch block resolved like a send: automation_logs got `success`, the lead
 * moved to `contacted`, and a `sent` outcome was recorded. The senders now throw the shared hold class
 * on a block, and runLeadAutomation records NONE of those: no success row, no failed row (a hold is
 * not a failure; automation_logs has no truthful status, X3), no pipeline advance, no outcome, and one
 * structured `automated_email.blocked` line.
 */
const mockInterest = jest.fn();
const mockOverview = jest.fn();
const mockLogCreate = jest.fn();
const mockAdvance = jest.fn();
const mockOutcome = jest.fn();

jest.mock('../../config/env', () => ({ env: { enableAutoEmail: true, enableVoiceCalls: false, enableVoiceCallForOverview: false, enableHighIntentAlert: false, enableFollowUpScheduler: false } }));
jest.mock('../../models', () => ({
  AutomationLog: { create: (...a: unknown[]) => mockLogCreate(...a) },
  FollowUpSequence: {}, Campaign: {}, ScheduledEmail: {},
  Lead: { findOne: jest.fn().mockResolvedValue(null) },
}));
jest.mock('../synthflowService', () => ({ triggerVoiceCall: jest.fn() }));
jest.mock('../emailService', () => ({
  sendEnrollmentConfirmation: jest.fn(),
  sendInterestEmail: (...a: unknown[]) => mockInterest(...a),
  sendExecutiveOverviewEmail: (...a: unknown[]) => mockOverview(...a),
  sendHighIntentAlert: jest.fn(),
}));
jest.mock('../sequenceService', () => ({ enrollLeadInSequence: jest.fn() }));
jest.mock('../pipelineService', () => ({ advancePipelineStage: (...a: unknown[]) => mockAdvance(...a) }));
jest.mock('../interactionService', () => ({ recordOutcome: (...a: unknown[]) => mockOutcome(...a), recordActionOutcome: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../ghlService', () => ({ syncLeadToGhl: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../settingsService', () => ({ getSetting: jest.fn().mockResolvedValue(null) }));
jest.mock('../aiMessageService', () => ({ buildConversationHistory: jest.fn(), generateMessage: jest.fn() }));
jest.mock('../launchSafety', () => ({ isKillSwitchActive: jest.fn().mockResolvedValue(false), isKillSwitchActiveStrict: jest.fn().mockResolvedValue(false) }));

import { runLeadAutomation } from '../automationService';
import { AutomatedSendBlockedError } from '../automatedSendStop';

const LEAD = { id: 7, name: 'Lead', email: 'l@example.test' };
let warn: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockLogCreate.mockResolvedValue({});
  mockAdvance.mockResolvedValue(undefined);
  mockOutcome.mockResolvedValue(undefined);
  mockInterest.mockResolvedValue('<p>interest</p>');
  mockOverview.mockResolvedValue('<p>overview</p>');
});
afterEach(() => jest.restoreAllMocks());

const emailRows = () => mockLogCreate.mock.calls.map((c) => c[0]).filter((r) => r.type === 'email');
const blockedLines = () => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('automated_email.blocked')).map((l) => JSON.parse(l));

describe.each([
  ['interest email', LEAD, mockInterest],
  ['executive overview email', { ...LEAD, form_type: 'executive_overview_download' }, mockOverview],
])('%s', (_l, lead, sender) => {
  it.each(['flag_on', 'unreadable'] as const)('held (%s): no success, no failure, no advance, no sent outcome', async (cause) => {
    sender.mockRejectedValue(new AutomatedSendBlockedError('interest_email', cause));
    await runLeadAutomation(lead);
    expect(emailRows()).toEqual([]);
    expect(mockAdvance).not.toHaveBeenCalled();
    expect(mockOutcome).not.toHaveBeenCalled();
    expect(blockedLines()).toEqual([expect.objectContaining({ error_class: 'AutomatedSendBlocked', context: expect.objectContaining({ related_id: '7', cause }) })]);
  });

  it('control: a send is logged success and advances the lead, as before', async () => {
    await runLeadAutomation(lead);
    expect(emailRows()).toEqual([expect.objectContaining({ status: 'success' })]);
    expect(mockAdvance).toHaveBeenCalledWith(7, 'contacted', 'initial_email_sent');
  });

  it('control: a real failure is still logged failed', async () => {
    sender.mockRejectedValue(new Error('Mandrill down'));
    await runLeadAutomation(lead);
    expect(emailRows()).toEqual([expect.objectContaining({ status: 'failed' })]);
    expect(blockedLines()).toEqual([]);
  });
});
