import crypto from 'crypto';
import OpenAI from 'openai';
import { getInstrumentedOpenAI } from '../openaiInstrumented';
import RoomMembership from '../../models/RoomMembership';
import RoomMessage from '../../models/RoomMessage';
import { getDaraEnrollmentId, getDaraAdminUserId, getDaraAgentId, isDaraEnabled, DARA_AGENT_NAME, DARA_RISK_TIER } from './daraIdentitySeed';
import { buildDaraSystemPrompt, buildDaraStaffSystemPrompt } from './daraSystemPrompt';
import { DARA_STAFF_TOOLS, isDaraStaffTool, executeDaraStaffTool } from './daraStaffTools';
import { canReachAgent } from '../campus/agentPlaces';
import { ensureDaraTicketForRoom, logDaraExchangeActivity } from './daraTicketLinkService';
import { logAgentActivity } from '../agentBlueprint/agentActivityLogService';
import { agentHasTool } from '../agents/tools/agentToolRegistry';
import { readAttachments, attachmentInstruction } from '../agents/tools/readAttachmentsTool';
import type { AttachmentRef } from '../agents/tools/types';
import { executeDaraTool, DARA_TOOLS } from './daraTools';
import { authorizeTicketDispatch } from '../workLedger/agentActionAuthorizationBridge';
import { readAutomatedSendStop } from '../automatedSendStop';
import { logAutomatedSendHeld } from '../automatedSendHeldLog';

// Dara v2 Phase 3 — the ONLY place a Dara-authored student DM message is ever
// produced. Reactive, guarded, never proactive — mirrors reeseReplyService.ts
// exactly for the same structural reasons:
//   1. Fires ONLY from dmService.ts's sendDmMessage(), i.e. only in direct
//      response to a real inbound RoomMessage that was just persisted.
//   2. Loop guard: if the SENDER of that inbound message is Dara's own
//      identity, this immediately no-ops — Dara's own messages can never
//      retrigger a reply. Structurally impossible, not just policy.
//   3. Scope guard: if Dara is not a member of the room, this no-ops — no
//      cost, no LLM call, for any conversation that isn't actually with Dara.
//   4. There is no scheduler, cron, or risk-signal call site anywhere that
//      calls this module — Dara has no autonomous/proactive outreach in this
//      release (charter Boundaries §1, unchanged by the v2 mission for this
//      surface).

let _openai: OpenAI | null = null;
async function getOpenAI(): Promise<OpenAI> {
  if (!_openai) {
    const agentId = await getDaraAgentId();
    _openai = getInstrumentedOpenAI({ workflow_id: 'dara', agent_id: agentId ?? undefined });
  }
  return _openai;
}
const MODEL = process.env.AI_MODEL || 'gpt-4o-mini';
const HISTORY_LIMIT = 20;

// Real production incident (2026-09-17, Ali live-testing): a real completion
// call failed with "404 status code (no body)" — the shape of a transient
// network/edge blip, not a deterministic bug (the prior call, same model,
// same client, 21 seconds earlier, succeeded). One bounded retry (never
// unbounded, per root CLAUDE.md's Stall Detection) turns a good fraction of
// these into a real answer instead of silence.
const COMPLETION_RETRY_DELAY_MS = 800;

async function createCompletionWithRetry(
  openai: OpenAI,
  params: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
): Promise<OpenAI.Chat.ChatCompletion> {
  try {
    return await openai.chat.completions.create(params);
  } catch (e: any) {
    console.warn(JSON.stringify({
      level: 'warn', service: 'dara', event: 'completion_failed_retrying',
      error_class: e?.name || 'Error', message: String(e?.message || e),
    }));
    await new Promise((resolve) => setTimeout(resolve, COMPLETION_RETRY_DELAY_MS));
    return openai.chat.completions.create(params);
  }
}

// The one honest, deterministic (never LLM-generated — if the LLM itself is
// what's failing, it can't be asked to produce this) fallback the student
// ever sees. "Never off-ledger" for a reply pipeline means never leaving a
// student with pure silence after a real failure, the same way it means
// never skipping a handoff ticket.
const REPLY_FAILURE_FALLBACK_MESSAGE =
  "Sorry — I ran into a technical issue and couldn't process that. Please try asking again in a moment.";

