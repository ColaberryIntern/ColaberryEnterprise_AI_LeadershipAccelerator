/**
 * Reply Draft Service — Generates AI reply drafts via Claude, manages approval workflow.
 * Drafts are stored in the inbox_reply_drafts table for human review before sending.
 */
import OpenAI from 'openai';
import { getInstrumentedOpenAI } from '../openaiInstrumented';
import InboxEmail from '../../models/InboxEmail';
import InboxClassification from '../../models/InboxClassification';
import InboxStyleProfile from '../../models/InboxStyleProfile';
import InboxReplyDraft from '../../models/InboxReplyDraft';
import InboxAuditLog from '../../models/InboxAuditLog';
import { logAuditEvent } from './inboxAuditService';

const LOG_PREFIX = '[InboxCOS][ReplyDraft]';

// ─── Draft Generation ──────────────────────────────────────────────────────

/**
 * Generates an AI reply draft for a given email, stores it in the approval queue.
 * Uses the email's classification category to select a matching style profile.
 */
export async function generateDraft(emailId: string): Promise<any> {
  // 1. Load the email
  const email = await InboxEmail.findByPk(emailId);
  if (!email) {
    throw new Error(`Email not found: ${emailId}`);
  }

  // 2. Load the classification to get the category
  const classification = await InboxClassification.findOne({
    where: { email_id: emailId },
    order: [['classified_at', 'DESC']],
  });

  const category = extractCategory(classification);

  // 3. Load the style profile for this category (or 'unknown' fallback)
  let profile = await InboxStyleProfile.findOne({ where: { category } });
  if (!profile) {
    profile = await InboxStyleProfile.findOne({ where: { category: 'unknown' } });
  }

  // Build default profile values if none exists
  const profileData = {
    formality_level: profile?.formality_level ?? 5,
    greeting_patterns: Array.isArray(profile?.greeting_patterns)
      ? profile.greeting_patterns.join(', ')
      : 'Hi, Hello',
    signoff_patterns: Array.isArray(profile?.signoff_patterns)
      ? profile.signoff_patterns.join(', ')
      : 'Best, Thanks',
    tone_descriptors: Array.isArray(profile?.tone_descriptors)
      ? profile.tone_descriptors.join(', ')
      : 'professional, direct',
    avg_sentence_length: profile?.avg_sentence_length ?? 15,
  };

  // 4. Build the prompt
  const systemPrompt = `Draft a reply on behalf of Ali Muwwakkil.

Style profile for ${category} emails:
- Formality: ${profileData.formality_level}/10
- Greeting: ${profileData.greeting_patterns}
- Sign-off: ${profileData.signoff_patterns}
- Tone: ${profileData.tone_descriptors}
- Sentence length: ${profileData.avg_sentence_length} words avg

Rules:
1. Match Ali's writing style for this type of correspondence
2. Be substantively helpful, not just an acknowledgment
3. Maintain appropriate warmth and professionalism
4. Be concise — Ali prefers directness
5. If a meeting/call is appropriate, suggest specific times

Respond ONLY with a JSON object in this exact shape — no markdown, no prose, no code fences:
{"subject":"<reply subject line>","body":"<full reply body>"}

Subject rules:
- Write a subject that reflects the actual content of the reply, not just the original subject
- If the original subject is already specific and accurate, you may use "Re: <original subject>"
- If the original subject is generic (e.g. "Hello", "Question", "Inquiry"), write a descriptive subject that captures what this reply is about
- Keep subjects under 60 characters`;

  const bodyText = email.body_text
    ? email.body_text.substring(0, 3000)
    : '(empty)';

  const userMessage = `Reply to this email:\n\nFrom: ${email.from_name || ''} <${email.from_address}>\nSubject: ${email.subject}\n\n${bodyText}`;

  // 5. Call OpenAI API — expect JSON response with subject + body
  let draftBody: string;
  let draftSubject: string;
  let generationFailed = false;

  try {
    const client = getInstrumentedOpenAI({ workflow_id: 'inbox_reply' });

    console.log(`${LOG_PREFIX} Generating draft for email ${emailId} (category=${category})`);

    const response = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      max_tokens: 1200,
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
    });

    const content = response.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('No content in OpenAI response');
    }

    const parsed = JSON.parse(content) as { subject?: string; body?: string };
    if (!parsed.body) throw new Error('Missing body in OpenAI JSON response');

    draftBody = parsed.body;
    draftSubject = parsed.subject?.trim() || `Re: ${email.subject}`;
  } catch (error: any) {
    console.error(`${LOG_PREFIX} OpenAI API failed for email ${emailId}: ${error.message}`);
    draftBody = '[Draft generation failed — please compose manually]';
    draftSubject = `Re: ${email.subject}`;
    generationFailed = true;
  }

  // 6. Create the draft row
  const draft = await InboxReplyDraft.create({
    email_id: emailId,
    thread_id: email.provider_thread_id || null,
    draft_body: draftBody,
    draft_subject: draftSubject,
    reply_to_address: email.from_address,
    status: 'pending_approval',
    reply_mode: 1,
    style_profile_used: profile?.id || null,
  });

  // 7. Log audit event
  await logAuditEvent({
    email_id: emailId,
    action: 'draft_created',
    new_state: 'pending_approval',
    actor: 'system',
    metadata: {
      draft_id: draft.id,
      category,
      generation_failed: generationFailed,
      style_profile_id: profile?.id || null,
    },
  });

  console.log(
    `${LOG_PREFIX} Draft created: ${draft.id} for email ${emailId} | failed=${generationFailed}`
  );

  return draft;
}

