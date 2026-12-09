/**
 * Dara v2 Phase 3 — daraReplyService is the ONLY place a Dara-authored
 * student DM message is ever produced. Mirrors reeseReplyService.test.ts's
 * structure: these tests prove the same structural boundaries (no autonomous
 * outreach; loop guard; scope guard) plus Dara's own escalate_to_human tool
 * contract.
 */
jest.mock('../../../models/RoomMembership', () => ({ findOne: jest.fn() }));
jest.mock('../../../models/RoomMessage', () => ({ findAll: jest.fn() }));
jest.mock('../daraIdentitySeed', () => ({
  getDaraEnrollmentId: jest.fn(), getDaraAdminUserId: jest.fn(), getDaraAgentId: jest.fn(),
  isDaraEnabled: jest.fn(), DARA_AGENT_NAME: 'Dara', DARA_RISK_TIER: 'R3',
}));
jest.mock('../../workLedger/agentActionAuthorizationBridge', () => ({ authorizeTicketDispatch: jest.fn() }));
jest.mock('../daraSystemPrompt', () => ({ buildDaraSystemPrompt: jest.fn(), buildDaraStaffSystemPrompt: jest.fn() }));
jest.mock('../daraStaffTools', () => ({
  DARA_STAFF_TOOLS: [{ type: 'function', function: { name: 'curriculum_health', parameters: {} } }],
  isDaraStaffTool: (n: string) => n === 'curriculum_health' || n === 'student_pacing',
  executeDaraStaffTool: jest.fn(),
}));
jest.mock('../../campus/agentPlaces', () => ({ canReachAgent: jest.fn() }));
jest.mock('../../openaiInstrumented', () => ({ getInstrumentedOpenAI: jest.fn() }));
jest.mock('../../communityRooms/dmService', () => ({ sendDmMessage: jest.fn() }));
jest.mock('../daraTicketLinkService', () => ({
  ensureDaraTicketForRoom: jest.fn(),
  logDaraExchangeActivity: jest.fn(),
}));
jest.mock('../daraTools', () => ({
  DARA_TOOLS: [{ type: 'function', function: { name: 'escalate_to_human', parameters: {} } }],
  executeDaraTool: jest.fn(),
}));
jest.mock('../../agentBlueprint/agentActivityLogService', () => ({ logAgentActivity: jest.fn() }));
jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { stopDouble, CLEAR, ON, UNREADABLE } from '../../__tests__/helpers/automatedSendStopDouble';
import RoomMembership from '../../../models/RoomMembership';
import RoomMessage from '../../../models/RoomMessage';
import { getDaraEnrollmentId, getDaraAdminUserId, getDaraAgentId, isDaraEnabled } from '../daraIdentitySeed';
import { authorizeTicketDispatch } from '../../workLedger/agentActionAuthorizationBridge';
import { buildDaraSystemPrompt } from '../daraSystemPrompt';
import { getInstrumentedOpenAI } from '../../openaiInstrumented';
import { sendDmMessage } from '../../communityRooms/dmService';
import { ensureDaraTicketForRoom, logDaraExchangeActivity } from '../daraTicketLinkService';
import { executeDaraTool } from '../daraTools';
import { logAgentActivity } from '../../agentBlueprint/agentActivityLogService';
import { maybeTriggerDaraReply } from '../daraReplyService';
import { buildDaraStaffSystemPrompt } from '../daraSystemPrompt';
import { executeDaraStaffTool } from '../daraStaffTools';
import { canReachAgent } from '../../campus/agentPlaces';

const mockBuildStaffPrompt = buildDaraStaffSystemPrompt as unknown as jest.Mock;
const mockExecuteStaffTool = executeDaraStaffTool as unknown as jest.Mock;
const mockCanReachAgent = canReachAgent as unknown as jest.Mock;