/**
 * Attachment refs persisted on a message by postMessage. Defensive about the
 * shape because `metadata` is a free-form JSONB column — a malformed entry is
 * skipped, never allowed to throw inside the reply path. Byte-for-byte the
 * same helper as reeseReplyService.ts's (kept local rather than shared, same
 * posture as the rest of this file's deliberate mirroring).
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
 * Dara's reply (if this is actually a Dara DM and the sender isn't Dara) and
 * posts it back through the identical sendDmMessage() path a human uses.
 * Never throws — a reply-generation failure must never break the student's
 * own send request.
 */
export async function maybeTriggerDaraReply(roomId: string, senderEnrollmentId: string): Promise<void> {
  try {
    // T12 completion (2026-10-02) — the parent AiAgent row's own `enabled`
    // flag previously stopped nothing here: an admin disabling Dara in
    // Admin > Agents had no effect on this path. Checked before any
    // DB/network work beyond the flag read itself, same position as
    // Reese's own equivalent check (reeseReplyService.ts).
    if (!(await isDaraEnabled())) return;

    const daraEnrollmentId = await getDaraEnrollmentId();
    if (!daraEnrollmentId) return; // identity not seeded yet — nothing to reply as

    // Loop guard — MUST be checked before anything else touches the network
    // or the DB beyond the id lookup above.
    if (senderEnrollmentId === daraEnrollmentId) return;

    const daraMembership = await RoomMembership.findOne({
      where: { room_id: roomId, enrollment_id: daraEnrollmentId, access_state: 'active' },
    });
    if (!daraMembership) return; // not a conversation with Dara — no-op

    // Stop guard (X2 stop A): before the ticket, the model call and the send. The
    // student's own message is already posted; Dara just does not answer while
    // automated contact is stopped, and nothing answers it automatically later.
    const stopA = await readAutomatedSendStop('dara_reply');
    if (stopA.stopped) {
      logAutomatedSendHeld('dara_reply', 'A', stopA.cause, { room_id: roomId });
      return;
    }

    const recent = await RoomMessage.findAll({
      where: { room_id: roomId, deleted_at: null },
      order: [['created_at', 'DESC']],
      limit: HISTORY_LIMIT,
    });
    const triggeringMessage = recent[0]; // newest = the message that just fired this hook
    const ordered = recent.slice().reverse();

    // ProofDesk linkage — every conversation with Dara is backed by a real
    // ticket. Idempotent (see daraTicketLinkService.ts's header comment).
    let ticketId: string | null = null;
    if (triggeringMessage) {
      try {
        const ticket = await ensureDaraTicketForRoom(roomId, senderEnrollmentId, triggeringMessage.content);
        ticketId = ticket.id;
        await logDaraExchangeActivity(
          ticketId, 'human', senderEnrollmentId, triggeringMessage.id, triggeringMessage.content,
        );
      } catch (e: any) {
        console.warn(JSON.stringify({
          level: 'warn', service: 'dara', event: 'ticket_ensure_failed',
          room_id: roomId, error_class: e?.name || 'Error', message: String(e?.message || e),
        }));
      }
    }

    // read_attachments — same pattern as Reese: read off the STORED
    // triggering message (already owner-verified by postMessage), scoped to
    // the sender.
    const attachRefs = triggeringMessage && agentHasTool('dara', 'read_attachments')
      ? attachmentRefsOf(triggeringMessage)
      : [];
    let attach: Awaited<ReturnType<typeof readAttachments>> = { parts: [], skipped: [], attached: 0 };
    if (attachRefs.length) {
      try {
        attach = await readAttachments(senderEnrollmentId, attachRefs);
      } catch (e: any) {
        console.warn(JSON.stringify({
          level: 'warn', service: 'dara', event: 'read_attachments_failed',
          room_id: roomId, error_class: e?.name || 'Error', message: String(e?.message || e),
        }));
      }
    }

    const instruction = attachmentInstruction(attach);
    // C88: a sender whose badge opens Dara's floor (the C87 gate's own predicate, fail closed) is staff and gets Dara
    // upstairs: the staff persona and the read-only monitoring tools. Anyone else keeps the student persona, which the
    // gate already stops at send; a failed lookup lands here too, never on the staff tools.
    const staff = await canReachAgent(senderEnrollmentId, 'dara');
    const systemPrompt = staff
      ? await buildDaraStaffSystemPrompt(senderEnrollmentId)
      : await buildDaraSystemPrompt(senderEnrollmentId);
    const chatMessages: OpenAI.Chat.ChatCompletionMessageParam[] = [
      { role: 'system', content: instruction ? `${systemPrompt}\n\n${instruction}` : systemPrompt },
      ...ordered.map((m, i) => {
        const role = (m.enrollment_id === daraEnrollmentId ? 'assistant' : 'user') as 'assistant' | 'user';
        const isTrigger = i === ordered.length - 1 && role === 'user';
        if (!isTrigger || !attach.parts.length) return { role, content: m.content };
        return { role, content: [{ type: 'text' as const, text: m.content }, ...attach.parts] } as OpenAI.Chat.ChatCompletionMessageParam;
      }),
    ];

    const openai = await getOpenAI();
    const completionModel = attach.parts.length ? (process.env.DARA_VISION_MODEL || 'gpt-4o') : MODEL;
    let completion = await createCompletionWithRetry(openai, {
      model: completionModel,
      messages: chatMessages,
      temperature: 0.7,
      max_tokens: 500,
      tools: staff ? DARA_STAFF_TOOLS : DARA_TOOLS,
      tool_choice: 'auto',
    });

    // At most one tool round: the model may call escalate_to_human once, then
    // MUST answer — no further tool offers on the follow-up call, so a model
    // that keeps requesting tools can never loop the reply pipeline
    // indefinitely (same structural cap as Reese's Checkpoint E tools).
    const requestedToolCalls = completion.choices[0]?.message?.tool_calls;
    if (requestedToolCalls && requestedToolCalls.length > 0) {
      chatMessages.push(completion.choices[0].message as OpenAI.Chat.ChatCompletionMessageParam);
      const daraAdminUserId = await getDaraAdminUserId();
      for (const call of requestedToolCalls) {
        if (call.type !== 'function') continue;
        let args: { reason?: string; cohort?: unknown } = {};
        try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* malformed args -> empty, tool degrades gracefully */ }
        // C88: a staff tool runs only in a staff conversation; a student conversation never reaches it, whatever the
        // model asks for (executeDaraTool answers an unknown name with an error payload).
        const result = staff && isDaraStaffTool(call.function.name)
          ? await executeDaraStaffTool(call.function.name, args)
          : await executeDaraTool(call.function.name, args, {
          ticketId,
          daraAdminUserId,
          studentEnrollmentId: senderEnrollmentId,
          triggeringMessageId: triggeringMessage?.id ?? null,
        });
        chatMessages.push({ role: 'tool', tool_call_id: call.id, content: result });
      }
      completion = await createCompletionWithRetry(openai, {
        model: completionModel,
        messages: chatMessages,
        temperature: 0.7,
        max_tokens: 500,
      });
    }

    const reply = completion.choices[0]?.message?.content?.trim();
    if (!reply) return;

    // T12 completion (2026-10-02) — this function's FIRST authorization call
    // ever (mirrors reeseReplyService.ts's exact "gate ahead of the action"
    // ordering: evaluated after the reply is generated, before the real
    // send). Only when a real ticketId exists — a missing ticketId (ticket-
    // linking already failed and was swallowed above) skips this call and
    // sends exactly as today, the same deliberate "a ticket-layer problem
    // never blocks the reply" posture this file already has (see the
    // existing "ProofDesk linkage boundary" test).
    // Approval-correlation fix (2026-10-02) — lifted out of the authorization
    // call below so the SAME id can also be threaded into the ledger write
    // for Dara's own reply further down.
    const replyEventId = crypto.randomUUID();
    let replyAuthorizationDecisionId: string | null | undefined;

    if (ticketId) {
      const authResult = await authorizeTicketDispatch({
        eventId: replyEventId,
        ticketId,
        agentName: DARA_AGENT_NAME,
        action: 'dara_dm_reply',
        riskTier: DARA_RISK_TIER,
        preparedAction: { roomId, content: reply },
      });
      replyAuthorizationDecisionId = authResult.decisionId;

      // allowed is the real, mode-aware signal (unconditionally true in
      // shadow mode). A held reply returns here, before the real send — an
      // honest hold, not a silent drop: the student's message was received,
      // Dara's reply is just not released yet.
      if (!authResult.allowed) {
        console.warn(JSON.stringify({
          level: 'warn', service: 'dara', event: 'reply_held_for_approval',
          room_id: roomId, ticket_id: ticketId, reason: authResult.reason,
        }));
        return;
      }
    }

    // Stop guard (X2 stop B): immediately before the send. A block RETURNS (never
    // throws), so the failure fallback DM in the catch below cannot run for it.
    const stopB = await readAutomatedSendStop('dara_reply');
    if (stopB.stopped) {
      logAutomatedSendHeld('dara_reply', 'B', stopB.cause, { room_id: roomId, ticket_id: ticketId });
      return;
    }

    // Dynamic import breaks the dmService.ts <-> daraReplyService.ts circular
    // dependency, same convention reeseReplyService.ts uses.
    const { sendDmMessage } = await import('../communityRooms/dmService');
    const replyMessage = await sendDmMessage(
      { enrollmentId: daraEnrollmentId, cohortId: null, isAdmin: false }, roomId, reply,
    );

    // Real activity logging under Dara's OWN AiAgent.id — same GOALS-score
    // fix reasoning as Reese's, decoupled from ticket-linking success.
    const daraAgentId = await getDaraAgentId();
    if (daraAgentId) {
      await logAgentActivity({
        agentId: daraAgentId,
        action: 'dara_dm_reply',
        result: 'success',
        reason: 'reply_sent',
        details: { room_id: roomId },
      });
    }

    if (ticketId) {
      const daraAdminUserId = await getDaraAdminUserId();
      if (daraAdminUserId) {
        // Approval-correlation fix (2026-10-02) — thread the same
        // eventId/decisionId the authorization check above generated.
        await logDaraExchangeActivity(
          ticketId, 'ai_staff', daraAdminUserId, replyMessage.id, reply,
          replyEventId, replyAuthorizationDecisionId,
        );
      }
    }
  } catch (e: any) {
    console.warn(JSON.stringify({
      level: 'warn', service: 'dara', event: 'reply_failed',
      room_id: roomId, error_class: e?.name || 'Error', message: String(e?.message || e),
    }));
    const daraAgentId = await getDaraAgentId().catch(() => null);
    if (daraAgentId) {
      await logAgentActivity({
        agentId: daraAgentId,
        action: 'dara_dm_reply',
        result: 'failed',
        reason: String(e?.message || e),
        details: { room_id: roomId },
      });
    }

    // Real incident, 2026-09-17: a caught failure here used to leave the
    // student staring at pure silence forever (no error, no fallback —
    // sendDmMessage's own HTTP response already looked like a clean success
    // by the time this ran). Best-effort, deterministic, never LLM-generated
    // — if the LLM is what just failed, it can't be trusted to produce this.
    // Its own send re-triggers maybeTriggerDaraReply recursively, same as
    // every real reply; the loop guard at the top of this function (sender
    // === Dara's own id) makes that a structural no-op, not a real risk.
    try {
      const daraEnrollmentId = await getDaraEnrollmentId();
      // The fallback is an automated DM too: it never goes out while stopped.
      const fallbackStop = await readAutomatedSendStop('dara_reply_fallback');
      if (fallbackStop.stopped) {
        logAutomatedSendHeld('dara_reply_fallback', 'B', fallbackStop.cause, { room_id: roomId });
      } else if (daraEnrollmentId) {
        const { sendDmMessage } = await import('../communityRooms/dmService');
        await sendDmMessage(
          { enrollmentId: daraEnrollmentId, cohortId: null, isAdmin: false }, roomId, REPLY_FAILURE_FALLBACK_MESSAGE,
        );
      }
    } catch (fallbackError: any) {
      console.warn(JSON.stringify({
        level: 'warn', service: 'dara', event: 'reply_failure_fallback_also_failed',
        room_id: roomId, error_class: fallbackError?.name || 'Error', message: String(fallbackError?.message || fallbackError),
      }));
    }
  }
}