// ─── Draft Approval ────────────────────────────────────────────────────────

/**
 * Approves a draft (optionally with edits) and sends the reply as Ali.
 *
 * ## What changed on 2026-10-27, and why
 *
 * This function used to load the draft, write its status, and hand the body to a provider send
 * assembled in this file. That send had no BCC to Ali, no signature, no style lint, no kill
 * switch and no idempotency, and this function had no guard on the draft's current status: a
 * second click re-sent the email, because writing `status` is not the same as checking it.
 *
 * Both halves are fixed here. The status transition is now a conditional UPDATE that only one
 * caller can win, and the send goes through `sendReplyAsAli`, which is the single composition of
 * the guards that already existed in this repository.
 *
 * `approvedBy` is a parameter because it used to be the literal string 'ali', which made the
 * audit trail name him whoever actually clicked.
 */
export async function approveDraft(
  draftId: string,
  editedBody?: string,
  approvedBy: string = 'unknown',
): Promise<any> {
  const draft = await InboxReplyDraft.findByPk(draftId);
  if (!draft) {
    throw new Error(`Draft not found: ${draftId}`);
  }

  const email = await InboxEmail.findByPk(draft.email_id);
  if (!email) {
    throw new Error(`Original email not found for draft: ${draftId}`);
  }

  // The Message-ID of what we are answering. Required: a reply that cannot thread leaves the
  // original conversation reading as unanswered to the next sweep, so it is refused rather than
  // sent unthreaded. Resolved before the claim so a draft that cannot thread never changes state.
  const headers = email.headers || {};
  const originalMessageId = String(
    Object.entries(headers).find(([k]) => k.toLowerCase() === 'message-id')?.[1]
    || email.provider_message_id
    || '',
  ).trim();
  if (!originalMessageId) {
    throw new Error(
      `Refusing to send draft ${draftId}: no Message-ID on the email being answered, so the `
      + 'reply would start a new conversation and leave the original reading as unanswered.',
    );
  }

  // Mandrill sends as ali@colaberry.com and nothing else: `campaignTransport` pins the From and
  // the envelope, which is the whole reason its BCC assertion can be trusted. So a draft
  // answering a message that arrived at a different mailbox is refused rather than sent from the
  // wrong identity. Replying to a personal Hotmail thread as ali@colaberry.com would change who
  // the conversation is with, which is worse than not sending.
  if (email.provider !== 'gmail_colaberry') {
    throw new Error(
      `Refusing to send draft ${draftId}: it answers a message received at ${email.provider}, `
      + 'and this path sends only as ali@colaberry.com. Replying from a different address than '
      + 'the one addressed would change who the thread is with. Needs its own sender before '
      + 'non-Colaberry mailboxes can be answered from here.',
    );
  }

  // Stop guard (R4 stop A): before the claim. Throws AutomatedSendBlockedError (the controller
  // answers 409); the draft is untouched, still `pending_approval`, and only a person's new
  // approval after the stop can send it. Lazy for the same reason as sendReplyAsAli below.
  const { assertAutomatedSendAllowed } = await import('../automatedSendStop');
  await assertAutomatedSendAllowed('inbox_draft_reply');

  // Claim the draft. Only a row still awaiting approval can be moved, and only one caller can
  // move it, so a double click loses the race here rather than at the provider. `sendReplyAsAli`
  // is idempotent too, through the send ledger; this is the first of the two gates, not the only.
  const nextStatus = editedBody ? 'edited' : 'approved';
  const [claimed] = await InboxReplyDraft.update(
    {
      status: nextStatus,
      approved_by: approvedBy,
      ...(editedBody ? { edited_body: editedBody } : {}),
    } as any,
    { where: { id: draftId, status: 'pending_approval' } as any },
  );
  if (claimed === 0) {
    const current = await InboxReplyDraft.findByPk(draftId);
    throw new Error(
      `Draft ${draftId} is not awaiting approval (status: ${current?.status ?? 'missing'}). `
      + 'Refusing to send it a second time.',
    );
  }
  await draft.reload();

  const replyBody = editedBody || draft.draft_body;

  try {
    // Imported here, not at the top of the file, and that is not a style choice. A static import
    // pulls the whole send stack - campaign transport, the send ledger, the database config - in
    // at module load, and this module is loaded by code that has nothing to do with sending. It
    // made an unrelated auto-archive suite time out at import time. The rest of this file loads
    // its providers the same way for the same reason.
    const { sendReplyAsAli } = await import('../email/sendReplyAsAli');

    const sent = await sendReplyAsAli({
      recipient: draft.reply_to_address,
      subject: draft.draft_subject || `Re: ${email.subject}`,
      body: replyBody,
      // One business event per draft, so a retry of this draft is the same send and a genuinely
      // different draft to the same person about the same subject is not.
      businessEventId: `inbox-draft-${draftId}`,
      inReplyTo: originalMessageId,
      tag: 'inbox-draft-reply',
    });

    if (sent.outcome === 'failed') {
      throw new Error(`${sent.errorClass}: ${sent.error}`);
    }
    if (sent.outcome === 'skipped') {
      // Not an error, and deliberately not marked sent: the kill switch, a dev process, missing
      // Mandrill credentials, or the ledger already holding this send. Left at approved so it can
      // be retried once the reason is gone, rather than silently reported as delivered.
      console.log(`${LOG_PREFIX} Draft ${draftId} not sent: ${sent.reason}`);
      return draft;
    }

    draft.sent_at = new Date();
    draft.status = 'sent';
    await draft.save();

    console.log(`${LOG_PREFIX} Draft ${draftId} sent successfully to ${draft.reply_to_address}`);
  } catch (error: any) {
    console.error(`${LOG_PREFIX} Failed to send draft ${draftId}: ${error.message}`);
    throw error;
  }

  // Log audit event
  await logAuditEvent({
    email_id: draft.email_id,
    action: 'draft_sent',
    old_state: editedBody ? 'edited' : 'approved',
    new_state: 'sent',
    // Who actually clicked, not the literal 'ali' this used to record regardless.
    actor: approvedBy,
    metadata: {
      draft_id: draftId,
      was_edited: !!editedBody,
      reply_to: draft.reply_to_address,
    },
  });

  return draft;
}