const mockMembershipFindOne = RoomMembership.findOne as unknown as jest.Mock;
const mockMessageFindAll = RoomMessage.findAll as unknown as jest.Mock;
const mockGetDaraEnrollmentId = getDaraEnrollmentId as unknown as jest.Mock;
const mockGetDaraAdminUserId = getDaraAdminUserId as unknown as jest.Mock;
const mockGetDaraAgentId = getDaraAgentId as unknown as jest.Mock;
const mockIsDaraEnabled = isDaraEnabled as unknown as jest.Mock;
const mockAuthorizeTicketDispatch = authorizeTicketDispatch as unknown as jest.Mock;
const mockBuildDaraSystemPrompt = buildDaraSystemPrompt as unknown as jest.Mock;
const mockGetInstrumentedOpenAI = getInstrumentedOpenAI as unknown as jest.Mock;
const mockSendDmMessage = sendDmMessage as unknown as jest.Mock;
const mockEnsureTicket = ensureDaraTicketForRoom as unknown as jest.Mock;
const mockLogExchange = logDaraExchangeActivity as unknown as jest.Mock;
const mockExecuteDaraTool = executeDaraTool as unknown as jest.Mock;
const mockLogAgentActivity = logAgentActivity as unknown as jest.Mock;

const DARA_ADMIN_ID = 'dara-admin-1';
const DARA_AGENT_ID = 'dara-agent-1';

const DARA_ID = 'dara-enrollment-1';
const STUDENT_ID = 'student-enrollment-1';
const ROOM_ID = 'dm-room-1';

// Same module-scope OpenAI client caching caveat as reeseReplyService.ts —
// one stable mock function reference, reset (not replaced) between tests.
const mockCreateCompletion = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  stopDouble.reset();
  mockIsDaraEnabled.mockResolvedValue(true);
  mockAuthorizeTicketDispatch.mockResolvedValue({ decisionId: null, verdict: 'would_allow', reason: 'ok', allowed: true });
  mockGetDaraEnrollmentId.mockResolvedValue(DARA_ID);
  mockGetDaraAdminUserId.mockResolvedValue(DARA_ADMIN_ID);
  mockGetDaraAgentId.mockResolvedValue(DARA_AGENT_ID);
  mockBuildDaraSystemPrompt.mockResolvedValue('SYSTEM PROMPT');
  mockBuildStaffPrompt.mockResolvedValue('STAFF PROMPT');
  mockCanReachAgent.mockResolvedValue(false); // the pre-C88 tests below are the student path
  mockExecuteStaffTool.mockResolvedValue('{"status":"ok"}');
  mockMessageFindAll.mockResolvedValue([
    { id: 'student-msg-1', enrollment_id: STUDENT_ID, content: 'Hi Dara, what does Module 3 cover?' },
  ]);
  mockCreateCompletion.mockReset();
  mockCreateCompletion.mockResolvedValue({
    choices: [{ message: { content: 'Module 3 covers supervised learning fundamentals.' } }],
  });
  mockGetInstrumentedOpenAI.mockReturnValue({
    chat: { completions: { create: mockCreateCompletion } },
  });
  mockSendDmMessage.mockResolvedValue({ id: 'reply-msg-1', content: 'Module 3 covers supervised learning fundamentals.' });
  mockEnsureTicket.mockResolvedValue({ id: 'ticket-1' });
  mockLogExchange.mockResolvedValue(undefined);
  mockExecuteDaraTool.mockResolvedValue('{}');
  mockLogAgentActivity.mockResolvedValue(undefined);
});

