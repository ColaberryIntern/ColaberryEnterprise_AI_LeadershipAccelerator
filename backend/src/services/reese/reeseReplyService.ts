import crypto from 'crypto';
import OpenAI from 'openai';
import { getInstrumentedOpenAI } from '../openaiInstrumented';
import RoomMembership from '../../models/RoomMembership';
import RoomMessage from '../../models/RoomMessage';
import ReeseTicketFollowUp from '../../models/ReeseTicketFollowUp';
import { getReeseEnrollmentId, getReeseAdminUserId, getReeseAgentId, isReeseEnabled } from './reeseIdentitySeed';
import { buildReeseSystemPrompt } from './reeseSystemPrompt';
import { ensureReeseTicketForRoom, logReeseExchangeActivity } from './reeseTicketLinkService';
import { resolveStudentDisplayName } from './resolveStudentDisplayName';
import { logAgentActivity } from '../agentBlueprint/agentActivityLogService';
import { recordHeldAction } from './reeseGovernedActionLog';
import { agentHasTool } from '../agents/tools/agentToolRegistry';
import { readAttachments, attachmentInstruction } from '../agents/tools/readAttachmentsTool';
import type { AttachmentRef } from '../agents/tools/types';
import { maybeRefreshStudentAssessment } from '../studentHealthAssessment';
import { executeReeseTool, REESE_TOOLS } from './reeseTools';
import { authorizeTicketDispatch } from '../workLedger/agentActionAuthorizationBridge';
import { createWorkUnit, updateWorkUnitStatus } from '../workGraph/workGraphService';
import { readAutomatedSendStop } from '../automatedSendStop';
import { logAutomatedSendHeld } from '../automatedSendHeldLog';

// Real-enforcement scoping, Phase 2 (2026-09-20) — a DM reply reaching a real
// student is the same kind of real, external side effect as her autonomous
// outreach send (deliveryRiskLevels.ts's own platform-wide R3 definition:
// "schema_security_or_external_side_effect"). No risk tier existed for this
// path before now (REESE_STANDARD_AUDIT.md gap #1 was "no authorization call
// at all"); reusing R3 here is a disclosed, deliberate assumption for
// consistency with her outreach path's own classification, not a guess.
//
// C116 (Ali 2026-11-06, option "A"): that assumption held every reply, because
// R3 always requires approval (agentAutonomy.ts high_risk_tier) and Reese runs
// in enforce mode, so a learner who messaged Reese never heard back. A reply
// inside a conversation the learner started is now R2: it still goes through
// authorizeTicketDispatch and every other approval rule, but the tier alone no
// longer holds it. Outreach Reese starts unprompted (autonomous outreach,
// follow-ups) keeps its own R3 constant and still needs approval; welcomes
// moved to R2 under C126.
const REPLY_RISK_TIER = 'R2';

// Reese Phase 1 — the ONLY place Reese-authored DM content is ever produced.
// Reactive, guarded, never proactive:
//   1. Fires ONLY from dmService.ts's sendDmMessage(), i.e. only in direct
//      response to a real inbound RoomMessage that was just persisted.
//   2. Loop guard: if the SENDER of that inbound message is Reese's own
//      identity, this immediately no-ops — Reese's own messages can never
//      retrigger a reply. This is what makes an autonomous send-loop
//      structurally impossible, not just policy.
//   3. Scope guard: if Reese is not a member of the room, this no-ops — no
//      cost, no LLM call, for any conversation that isn't actually with Reese.
//   4. There is no scheduler, cron, or risk-signal call site anywhere that
//      calls this module — see T014's grep-evidence regression sweep.
// Reuses mentorService.ts's LLM-call plumbing pattern (getInstrumentedOpenAI,
// same model env var) rather than a new client.

// Cost-tracking fix (2026-08-27) — Ali, live: "isn't [cost] part of it?"
// This client was tagging `workflow_id: 'reese'` but never `agent_id`, so
// Reese's real, instrumented LLM calls (67 in 30 days, $0.02, 58,908 tokens
// per ai_events) were invisible to every per-agent cost query, including her
// own Trust evidence section and the Trust Command Center's roster. Resolved
// once, memoized (getReeseAgentId() is itself cached) — the singleton is now
// built async so the real id is known before the first real call.
let _openai: OpenAI | null = null;
async function getOpenAI(): Promise<OpenAI> {
  if (!_openai) {
    const agentId = await getReeseAgentId();
    _openai = getInstrumentedOpenAI({ workflow_id: 'reese', agent_id: agentId ?? undefined });
  }
  return _openai;
}
const MODEL = process.env.AI_MODEL || 'gpt-4o-mini';
const HISTORY_LIMIT = 20;