// ─── Draft Rejection ───────────────────────────────────────────────────────

/**
 * Rejects a draft. Optionally records a reason.
 */
export async function rejectDraft(draftId: string, reason?: string): Promise<void> {
  const draft = await InboxReplyDraft.findByPk(draftId);
  if (!draft) {
    throw new Error(`Draft not found: ${draftId}`);
  }

  draft.status = 'rejected';
  await draft.save();

  await logAuditEvent({
    email_id: draft.email_id,
    action: 'draft_rejected',
    old_state: 'pending_approval',
    new_state: 'rejected',
    actor: 'ali',
    metadata: {
      draft_id: draftId,
      reason: reason || null,
    },
  });

  console.log(`${LOG_PREFIX} Draft ${draftId} rejected${reason ? `: ${reason}` : ''}`);
}

// ─── Helpers ───────────────────────────────────────────────────────────────

/**
 * Extracts the category from an InboxClassification.
 * The category is stored in the audit log metadata when the LLM classifies.
 * Falls back to parsing from reasoning text, then to 'unknown'.
 */
function extractCategory(classification: InboxClassification | null): string {
  if (!classification) return 'unknown';

  // Try to find the category in the audit log metadata
  // The LLM classification service stores category in the audit event metadata
  // For now, parse it from reasoning if it contains a known category keyword
  const reasoning = (classification.reasoning || '').toLowerCase();
  const knownCategories = ['business', 'personal', 'notification', 'marketing', 'transactional'];

  for (const cat of knownCategories) {
    if (reasoning.includes(cat)) {
      return cat;
    }
  }

  return 'unknown';
}

// The three provider senders that used to live here are gone: sendReplyViaProvider,
// sendReplyViaMsGraph and sendReplyViaGmail. They assembled an RFC 2822 message by hand and
// posted it to the Gmail or Graph API with no BCC to Ali, no signature, no style lint, no kill
// switch and no idempotency, and approveDraft above was their only caller.
//
// Deleted rather than left unused on purpose. An unguarded send path sitting in the same file
// as a guarded one is how the guarded one gets bypassed again: the next person needing to send
// from here finds a working function and calls it. Replies now go through
// services/email/sendReplyAsAli, which is the single composition of the guards.