describe('maybeTriggerDaraReply', () => {
  it('happy path: a student message in a real Dara DM room produces exactly one Dara-authored reply, posted via sendDmMessage', async () => {
    mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });

    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

    expect(mockCreateCompletion).toHaveBeenCalledTimes(1);
    expect(mockSendDmMessage).toHaveBeenCalledTimes(1);
    expect(mockSendDmMessage).toHaveBeenCalledWith(
      { enrollmentId: DARA_ID, cohortId: null, isAdmin: false },
      ROOM_ID,
      'Module 3 covers supervised learning fundamentals.',
    );
    expect(mockGetInstrumentedOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({ workflow_id: 'dara', agent_id: DARA_AGENT_ID }),
    );
  });

  it('ProofDesk linkage: the triggering student message AND the Dara reply are both logged to the same ticket', async () => {
    mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });

    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

    expect(mockEnsureTicket).toHaveBeenCalledWith(ROOM_ID, STUDENT_ID, 'Hi Dara, what does Module 3 cover?');
    expect(mockLogExchange).toHaveBeenCalledTimes(2);
    expect(mockLogExchange).toHaveBeenNthCalledWith(1, 'ticket-1', 'human', STUDENT_ID, 'student-msg-1', 'Hi Dara, what does Module 3 cover?');
    // Approval-correlation fix (2026-10-02) — ONLY Dara's own reply call gets
    // the authorization eventId/decisionId threaded through (6th/7th args);
    // the student's own message above is never gated, so it stays 5-arg.
    expect(mockLogExchange).toHaveBeenNthCalledWith(
      2, 'ticket-1', 'ai_staff', DARA_ADMIN_ID, 'reply-msg-1', 'Module 3 covers supervised learning fundamentals.',
      expect.any(String), null,
    );
  });

  it('ProofDesk linkage boundary: if ticket-ensure fails, the reply is still generated and sent (ticket layer never blocks messaging)', async () => {
    mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
    mockEnsureTicket.mockRejectedValue(new Error('ticket service down'));

    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

    expect(mockSendDmMessage).toHaveBeenCalledTimes(1);
    expect(mockLogExchange).not.toHaveBeenCalled();
  });

  it('scope guard: a message in a room Dara is NOT a member of never invokes the LLM (cost + scope protection)', async () => {
    mockMembershipFindOne.mockResolvedValue(null);

    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

    expect(mockCreateCompletion).not.toHaveBeenCalled();
    expect(mockSendDmMessage).not.toHaveBeenCalled();
    expect(mockEnsureTicket).not.toHaveBeenCalled();
  });

  it('loop guard: a message whose SENDER is Dara\'s own identity never triggers a second reply', async () => {
    mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });

    await maybeTriggerDaraReply(ROOM_ID, DARA_ID);

    expect(mockMembershipFindOne).not.toHaveBeenCalled();
    expect(mockCreateCompletion).not.toHaveBeenCalled();
    expect(mockSendDmMessage).not.toHaveBeenCalled();
    expect(mockEnsureTicket).not.toHaveBeenCalled();
  });

  it('boundary: no identity seeded yet — no-ops safely rather than throwing', async () => {
    mockGetDaraEnrollmentId.mockResolvedValue(null);

    await expect(maybeTriggerDaraReply(ROOM_ID, STUDENT_ID)).resolves.toBeUndefined();
    expect(mockCreateCompletion).not.toHaveBeenCalled();
  });

  it('boundary/failure: an LLM error that also fails on retry is caught and logged, never thrown into the caller — but a real, honest fallback message IS sent (never pure silence)', async () => {
    mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
    mockCreateCompletion.mockRejectedValue(new Error('OpenAI is down'));

    await expect(maybeTriggerDaraReply(ROOM_ID, STUDENT_ID)).resolves.toBeUndefined();

    // Real production incident, 2026-09-17: a caught failure used to leave the
    // student with pure silence. Now it must send a real, deterministic
    // fallback via the exact same sendDmMessage() path a real reply uses.
    expect(mockSendDmMessage).toHaveBeenCalledTimes(1);
    expect(mockSendDmMessage).toHaveBeenCalledWith(
      { enrollmentId: DARA_ID, cohortId: null, isAdmin: false }, ROOM_ID,
      expect.stringContaining('technical issue'),
    );
  });

  it('retry: a completion failure that succeeds on the SECOND attempt produces a real reply, never falls through to the fallback message', async () => {
    mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
    mockCreateCompletion
      .mockRejectedValueOnce(new Error('transient blip'))
      .mockResolvedValueOnce({ choices: [{ message: { content: 'Module 3 covers supervised learning fundamentals.' } }] });

    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

    expect(mockCreateCompletion).toHaveBeenCalledTimes(2);
    expect(mockSendDmMessage).toHaveBeenCalledTimes(1);
    expect(mockSendDmMessage).toHaveBeenCalledWith(
      { enrollmentId: DARA_ID, cohortId: null, isAdmin: false }, ROOM_ID, 'Module 3 covers supervised learning fundamentals.',
    );
  });

  it('boundary: the fallback message itself failing to send never throws into the caller', async () => {
    mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
    mockCreateCompletion.mockRejectedValue(new Error('OpenAI is down'));
    mockSendDmMessage.mockRejectedValue(new Error('DM send also down'));

    await expect(maybeTriggerDaraReply(ROOM_ID, STUDENT_ID)).resolves.toBeUndefined();
  });

  it('boundary: an empty/whitespace-only completion never posts an empty reply', async () => {
    mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
    mockCreateCompletion.mockResolvedValue({ choices: [{ message: { content: '   ' } }] });

    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);
    expect(mockSendDmMessage).not.toHaveBeenCalled();
  });

  describe('escalate_to_human tool (Phase 2 decision: out-of-scope -> a human, never a guess)', () => {
    it('happy path: a tool_calls response triggers real tool execution, bound to this conversation\'s real ticket/admin ids, and a second completion produces the final reply', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
      mockCreateCompletion
        .mockResolvedValueOnce({
          choices: [{ message: {
            role: 'assistant', content: null,
            tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'escalate_to_human', arguments: '{"reason":"This is a homework question, not a curriculum question."}' } }],
          } }],
        })
        .mockResolvedValueOnce({ choices: [{ message: { content: "I've flagged this for Swati to follow up." } }] });
      mockExecuteDaraTool.mockResolvedValue('{"escalated":true,"reason":"This is a homework question, not a curriculum question."}');

      await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

      expect(mockCreateCompletion).toHaveBeenCalledTimes(2);
      expect(mockExecuteDaraTool).toHaveBeenCalledWith(
        'escalate_to_human',
        { reason: 'This is a homework question, not a curriculum question.' },
        { ticketId: 'ticket-1', daraAdminUserId: DARA_ADMIN_ID, studentEnrollmentId: STUDENT_ID, triggeringMessageId: 'student-msg-1' },
      );
      expect(mockSendDmMessage).toHaveBeenCalledWith(
        { enrollmentId: DARA_ID, cohortId: null, isAdmin: false }, ROOM_ID, "I've flagged this for Swati to follow up.",
      );
      const secondCallArgs = mockCreateCompletion.mock.calls[1][0];
      expect(secondCallArgs.tools).toBeUndefined();
      const toolMessage = secondCallArgs.messages.find((m: any) => m.role === 'tool');
      expect(toolMessage.tool_call_id).toBe('call-1');
    });

    it('boundary: malformed tool-call arguments degrade to an empty args object rather than throwing', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
      mockCreateCompletion
        .mockResolvedValueOnce({
          choices: [{ message: {
            role: 'assistant', content: null,
            tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'escalate_to_human', arguments: 'not valid json' } }],
          } }],
        })
        .mockResolvedValueOnce({ choices: [{ message: { content: "I've flagged this for a human." } }] });

      await expect(maybeTriggerDaraReply(ROOM_ID, STUDENT_ID)).resolves.toBeUndefined();

      expect(mockExecuteDaraTool).toHaveBeenCalledWith(
        'escalate_to_human', {}, { ticketId: 'ticket-1', daraAdminUserId: DARA_ADMIN_ID, studentEnrollmentId: STUDENT_ID, triggeringMessageId: 'student-msg-1' },
      );
    });

    it('boundary: no tool_calls in the response never triggers a second completion call', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });

      await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

      expect(mockCreateCompletion).toHaveBeenCalledTimes(1);
      expect(mockExecuteDaraTool).not.toHaveBeenCalled();
    });
  });

  describe('activity logging (GOALS scorecard, same pattern as Reese)', () => {
    it('happy path: a real reply logs a real activity row under Dara\'s OWN agent id, decoupled from ticket-linking', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });

      await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

      expect(mockLogAgentActivity).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: DARA_AGENT_ID, action: 'dara_dm_reply', result: 'success' }),
      );
    });

    it('failure path: a caught LLM error also logs a real "failed" row', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
      mockCreateCompletion.mockRejectedValue(new Error('OpenAI is down'));

      await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

      expect(mockLogAgentActivity).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: DARA_AGENT_ID, action: 'dara_dm_reply', result: 'failed', reason: 'OpenAI is down' }),
      );
    });

    it('boundary: no message sent (empty completion) never logs a reply activity row', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
      mockCreateCompletion.mockResolvedValue({ choices: [{ message: { content: '   ' } }] });

      await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

      expect(mockLogAgentActivity).not.toHaveBeenCalled();
    });
  });

  it('conversation history is passed to the LLM with correct role mapping (Dara = assistant, everyone else = user)', async () => {
    mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
    mockMessageFindAll.mockResolvedValue([
      { enrollment_id: DARA_ID, content: 'Earlier Dara reply' },
      { enrollment_id: STUDENT_ID, content: 'Latest student message' },
    ]);

    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

    const callArgs = mockCreateCompletion.mock.calls[0][0];
    const roles = callArgs.messages.map((m: any) => m.role);
    expect(roles[0]).toBe('system');
    expect(roles).toContain('assistant');
    expect(roles).toContain('user');
  });

  describe('kill switch + authorization (T12 completion)', () => {
    it('kill switch off: an admin disabling Dara stops the reply before any DB/network work', async () => {
      mockIsDaraEnabled.mockResolvedValue(false);

      await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

      expect(mockMembershipFindOne).not.toHaveBeenCalled();
      expect(mockCreateCompletion).not.toHaveBeenCalled();
      expect(mockSendDmMessage).not.toHaveBeenCalled();
    });

    it('authorization held: a held verdict stops the send and never logs a false success', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
      mockAuthorizeTicketDispatch.mockResolvedValue({ decisionId: 'decision-1', verdict: 'would_require_approval', reason: 'held', allowed: false });

      await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

      expect(mockAuthorizeTicketDispatch).toHaveBeenCalledWith(expect.objectContaining({
        ticketId: 'ticket-1', agentName: 'Dara', action: 'dara_dm_reply', riskTier: 'R3',
      }));
      expect(mockSendDmMessage).not.toHaveBeenCalled();
      expect(mockLogAgentActivity).not.toHaveBeenCalledWith(expect.objectContaining({ result: 'success' }));
    });

    it('authorization skipped when no ticket resolved: sends exactly as before (ticket-layer problems never block the reply)', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
      mockEnsureTicket.mockRejectedValue(new Error('ticket service down'));

      await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

      expect(mockAuthorizeTicketDispatch).not.toHaveBeenCalled();
      expect(mockSendDmMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('C88: Dara upstairs (staff persona and monitoring tools)', () => {
    const STAFF_ID = 'staff-enrollment-1';
    const staffToolCall = (name: string, args: string) => ({
      choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call-s', type: 'function', function: { name, arguments: args } }] } }],
    });

    it('a sender whose badge opens Dara\'s floor gets the staff prompt and ONLY the staff tools', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
      mockCanReachAgent.mockResolvedValue(true);

      await maybeTriggerDaraReply(ROOM_ID, STAFF_ID);

      expect(mockCanReachAgent).toHaveBeenCalledWith(STAFF_ID, 'dara');
      expect(mockBuildStaffPrompt).toHaveBeenCalledWith(STAFF_ID);
      expect(mockBuildDaraSystemPrompt).not.toHaveBeenCalled();
      const first = mockCreateCompletion.mock.calls[0][0];
      expect(first.messages[0].content).toBe('STAFF PROMPT');
      expect(first.tools.map((t: any) => t.function.name)).toEqual(['curriculum_health']);
    });

    it('a staff tool call runs the read-only staff executor with the model\'s cohort name, never the escalation tool', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
      mockCanReachAgent.mockResolvedValue(true);
      mockCreateCompletion
        .mockResolvedValueOnce(staffToolCall('curriculum_health', '{"cohort":"Cohort - July 2026"}'))
        .mockResolvedValueOnce({ choices: [{ message: { content: 'Week 6 Build lab is the lowest at 10%.' } }] });

      await maybeTriggerDaraReply(ROOM_ID, STAFF_ID);

      expect(mockExecuteStaffTool).toHaveBeenCalledWith('curriculum_health', { cohort: 'Cohort - July 2026' });
      expect(mockExecuteDaraTool).not.toHaveBeenCalled();
      expect(mockCreateCompletion.mock.calls[1][0].tools).toBeUndefined();
      expect(mockSendDmMessage).toHaveBeenCalledWith(expect.anything(), ROOM_ID, 'Week 6 Build lab is the lowest at 10%.');
    });

    it('a non-staff sender keeps the student prompt and the escalate tool; a staff tool name asked for there never runs', async () => {
      mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' });
      mockCanReachAgent.mockResolvedValue(false);
      mockCreateCompletion
        .mockResolvedValueOnce(staffToolCall('student_pacing', '{}'))
        .mockResolvedValueOnce({ choices: [{ message: { content: 'I cannot look that up.' } }] });

      await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);

      expect(mockBuildDaraSystemPrompt).toHaveBeenCalledWith(STUDENT_ID);
      expect(mockBuildStaffPrompt).not.toHaveBeenCalled();
      expect(mockCreateCompletion.mock.calls[0][0].tools.map((t: any) => t.function.name)).toEqual(['escalate_to_human']);
      expect(mockExecuteStaffTool).not.toHaveBeenCalled();
      expect(mockExecuteDaraTool).toHaveBeenCalledWith('student_pacing', {}, expect.objectContaining({ studentEnrollmentId: STUDENT_ID }));
    });
  });
});