/**
 * Attachment refs persisted on a message by postMessage. Defensive about the
 * shape because `metadata` is a free-form JSONB column — a malformed entry is
 * skipped, never allowed to throw inside the reply path.
 */
function attachmentRefsOf(message: RoomMessage): AttachmentRef[] {
  const meta = message.metadata;
  if (!meta || typeof meta !== 'object') return [];
  const raw = (meta as Record<string, unknown>).attachments;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a): a is { id: string; name?: string } => !!a && typeof a === 'object' && typeof (a as any).id === 'string')
    .map((a) => ({ id: a.id, name: typeof a.name === 'string' ? a.name : null }));
}

/**
 * Called after a message is successfully persisted into a DM room. Builds
 * Reese's reply (if this is actually a Reese DM and the sender isn't Reese)
 * and posts it back through the identical sendDmMessage() path a human uses.
 * Never throws — a reply-generation failure must never break the student's own
 * send request (same fail-open-but-logged posture as emitLedgerEventSafe()).
 */
export async function maybeTriggerReeseReply(roomId: string, senderEnrollmentId: string): Promise<void> {
  // Declared here, not inside the try block below, so the catch block can
  // still reach the real work unit id to transition it to 'failed' — a
  // `let` scoped to `try {}` is NOT visible in the sibling `catch {}` block.
  let ticketId: string | null = null;
  let workUnitId: string | null = null;
  try {
    // Product Phase 1, R2 — the parent row's own kill switch. Previously the
    // only thing that stopped a reply was Reese's identity not existing at
    // all; an admin disabling Reese in Admin > Agents had no effect on this
    // path. Checked before any DB/network work beyond the flag read itself.
    if (!(await isReeseEnabled())) return;

    const reeseEnrollmentId = await getReeseEnrollmentId();
    if (!reeseEnrollmentId) return; // identity not seeded yet — nothing to reply as

    // Loop guard — MUST be checked before anything else touches the network
    // or the DB beyond the id lookup above.
    if (senderEnrollmentId === reeseEnrollmentId) return;

    const reeseMembership = await RoomMembership.findOne({
      where: { room_id: roomId, enrollment_id: reeseEnrollmentId, access_state: 'active' },
    });
    if (!reeseMembership) return; // not a conversation with Reese — no-op

    // Stop guard (X2 stop A): before the ticket, work unit, model call and the
    // authorization call, so a stop never creates an approval request (R1 owns
    // rows that were already held). Nothing answers this message after the stop.
    const stopA = await readAutomatedSendStop('reese_reply');
    if (stopA.stopped) {
      logAutomatedSendHeld('reese_reply', 'A', stopA.cause, { room_id: roomId });
      return;
    }

    const recent = await RoomMessage.findAll({
      where: { room_id: roomId, deleted_at: null },
      order: [['created_at', 'DESC']],
      limit: HISTORY_LIMIT,
    });
    const triggeringMessage = recent[0]; // newest = the message that just fired this hook
    const ordered = recent.slice().reverse();

    // ProofDesk linkage — every conversation with Reese is backed by a real
    // ticket. Idempotent: createTicket() dedupes on (entity_type, entity_id,
    // type) so this is safe to call on every message (see
    // reeseTicketLinkService.ts's header comment). Ticket-linking failures are
    // swallowed inside logReese*/ensureReese* themselves where reasonable, but
    // this whole function is also wrapped in try/catch, so a ticket-layer
    // problem never blocks the reply itself.
    //
    // Workspace mission, Phase 2 slice 1 (2026-09-21) — the first real, persisted
    // work unit Reese has ever created. Same fail-open posture as ticket-ensure
    // itself: a work-unit-creation failure must never block the real reply — see
    // this run's own execution-contract.md for why this stays inside the SAME
    // try/catch rather than getting its own.
    if (triggeringMessage) {
      try {
        const ticket = await ensureReeseTicketForRoom(roomId, senderEnrollmentId, triggeringMessage.content);
        ticketId = ticket.id;

        // Reese ticket follow-up (2026-10-02) — the moment the student
        // replies, any silence streak reeseTicketFollowUpService.ts was
        // tracking genuinely broke; a later quiet period is a fresh one, not
        // a continuation toward the same 3-attempt cap. Best-effort, never
        // blocking the real reply — a reset failure just means the counter
        // stays stale until the next sweep re-evaluates eligibility fresh.
        try {
          await ReeseTicketFollowUp.update(
            { attempt_count: 0, status: 'active' } as any,
            { where: { ticket_id: ticketId } },
          );
        } catch (e: any) {
          console.warn(JSON.stringify({
            level: 'warn', service: 'reese', event: 'ticket_followup_reset_failed',
            ticket_id: ticketId, error_class: e?.name || 'Error', message: String(e?.message || e),
          }));
        }

        const studentName = await resolveStudentDisplayName(senderEnrollmentId);
        const workUnit = await createWorkUnit(ticketId, {
          title: `Reply to ${studentName}`,
          requiredCapability: 'student_support.reply',
          riskTier: REPLY_RISK_TIER,
          status: 'in_progress',
          approvalPolicy: 'auto',
        });
        workUnitId = workUnit.id;
        // assigned_agent_name cannot be set at creation (not part of
        // createWorkUnitInputSchema) — the same post-create .update() pattern
        // inboxCaseWorkGraphAutoRecorder.ts's own real precedent uses.
        await (workUnit as any).update({ assigned_agent_name: 'Reese' });

        await logReeseExchangeActivity(
          ticketId, 'human', senderEnrollmentId, triggeringMessage.id, triggeringMessage.content, workUnitId,
        );
      } catch (e: any) {
        console.warn(JSON.stringify({
          level: 'warn', service: 'reese', event: 'ticket_ensure_failed',
          room_id: roomId, error_class: e?.name || 'Error', message: String(e?.message || e),
        }));
      }
    }

    // read_attachments — Reese looks at what the student attached to the
    // message that triggered this reply. Read off the STORED message (which
    // postMessage already owner-verified) rather than off a request body, and
    // scoped to the sender, so an id belonging to anyone else resolves to
    // "not found". Only the triggering message's files are read: replaying
    // images from every message in the 20-message window would multiply the
    // vision cost of a long conversation for context Reese already has in text.
    const attachRefs = triggeringMessage && agentHasTool('reese', 'read_attachments')
      ? attachmentRefsOf(triggeringMessage)
      : [];
    let attach: Awaited<ReturnType<typeof readAttachments>> = { parts: [], skipped: [], attached: 0 };
    if (attachRefs.length) {
      try {
        attach = await readAttachments(senderEnrollmentId, attachRefs);
      } catch (e: any) {
        // A vision failure must not cost the student a reply — Reese answers
        // the text and stays quiet about the image rather than going silent.
        console.warn(JSON.stringify({
          level: 'warn', service: 'reese', event: 'read_attachments_failed',
          room_id: roomId, error_class: e?.name || 'Error', message: String(e?.message || e),
        }));
      }
    }

    const instruction = attachmentInstruction(attach);
    const systemPrompt = await buildReeseSystemPrompt(senderEnrollmentId);
    const chatMessages: OpenAI.Chat.ChatCompletionMessageParam[] = [
      { role: 'system', content: instruction ? `${systemPrompt}\n\n${instruction}` : systemPrompt },
      ...ordered.map((m, i) => {
        const role = (m.enrollment_id === reeseEnrollmentId ? 'assistant' : 'user') as 'assistant' | 'user';
        // Images attach to the triggering message only — the last one in the
        // ordered window, and only when it is the student's own turn.
        const isTrigger = i === ordered.length - 1 && role === 'user';
        if (!isTrigger || !attach.parts.length) return { role, content: m.content };
        return { role, content: [{ type: 'text' as const, text: m.content }, ...attach.parts] } as OpenAI.Chat.ChatCompletionMessageParam;
      }),
    ];

    const openai = await getOpenAI();
    const completionModel = attach.parts.length ? (process.env.REESE_VISION_MODEL || 'gpt-4o') : MODEL;
    let completion = await openai.chat.completions.create({
      // A text-only model 400s on image parts, which would take the whole reply
      // down instead of degrading — so a turn carrying images goes to a known
      // vision-capable model unless the operator named one.
      model: completionModel,
      messages: chatMessages,
      temperature: 0.7,
      max_tokens: 500,
      tools: REESE_TOOLS,
      tool_choice: 'auto',
    });

    // Reese Agentic AI Employee mission, Checkpoint E — Reese's first real,
    // LLM-invoked tool calls (read_student_success_snapshot,
    // assess_student_health). At most one tool round: the model may call
    // either or both tools once, then MUST answer — no further tool offers on
    // the follow-up call, so a model that keeps requesting tools can never
    // loop the reply pipeline indefinitely. enrollmentId is never taken from
    // the model's arguments; executeReeseTool always runs against
    // senderEnrollmentId, the student server-side-bound to this conversation
    // (see reeseTools.ts's own header for why that boundary matters).
    const requestedToolCalls = completion.choices[0]?.message?.tool_calls;
    if (requestedToolCalls && requestedToolCalls.length > 0) {
      chatMessages.push(completion.choices[0].message as OpenAI.Chat.ChatCompletionMessageParam);
      for (const call of requestedToolCalls) {
        if (call.type !== 'function') continue;
        const result = await executeReeseTool(call.function.name, senderEnrollmentId);
        chatMessages.push({ role: 'tool', tool_call_id: call.id, content: result });
      }
      completion = await openai.chat.completions.create({
        model: completionModel,
        messages: chatMessages,
        temperature: 0.7,
        max_tokens: 500,
      });
    }

    const reply = completion.choices[0]?.message?.content?.trim();
    if (!reply) {
      // Workspace mission, Phase 2 slice 1 — a genuine, non-error outcome:
      // Reese investigated and decided no reply was needed. 'done', not
      // 'failed'/'cancelled' — the real operation ("decide whether to
      // reply") did succeed.
      if (workUnitId) await updateWorkUnitStatus(workUnitId, 'done');
      return;
    }

    // Real-enforcement scoping, Phase 2 (2026-09-20) — this function's FIRST
    // authorization call ever (REESE_STANDARD_AUDIT.md gap #1). Matches
    // sendNewOutreach()'s established "gate ahead of the action" ordering:
    // evaluated after the reply is generated, before the real send.
    //
    // Only when a real ticketId exists: a missing ticketId (ticket-linking
    // already failed and was swallowed above, this function's own established
    // "a ticket-layer problem never blocks the reply" posture) skips this call
    // entirely and sends exactly as today — a deliberate, disclosed design
    // decision (see this run's execution-contract.md), not a new gap. Getting
    // this the other way around — blocking the reply because ticketId is null
    // — would be a real, new regression: a student's reply going unanswered
    // over an unrelated ticket-linking hiccup, worse than the gap it would
    // "fix".
    // Approval-correlation fix (2026-10-02) — lifted out of the authorization
    // call below (which only runs inside `if (ticketId)`) so the SAME id can
    // also be threaded into the ledger write for Reese's own reply further
    // down, in a separate `if (ticketId)` block after the real send.
    const replyEventId = crypto.randomUUID();
    let replyAuthorizationDecisionId: string | null | undefined;

    if (ticketId) {
      const authResult = await authorizeTicketDispatch({
        eventId: replyEventId,
        ticketId,
        agentName: 'Reese',
        action: 'reese_dm_reply',
        riskTier: REPLY_RISK_TIER,
        preparedAction: { roomId, content: reply },
      });
      replyAuthorizationDecisionId = authResult.decisionId;

      // allowed is the real, mode-aware signal (unconditionally true in shadow
      // mode — see agentActionAuthorizationBridge.ts's own header). A held
      // reply returns here, before the real send — an honest hold, not a
      // silent drop: the student's message was received, Reese's reply is
      // just not released yet.
      if (!authResult.allowed) {
        console.log(JSON.stringify({
          timestamp: new Date().toISOString(), level: 'info', service: 'reeseReplyService',
          event: 'reply_held_for_approval', outcome: 'partial',
          context: { room_id: roomId, ticket_id: ticketId, reason: authResult.reason },
        }));
        // Make the hold visible in the one table Reese's own scorecard reads.
        // Pure bookkeeping, after the branch has already decided not to send —
        // see reeseGovernedActionLog.ts's header. Fail-open by contract.
        await recordHeldAction({
          action: 'reese_dm_reply',
          riskTier: REPLY_RISK_TIER,
          verdict: authResult.verdict,
          reasonCode: authResult.reason,
          // The unit is the student message that triggered this reply: each
          // held turn in a conversation is its own decision, so a second
          // message held later is correctly a second row — only a re-run
          // against the SAME triggering message dedupes.
          unitKey: `room_message:${triggeringMessage?.id ?? `room:${roomId}`}`,
          eventId: replyEventId,
          decisionId: authResult.decisionId,
          details: { room_id: roomId, ticket_id: ticketId },
        });
        // Workspace mission, Phase 2 slice 1 — 'blocked' is the real, correct
        // existing status value for exactly this case.
        if (workUnitId) await updateWorkUnitStatus(workUnitId, 'blocked');
        return;
      }
    }

    // Stop guard (X2 stop B): immediately before the send. The work unit gets the
    // existing 'blocked' status (the same one the held-for-approval branch uses);
    // never 'failed', and no failure is logged against Reese.
    const stopB = await readAutomatedSendStop('reese_reply');
    if (stopB.stopped) {
      logAutomatedSendHeld('reese_reply', 'B', stopB.cause, { room_id: roomId, ticket_id: ticketId });
      if (workUnitId) await updateWorkUnitStatus(workUnitId, 'blocked');
      return;
    }

    // Dynamic import breaks the dmService.ts <-> reeseReplyService.ts circular
    // dependency (dmService calls this module; this module posts back through
    // dmService's own sendDmMessage) — same lazy-import convention already used
    // elsewhere in this codebase (e.g. mentorService.ts's MiniSection import).
    const { sendDmMessage } = await import('../communityRooms/dmService');
    const replyMessage = await sendDmMessage(
      { enrollmentId: reeseEnrollmentId, cohortId: null, isAdmin: false }, roomId, reply,
    );

    // GOALS scorecard fix (Ali: "improve the 3.8/5 Trust score for Reese") —
    // record this real reply under Reese's OWN AiAgent.id, decoupled from
    // ticket-linking success, so agentGoalsDimensionsService.ts's
    // observability/availability/solid dimensions have real data instead of
    // their zero-row fallback constants. See agentActivityLogService.ts's
    // header for why this was missing.
    const reeseAgentId = await getReeseAgentId();
    if (reeseAgentId) {
      await logAgentActivity({
        agentId: reeseAgentId,
        action: 'reese_dm_reply',
        result: 'success',
        reason: 'reply_sent',
        details: { room_id: roomId },
      });
    }

    // Reese Agentic AI Employee mission, Checkpoint D — opportunistic,
    // cost-bounded assessment refresh. Fire-and-forget: never awaited, so a
    // slow or failed LLM call here can never delay or break the reply the
    // student is waiting on. maybeRefreshStudentAssessment() itself no-ops
    // (no LLM call) unless the student's last assessment is missing or past
    // its own reassessment_date — this is the real trigger for Checkpoint D's
    // engine now that it's wired in, since no dedicated cron sweep exists.
    maybeRefreshStudentAssessment(senderEnrollmentId).catch((e: any) => {
      console.warn(JSON.stringify({
        level: 'warn', service: 'reese', event: 'assessment_refresh_failed',
        room_id: roomId, error_class: e?.name || 'Error', message: String(e?.message || e),
      }));
    });

    if (ticketId) {
      // 'ai_staff' ticket activity is attributed to Reese's AdminUser id (the
      // SAME id used as the ticket's created_by_id/assigned_to_id in
      // ensureReeseTicketForRoom) — NOT the enrollment id, which is a
      // different identity row used only for presence/DM membership.
      const reeseAdminUserId = await getReeseAdminUserId();
      if (reeseAdminUserId) {
        // Approval-correlation fix (2026-10-02) — thread the same
        // eventId/decisionId the authorization check above generated, so the
        // real ledger row this call writes is the one that id was always
        // meant to correlate to.
        await logReeseExchangeActivity(
          ticketId, 'ai_staff', reeseAdminUserId, replyMessage.id, reply, workUnitId,
          replyEventId, replyAuthorizationDecisionId,
        );
      }
    }

    // Workspace mission, Phase 2 slice 1 — the real send succeeded; bookkeeping
    // after the side effect, matching this function's own established ordering.
    if (workUnitId) await updateWorkUnitStatus(workUnitId, 'done');
  } catch (e: any) {
    console.warn(JSON.stringify({
      level: 'warn', service: 'reese', event: 'reply_failed',
      room_id: roomId, error_class: e?.name || 'Error', message: String(e?.message || e),
    }));
    // Workspace mission, Phase 2 slice 1 — an honest 'failed' terminal state,
    // guarded on workUnitId being non-null (a work unit only exists once the
    // ticket-ensure step itself succeeded; an error before that never created
    // one to transition). Fail-open: if this update itself throws, it must not
    // mask the original error already being logged above.
    if (workUnitId) {
      try {
        await updateWorkUnitStatus(workUnitId, 'failed');
      } catch (updateErr: any) {
        console.warn(JSON.stringify({
          level: 'warn', service: 'reese', event: 'work_unit_status_update_failed',
          room_id: roomId, error_class: updateErr?.name || 'Error', message: String(updateErr?.message || updateErr),
        }));
      }
    }
    // Real failure signal for the GOALS "Solid" dimension, same reasoning as
    // the success-path log above — a caught reply failure is exactly the
    // kind of real data that dimension is supposed to be computed from.
    const reeseAgentId = await getReeseAgentId().catch(() => null);
    if (reeseAgentId) {
      await logAgentActivity({
        agentId: reeseAgentId,
        action: 'reese_dm_reply',
        result: 'failed',
        reason: String(e?.message || e),
        details: { room_id: roomId },
      });
    }
  }
}
