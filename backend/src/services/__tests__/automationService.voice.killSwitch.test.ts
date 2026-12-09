/**
 * Stop guard D17 + X2 for the welcome call and the interest call
 * (automationService.ts). triggerVoiceCall itself is unchanged.
 *
 *  - switch on or unreadable at stop A: no consent lookup, no model call, no
 *    dial, no automation_logs row, one `automated_voice_call.blocked` line;
 *  - triggerVoiceCall answers with its kill-switch skip: NOT a success row and
 *    no pipeline advance, a blocked line instead;
 *  - other skips (feature off) and real calls are logged exactly as before.
 */
const mockStrict = jest.fn();
const mockTrigger = jest.fn();
const mockGenerate = jest.fn();
const mockLogCreate = jest.fn();
const mockAdvance = jest.fn();
const mockConsent = jest.fn();

jest.mock('../../config/env', () => ({ env: { enableAutoEmail: false, enableVoiceCalls: true, enableVoiceCallForOverview: true, enableHighIntentAlert: false } }));
jest.mock('../../models', () => ({
  AutomationLog: { create: (...a: unknown[]) => mockLogCreate(...a) },
  FollowUpSequence: {}, Campaign: {}, ScheduledEmail: {},
  Lead: { findOne: jest.fn().mockResolvedValue(null) },
}));
jest.mock('../synthflowService', () => ({ triggerVoiceCall: (...a: unknown[]) => mockTrigger(...a) }));
jest.mock('../emailService', () => ({ sendEnrollmentConfirmation: jest.fn(), sendInterestEmail: jest.fn(), sendExecutiveOverviewEmail: jest.fn(), sendHighIntentAlert: jest.fn() }));
jest.mock('../sequenceService', () => ({ enrollLeadInSequence: jest.fn() }));
jest.mock('../pipelineService', () => ({ advancePipelineStage: (...a: unknown[]) => mockAdvance(...a) }));
jest.mock('../interactionService', () => ({ recordOutcome: jest.fn().mockResolvedValue(undefined), recordActionOutcome: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../ghlService', () => ({ syncLeadToGhl: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../settingsService', () => ({ getSetting: jest.fn().mockResolvedValue(null) }));
jest.mock('../aiMessageService', () => ({ buildConversationHistory: jest.fn().mockResolvedValue(''), generateMessage: (...a: unknown[]) => mockGenerate(...a) }));
jest.mock('../consentService', () => ({ evaluateConsent: (...a: unknown[]) => mockConsent(...a) }));
jest.mock('../launchSafety', () => ({ isKillSwitchActive: jest.fn().mockResolvedValue(false), isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a) }));

import { runEnrollmentAutomation, runLeadAutomation } from '../automationService';

const ENROLLMENT = { id: 'enr-1', email: 's@example.com', full_name: 'Student', phone: '+10000000000', cohort: { name: 'C', start_date: '2027-01-01', core_day: 'Mon', core_time: '6pm' } };
const LEAD = { id: 7, name: 'Lead', email: 'l@example.com', phone: '+10000000001' };

let warn: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockStrict.mockResolvedValue(false);
  mockConsent.mockResolvedValue({ verdict: 'allow', reason: 'ok' });
  mockGenerate.mockResolvedValue({ body: 'prompt' });
  mockTrigger.mockResolvedValue({ success: true, data: { call_id: 'c1' } });
  mockLogCreate.mockResolvedValue({});
  mockAdvance.mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

const blockedLines = () => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('automated_voice_call.blocked')).map((l) => JSON.parse(l));
const voiceRows = () => mockLogCreate.mock.calls.map((c) => c[0]).filter((r) => r.type === 'voice_call');

describe.each([
  ['welcome call', () => runEnrollmentAutomation(ENROLLMENT), 'welcome_call'],
  ['interest call', () => runLeadAutomation(LEAD), 'interest_call'],
])('%s', (_l, run, source) => {
  it.each([
    ['on', () => mockStrict.mockResolvedValue(true), 'flag_on'],
    ['unreadable', () => mockStrict.mockRejectedValue(new Error('db down')), 'unreadable'],
  ])('switch %s at stop A: no model call, no dial, no row', async (_s, arrange, cause) => {
    arrange();
    await run();
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(mockTrigger).not.toHaveBeenCalled();
    expect(mockConsent).not.toHaveBeenCalled();
    expect(voiceRows()).toEqual([]);
    expect(blockedLines()).toEqual([expect.objectContaining({ context: expect.objectContaining({ source, cause }) })]);
  });

  it('triggerVoiceCall kill-switch skip: no success row, no pipeline advance, a blocked line', async () => {
    mockTrigger.mockResolvedValue({ success: true, data: { skipped: true, reason: 'kill_switch_active' } });
    await run();
    expect(mockTrigger).toHaveBeenCalledTimes(1);
    expect(voiceRows()).toEqual([]);
    expect(mockAdvance).not.toHaveBeenCalled();
    expect(blockedLines()).toHaveLength(1);
  });

  it('switch off: a placed call is logged success as before', async () => {
    await run();
    expect(mockTrigger).toHaveBeenCalledTimes(1);
    expect(voiceRows()).toEqual([expect.objectContaining({ status: 'success' })]);
    expect(blockedLines()).toEqual([]);
  });

  it('a feature-off skip is not a kill-switch block (logged as before)', async () => {
    mockTrigger.mockResolvedValue({ success: true, data: { skipped: true, reason: 'feature_disabled' } });
    await run();
    expect(voiceRows()).toEqual([expect.objectContaining({ status: 'success' })]);
    expect(blockedLines()).toEqual([]);
  });
});