describe('maybeTriggerDaraReply under the kill switch (stop guard R4)', () => {
  beforeEach(() => mockMembershipFindOne.mockResolvedValue({ id: 'membership-1' }));

  it.each([['on', ON], ['unreadable', UNREADABLE]])('switch %s at stop A: no ticket, no model call, no send, no fallback', async (_l, verdict) => {
    stopDouble.always(verdict);
    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);
    expect(mockEnsureTicket).not.toHaveBeenCalled();
    expect(mockCreateCompletion).not.toHaveBeenCalled();
    expect(mockAuthorizeTicketDispatch).not.toHaveBeenCalled();
    expect(mockSendDmMessage).not.toHaveBeenCalled();
    expect(mockLogAgentActivity).not.toHaveBeenCalled();
  });

  it('switch turned on between stop A and stop B: model ran, nothing sent, no failure logged, no fallback', async () => {
    stopDouble.sequence(CLEAR, ON);
    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);
    expect(mockCreateCompletion).toHaveBeenCalledTimes(1);
    expect(mockSendDmMessage).not.toHaveBeenCalled();
    expect(mockLogAgentActivity).not.toHaveBeenCalled();
    expect(stopDouble.calls).toEqual(['dara_reply', 'dara_reply']);
  });

  it('a model failure while stopped sends no fallback DM', async () => {
    stopDouble.sequence(CLEAR, ON);
    mockCreateCompletion.mockRejectedValue(new Error('OpenAI is down'));
    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);
    expect(mockSendDmMessage).not.toHaveBeenCalled();
  });

  it('switch off: one reply is sent (control)', async () => {
    await maybeTriggerDaraReply(ROOM_ID, STUDENT_ID);
    expect(mockSendDmMessage).toHaveBeenCalledTimes(1);
  });
});
