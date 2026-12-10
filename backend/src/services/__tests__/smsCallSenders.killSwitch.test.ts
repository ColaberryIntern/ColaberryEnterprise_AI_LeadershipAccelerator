/**
 * Stop guard R4: SMS and call senders stop while the kill switch is on or
 * unreadable. Each sender is driven with its collaborators mocked; the one
 * assertion that matters is that the provider call (sendSmsViaGhl /
 * triggerVoiceCall) is never reached and nothing is written.
 */
const mockSendSms = jest.fn();
const mockTriggerCall = jest.fn();
const mockLeadFindByPk = jest.fn();
const mockMemoryFindOne = jest.fn();
const mockCallLogCreate = jest.fn();
const mockActionLogCreate = jest.fn();
const mockLogComm = jest.fn();
const mockEvaluateSend = jest.fn();
const mockGovernance = jest.fn();
const mockIntakeFindOne = jest.fn();
const mockSessionFindOne = jest.fn();
const mockOpenSession = jest.fn();
const mockRemaining = jest.fn();

jest.mock('../automatedSendStop', () => require('./helpers/automatedSendStopDouble').automatedSendStopModule());
jest.mock('../../models', () => ({ Lead: { findByPk: (...a: unknown[]) => mockLeadFindByPk(...a) } }));
jest.mock('../ghlService', () => ({
  sendSmsViaGhl: (...a: unknown[]) => mockSendSms(...a),
  syncLeadToGhl: jest.fn(async () => ({ contactId: 'ghl-1' })),
  findContactByEmail: jest.fn(async () => null),
}));
jest.mock('../activityService', () => ({ logActivity: jest.fn(async () => undefined) }));
jest.mock('openai', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../openaiInstrumented', () => ({ getInstrumentedOpenAI: jest.fn() }));
jest.mock('../../config/env', () => ({ env: {} }));
jest.mock('../settingsService', () => ({ getTestOverrides: jest.fn(async () => ({ enabled: false })) }));
jest.mock('../ghlMirrorService', () => ({ resolveGhlContactId: jest.fn(async () => 'ghl-1') }));
jest.mock('../../models/AdmissionsActionLog', () => ({ __esModule: true, default: { create: (...a: unknown[]) => mockActionLogCreate(...a) } }));
jest.mock('../../models/AdmissionsMemory', () => ({ __esModule: true, default: { findOne: (...a: unknown[]) => mockMemoryFindOne(...a) } }));
jest.mock('../../models/CallContactLog', () => ({ __esModule: true, default: { create: (...a: unknown[]) => mockCallLogCreate(...a) } }));
jest.mock('../communicationLogService', () => ({ logCommunication: (...a: unknown[]) => mockLogComm(...a) }));
jest.mock('../aiEventService', () => ({ logAgentActivity: jest.fn(async () => undefined) }));
jest.mock('../communicationSafetyService', () => ({ evaluateSend: (...a: unknown[]) => mockEvaluateSend(...a) }));
jest.mock('../synthflowService', () => ({ triggerVoiceCall: (...a: unknown[]) => mockTriggerCall(...a) }));
jest.mock('../agents/admissions/admissionsCallGovernanceAgent', () => ({
  runAdmissionsCallGovernanceAgent: (...a: unknown[]) => mockGovernance(...a),
}));
jest.mock('../../models/InternshipApplication', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/InternshipAdministrativeIntake', () => ({ __esModule: true, default: { findOne: (...a: unknown[]) => mockIntakeFindOne(...a) } }));
jest.mock('../../models/InternshipInterviewSession', () => ({ __esModule: true, default: { findOne: (...a: unknown[]) => mockSessionFindOne(...a) } }));
jest.mock('../../models/CommunicationLog', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../internship/internshipCallPrompt', () => ({ buildInternshipCallPrompt: () => 'Ask about the first open question.' }));
jest.mock('../internship/internshipInterviewService', () => ({
  openSession: (...a: unknown[]) => mockOpenSession(...a),
  progress: jest.fn(async () => ({ resolved: [] })),
  remainingQuestions: (...a: unknown[]) => mockRemaining(...a),
}));
jest.mock('../internship/internshipApplicationService', () => ({ transition: jest.fn() }));
jest.mock('../internship/internshipAnalytics', () => ({ emitInternshipEvent: jest.fn() }));

import { stopDouble, CLEAR, ON, UNREADABLE } from './helpers/automatedSendStopDouble';
import { sendPostCallSms, sendVoicemailFallbackSms } from '../synthflowPostCallSms';
import { runAdmissionsSMSAgent } from '../agents/admissions/admissionsSMSAgent';
import { runAdmissionsSynthflowCallAgent } from '../agents/admissions/admissionsSynthflowCallAgent';
import { callNow } from '../internship/internshipCallService';

beforeEach(() => {
  jest.clearAllMocks();
  stopDouble.reset();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockLeadFindByPk.mockResolvedValue({ name: 'Test Lead', phone: '+10000000000', ghl_contact_id: 'ghl-1', getDataValue: () => 'Test Lead' });
  mockMemoryFindOne.mockResolvedValue({ lead_id: 7 });
  mockSendSms.mockResolvedValue({ success: true });
  mockLogComm.mockResolvedValue(undefined);
  mockTriggerCall.mockResolvedValue({ success: true, data: { call_id: 'c-1' } });
  mockEvaluateSend.mockResolvedValue({ allowed: true, redirect: null });
  mockGovernance.mockResolvedValue({ actions_taken: [{ action: 'call_approved' }] });
});

describe('post-call and voicemail-fallback SMS', () => {
  it('post-call SMS: switch on -> stops before the lead lookup and model call, sends nothing', async () => {
    stopDouble.always(ON);
    await sendPostCallSms(7, 'transcript', 'call-1');
    expect(mockLeadFindByPk).not.toHaveBeenCalled();
    expect(mockSendSms).not.toHaveBeenCalled();
    expect(stopDouble.calls).toEqual(['post_call_sms']);
  });

  it('post-call SMS: switch turns on after the summary -> stop B holds the send, writes nothing', async () => {
    const { logActivity } = jest.requireMock('../activityService') as { logActivity: jest.Mock };
    const warn = console.warn as jest.Mock;
    stopDouble.sequence(CLEAR, ON);
    await sendPostCallSms(7, 'transcript', 'call-1');
    expect(mockLeadFindByPk).toHaveBeenCalled(); // got past stop A
    expect(mockSendSms).not.toHaveBeenCalled();
    // Stateless sender (X5): the held text leaves no activity row and no comm log, so nothing re-sends it.
    expect(logActivity).not.toHaveBeenCalled();
    expect(mockLogComm).not.toHaveBeenCalled();
    expect(stopDouble.calls).toEqual(['post_call_sms', 'post_call_sms']);
    const held = warn.mock.calls.map((c) => { try { return JSON.parse(String(c[0])); } catch { return null; } })
      .filter((l) => l && l.event === 'automated_send.held');
    expect(held).toEqual([expect.objectContaining({ context: expect.objectContaining({ source: 'post_call_sms', stage: 'B', lead_id: 7 }) })]);
  });

  it('post-call SMS: switch clear -> sends once and records the activity (control)', async () => {
    const { logActivity } = jest.requireMock('../activityService') as { logActivity: jest.Mock };
    await sendPostCallSms(7, 'transcript', 'call-1');
    expect(mockSendSms).toHaveBeenCalledTimes(1);
    expect(mockSendSms.mock.calls[0][0]).toBe('ghl-1');
    expect(logActivity).toHaveBeenCalledTimes(1);
  });

  it('voicemail fallback: switch on -> nothing sent', async () => {
    stopDouble.always(UNREADABLE);
    await sendVoicemailFallbackSms(7);
    expect(mockSendSms).not.toHaveBeenCalled();
  });

  it('voicemail fallback: switch turns on between the checks -> stop B holds the send', async () => {
    stopDouble.sequence(CLEAR, ON);
    await sendVoicemailFallbackSms(7);
    expect(mockLeadFindByPk).toHaveBeenCalled();
    expect(mockSendSms).not.toHaveBeenCalled();
  });

  it('voicemail fallback: switch clear -> sends (the guard is not a blanket block)', async () => {
    await sendVoicemailFallbackSms(7);
    expect(mockSendSms).toHaveBeenCalledTimes(1);
  });
});

describe('admissions SMS agent', () => {
  const cfg = { visitor_id: 'v-1', sms_type: 'requested_link', message: 'Here is the link.' };

  it('switch on -> skipped action, no safety check, no send, no comm log', async () => {
    stopDouble.always(ON);
    const res = await runAdmissionsSMSAgent('agent-1', cfg);
    expect(mockEvaluateSend).not.toHaveBeenCalled();
    expect(mockSendSms).not.toHaveBeenCalled();
    expect(mockLogComm).not.toHaveBeenCalled();
    expect(res.actions_taken[0]).toMatchObject({ action: 'sms_blocked', result: 'skipped' });
  });

  it('switch clear -> reaches the send', async () => {
    await runAdmissionsSMSAgent('agent-1', cfg);
    expect(mockSendSms).toHaveBeenCalledTimes(1);
  });
});

describe('admissions call agent', () => {
  const cfg = { visitor_id: 'v-1', reason: 'asked for a call' };

  it('stop A: switch on -> no governance run, no call log, no dial', async () => {
    stopDouble.always(ON);
    const res = await runAdmissionsSynthflowCallAgent('agent-1', cfg);
    expect(mockGovernance).not.toHaveBeenCalled();
    expect(mockCallLogCreate).not.toHaveBeenCalled();
    expect(mockTriggerCall).not.toHaveBeenCalled();
    expect(res.actions_taken[0]).toMatchObject({ result: 'skipped', after_state: { reason: 'kill_switch' } });
  });

  it('stop B: switch turns on after governance -> no dial, no call log', async () => {
    stopDouble.sequence(CLEAR, ON);
    await runAdmissionsSynthflowCallAgent('agent-1', cfg);
    expect(mockGovernance).toHaveBeenCalled();
    expect(mockTriggerCall).not.toHaveBeenCalled();
    expect(mockCallLogCreate).not.toHaveBeenCalled();
    expect(mockLogComm).not.toHaveBeenCalled();
  });

  it('switch clear -> dials', async () => {
    await runAdmissionsSynthflowCallAgent('agent-1', cfg);
    expect(mockTriggerCall).toHaveBeenCalledTimes(1);
  });
});

describe('internship "call me now"', () => {
  const application = { id: 'app-1' } as never;

  beforeEach(() => {
    mockIntakeFindOne.mockResolvedValue({ permission_to_call: true, phone: '+10000000000', preferred_name: 'Sam' });
    mockRemaining.mockResolvedValue([{ id: 'q1' }]);
    mockSessionFindOne.mockResolvedValue(null);
  });

  it('switch on -> paused, no session opened, no dial', async () => {
    stopDouble.always(ON);
    const out = await callNow({ application, enrollmentId: 'e-1' });
    expect(out).toMatchObject({ placed: false, reason: 'paused' });
    expect(mockOpenSession).not.toHaveBeenCalled();
    expect(mockTriggerCall).not.toHaveBeenCalled();
  });

  it('flag off afterwards releases nothing: a later request is a fresh request', async () => {
    stopDouble.always(ON);
    await callNow({ application, enrollmentId: 'e-1' });
    stopDouble.always(CLEAR);
    // Nothing was queued during the stop, so nothing dials on its own.
    expect(mockTriggerCall).not.toHaveBeenCalled();
  });
});
