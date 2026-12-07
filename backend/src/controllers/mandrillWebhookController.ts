import { Request, Response } from 'express';
import crypto from 'crypto';
import { recordWebhookOutcome } from '../services/interactionService';
import { env } from '../config/env';
import type { OutcomeType } from '../models/InteractionOutcome';
import { Lead, InteractionOutcome, CampaignLead, CampaignSimulation, CampaignSimulationStep, CommunicationLog } from '../models';
import { logActivity } from '../services/activityService';
import { logCommunication } from '../services/communicationLogService';
import { respondAsLead } from '../services/testing/campaignSimulator';
import { processOptOut } from '../services/unsubscribeEnforcementService';
// From the PURE module, not the service: the service imports models, and suites
// that mock it list only the side-effecting functions they care about. Importing
// the detector from there left it undefined in five of them.
import {
  detectInboxUnsubscribeIntent,
  topReplyText,
} from '../services/unsubscribe/inboxUnsubscribeIntent';
import ScheduledEmail from '../models/ScheduledEmail';
import { handleTicketReplyEmail } from '../services/workforce/ticketReplyService';
import { resolveExplorerReplyRouting } from '../services/explorerGrowth/explorerInboundRouter';
import { recordReplyClassification } from '../services/growthJourney/replyClassificationHook';
import { recordReplyHandoff } from '../services/growthJourney/replyHandoffHook';
import { redactForLogs } from '../utils/piiRedaction';
import { sendInboundAutoReply } from '../services/inbound/inboundAutoReply';
import { agentStampFor, defaultRouterDeps, draftForAgentAddressedLead, routeUnknownSenderToAgent } from '../services/inbound/agentRecipientRouter';
import { mirrorToGhlInBackground } from '../services/ghlMirrorService';
import { recordFollowUpEngagement } from '../services/placement/followUpTracking';

/** Map Mandrill event types to our outcome types */
function mapMandrillEvent(eventType: string): OutcomeType | null {
  switch (eventType) {
    case 'send':
      return null; // Already tracked at send time
    case 'open':
      return 'opened';
    case 'click':
      return 'clicked';
    case 'hard_bounce':
    case 'soft_bounce':
      return 'bounced';
    case 'spam':
    case 'unsub':
      return 'unsubscribed';
    case 'reject':
      return 'bounced';
    default:
      return null;
  }
}

/** Verify Mandrill webhook signature */
function verifyMandrillSignature(
  webhookKey: string,
  url: string,
  params: Record<string, string>,
  expectedSignature: string,
): boolean {
  if (!webhookKey) return true; // Skip verification if no key configured

  // Mandrill signs: webhook_url + sorted keys + values
  let signedData = url;
  const keys = Object.keys(params).sort();
  for (const key of keys) {
    signedData += key + params[key];
  }

  const hash = crypto
    .createHmac('sha1', webhookKey)
    .update(signedData)
    .digest('base64');

  // Constant-time comparison — a plain === leaks timing information proportional to how
  // many leading bytes match, a real (if narrow) side channel for a signature check.
  const hashBuf = Buffer.from(hash);
  const expectedBuf = Buffer.from(expectedSignature || '');
  if (hashBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(hashBuf, expectedBuf);
}

/** Handle Mandrill webhook events (open, click, bounce, unsub) */
export async function handleMandrillWebhook(req: Request, res: Response): Promise<void> {
  try {
    // Mandrill sends events as form-encoded: mandrill_events=<JSON array>
    const rawEvents = req.body?.mandrill_events;
    if (!rawEvents) {
      // Mandrill sends a HEAD request to verify the webhook URL
      res.status(200).send('OK');
      return;
    }

    let events: any[];
    try {
      events = JSON.parse(rawEvents);
    } catch {
      console.error('[MandrillWebhook] Failed to parse mandrill_events');
      res.status(400).json({ error: 'Invalid event data' });
      return;
    }

    // Signature verification — REJECT on mismatch when a webhook key is configured.
    // (Inbound Mandrill events can trigger AI voice calls / automation, so a forged
    // payload is an action-injection risk — accepting unsigned events is unsafe.)
    // To avoid false rejections behind a proxy that rewrites Host/URL, set the exact
    // public URL via MANDRILL_WEBHOOK_URL so the signed-data reconstruction is stable.
    const webhookKey = env.mandrillWebhookKey || '';
    if (webhookKey) {
      const signature = req.headers['x-mandrill-signature'] as string || '';
      const webhookUrl = env.mandrillWebhookUrl || `${req.protocol}://${req.get('host')}${req.originalUrl}`;
      const isValid = verifyMandrillSignature(webhookKey, webhookUrl, req.body, signature);
      if (!isValid) {
        console.warn(
          `[MandrillWebhook] Signature mismatch — rejecting. url: ${webhookUrl}. ` +
          `If this is a false rejection behind a proxy, set MANDRILL_WEBHOOK_URL to the exact public webhook URL.`
        );
        res.status(401).json({ error: 'Invalid webhook signature' });
        return;
      }
    }

    let processed = 0;
    let skipped = 0;

    // Log event type distribution for debugging
    const eventTypeCounts: Record<string, number> = {};
    for (const e of events) { eventTypeCounts[e.event] = (eventTypeCounts[e.event] || 0) + 1; }
    console.log(`[MandrillWebhook] Event types received: ${JSON.stringify(eventTypeCounts)}`);

    for (const event of events) {
      const outcome = mapMandrillEvent(event.event);
      if (!outcome) {
        skipped++;
        continue;
      }

      // Extract scheduled_email_id from metadata (we embed it via X-MC-Metadata header)
      const metadata = event.msg?.metadata || {};
      const scheduledEmailId = metadata.scheduled_email_id;

      if (!scheduledEmailId) {
        // Log what we're skipping for debugging
        if (event.event === 'open' || event.event === 'click') {
          await recordFollowUpEngagement(event); // CP10.3: an employer follow-up's open or click (never throws; ignores other mail)
          console.log(`[MandrillWebhook] Skipping ${event.event} for ${redactForLogs(event.msg?.email) || 'unknown'} — no scheduled_email_id in metadata: ${JSON.stringify(event.msg?.metadata || {})}`);
        }
        skipped++;
        continue;
      }

      // Ecosystem context, restored from the metadata the scheduler attached at send.
      //
      // Read defensively and stored alongside the existing fields rather than replacing
      // them: messages sent before the scheduler started attaching these keys are still
      // in flight and still generating opens and clicks weeks later. Those events carry
      // only the old metadata shape and must keep resolving exactly as they do today,
      // so absence is normal and never an error.
      //
      // Without this a delivery event is a bare message id, and there is no way to
      // report open or bounce rates per brand, which is half of what per-brand sending
      // is for.
      const tenantId = typeof metadata.tenant_id === 'string' ? metadata.tenant_id : null;
      const brandId = typeof metadata.brand_id === 'string' ? metadata.brand_id : null;
      const senderProfileId =
        typeof metadata.sender_profile_id === 'string' ? metadata.sender_profile_id : null;

      await recordWebhookOutcome(scheduledEmailId, outcome, {
        mandrill_event: event.event,
        mandrill_ts: event.ts,
        ip: event.ip,
        user_agent: event.user_agent,
        url: event.url, // For click events
        ...(tenantId ? { tenant_id: tenantId } : {}),
        ...(brandId ? { brand_id: brandId } : {}),
        ...(senderProfileId ? { sender_profile_id: senderProfileId } : {}),
      });

      // D2 FIX — suppress a hard-bounced address globally.
      //
      // Before this, a hard bounce wrote an InteractionOutcome and nothing else.
      // checkLeadSendable (communicationSafetyService.ts:106) blocks on
      // Lead.status IN ('unsubscribed','dnd','bounced'), but NOTHING in the
      // codebase ever wrote 'bounced' — so that branch was unreachable and a
      // hard-bounced address stayed globally sendable. campaignLifecycleService
      // exits the lead from the campaign it bounced on, which meant re-enrolling
      // them anywhere else resumed mail to a dead address. That is a real
      // deliverability and reputation problem, not a tidiness one.
      //
      // hard_bounce and reject only. A reject means the address is on the
      // provider's suppression list, which is at least as permanent as a hard
      // bounce. soft_bounce is deliberately excluded — it is transient (full
      // mailbox, temporary server issue) and suppressing on it would silently
      // discard recoverable recipients.
      if (event.event === 'hard_bounce' || event.event === 'reject') {
        try {
          const scheduledEmail = await ScheduledEmail.findByPk(scheduledEmailId, {
            attributes: ['id', 'lead_id'],
          });
          if (scheduledEmail) {
            const lead = await Lead.findByPk(scheduledEmail.lead_id, {
              attributes: ['id', 'status'],
            });
            // Never downgrade a stronger, user-expressed suppression. An
            // unsubscribe or DND is a decision the person made; 'bounced' is a
            // mechanical fact, and overwriting the former with the latter would
            // lose the reason we must never contact them again.
            if (lead && lead.status !== 'unsubscribed' && lead.status !== 'dnd') {
              await Lead.update({ status: 'bounced' }, { where: { id: lead.id } });
              console.log(
                `[MandrillWebhook] Lead ${lead.id} marked bounced via ${event.event}`,
              );
            }
          }
        } catch (bounceErr: any) {
          // Never fail the webhook over this — Mandrill retries on non-200 and a
          // retry storm is worse than a delayed suppression.
          console.warn('[MandrillWebhook] Bounce suppression failed:', bounceErr.message);
        }
      }

      // Process opt-out for unsub/spam events
      if (outcome === 'unsubscribed') {
        try {
          const scheduledEmail = await ScheduledEmail.findByPk(scheduledEmailId, { attributes: ['id', 'lead_id', 'campaign_id'] });
          if (scheduledEmail) {
            const source = event.event === 'spam' ? 'mandrill_spam' : 'mandrill_unsub';
            await processOptOut(scheduledEmail.lead_id, 'email', `Mandrill ${event.event} event`, source);
            console.log(`[MandrillWebhook] Processed opt-out for lead ${scheduledEmail.lead_id} via ${source}`);
          }
        } catch (optOutErr: any) {
          console.warn(`[MandrillWebhook] Opt-out processing failed:`, optOutErr.message);
        }
      }

      processed++;
    }

    console.log(`[MandrillWebhook] Processed ${processed} events, skipped ${skipped}`);
    res.status(200).json({ processed, skipped });
  } catch (error: any) {
    console.error('[MandrillWebhook] Error:', error.message);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
}

/** Handle Mandrill HEAD request for URL verification */
export async function handleMandrillWebhookHead(_req: Request, res: Response): Promise<void> {
  res.status(200).send('OK');
}

/** Handle Mandrill inbound email replies */
export async function handleMandrillInbound(req: Request, res: Response): Promise<void> {
  try {
    const rawEvents = req.body?.mandrill_events;
    if (!rawEvents) {
      res.status(200).send('OK');
      return;
    }

    let events: any[];
    try {
      events = JSON.parse(rawEvents);
    } catch {
      console.error('[MandrillInbound] Failed to parse mandrill_events');
      res.status(400).json({ error: 'Invalid event data' });
      return;
    }

    // Signature verification — REJECT the whole request on mismatch when a webhook key is
    // configured, matching the outbound handler's convention (handleMandrillWebhook above).
    // Previously this only rejected the ticket-<id>@ reply path; the Lead-reply path below —
    // which can trigger an AI-generated auto-reply send, an auto-unsubscribe, and a voice
    // call to Ali — accepted unverified inbound events. The Mandrill URL-verification
    // HEAD/ping (no `mandrill_events` body) already short-circuits above this point, so
    // promoting to a full-request reject doesn't reintroduce the false-positive that
    // originally motivated scoping enforcement down to just the ticket path.
    // NOTE: env.mandrillWebhookUrl is hardcoded in production to the OUTBOUND tracking-events
    // URL (.../api/webhook/mandrill) — reusing it here would make every real inbound
    // signature fail, since Mandrill signs against the exact URL it posted to. Derive this
    // route's own URL instead (append '/inbound' to the outbound base when the override is
    // set; otherwise reconstruct per-request exactly like the outbound handler's fallback).
    // OH1h: the inbound webhook has its own signing key (MANDRILL_INBOUND_WEBHOOK_KEY); the
    // outbound tracking key is only the fallback when the inbound one is not configured.
    const webhookKey = env.mandrillInboundWebhookKey || env.mandrillWebhookKey || '';
    if (webhookKey) {
      const signature = req.headers['x-mandrill-signature'] as string || '';
      const inboundWebhookUrl = env.mandrillWebhookUrl
        ? `${env.mandrillWebhookUrl}/inbound`
        : `${req.protocol}://${req.get('host')}${req.originalUrl}`;
      const isValid = verifyMandrillSignature(webhookKey, inboundWebhookUrl, req.body, signature);
      if (!isValid) {
        console.warn(
          `[MandrillInbound] Signature mismatch — rejecting. url: ${inboundWebhookUrl}. ` +
          `If this is a false rejection behind a proxy, verify MANDRILL_WEBHOOK_URL matches the exact public inbound URL.`
        );
        res.status(401).json({ error: 'Invalid webhook signature' });
        return;
      }
    } else {
      // No webhook key configured — auth degrades to sender-email (+ reply-token on the
      // ticket path) only. Loud on purpose: production is confirmed to have the key set, so
      // this firing there means the config regressed, not routine dev behavior.
      console.warn('[MandrillInbound] MANDRILL_WEBHOOK_KEY not configured — inbound signature verification is disabled');
    }

    let processed = 0;
    let skipped = 0;

    for (const event of events) {
      if (event.event !== 'inbound') {
        skipped++;
        continue;
      }

      const msg = event.msg;
      if (!msg) { skipped++; continue; }

      const fromEmail = msg.from_email;
      const subject = msg.subject || '(no subject)';
      const body = msg.text || msg.html || '';

      if (!fromEmail) { skipped++; continue; }

      console.log(`[MandrillInbound] Email reply from ${fromEmail}: ${subject}`);

      // AI Workforce ticket-approval replies: routed via a ticket-<id>-<token>@ subaddress
      // on the Mandrill-inbound domain, so the ticket ID is read directly off the recipient
      // address — no thread/Message-ID correlation needed, and no dependency on the Lead
      // pipeline below at all. The token is a per-ticket random value only ever transmitted
      // in the actual approval email (never rendered in the dashboard UI) — required in
      // addition to the sender allowlist so knowing a ticket's UUID alone (visible to any
      // admin who can browse the Tickets board, a broader set than who may approve) isn't
      // enough to construct a working reply address.
      const toLocalPart = String(msg.email || '').split('@')[0] || '';
      const ticketMatch = toLocalPart.match(/^ticket-([0-9a-f-]{36})-([0-9a-f]{8})$/i);
      if (ticketMatch) {
        try {
          const result = await handleTicketReplyEmail({ ticketId: ticketMatch[1], replyToken: ticketMatch[2], fromEmail, rawBody: body });
          console.log(`[MandrillInbound] Ticket reply for ${ticketMatch[1]}: ${result.reason}`);
        } catch (err: any) {
          console.error(`[MandrillInbound] Ticket reply handling failed for ${ticketMatch[1]}:`, err.message);
        }
        processed++;
        continue;
      }

      // Agent comms (2026-11-22): mail to an agent from someone with no Lead row is the agent's to answer.
      if ((await routeUnknownSenderToAgent(msg, fromEmail, subject, body, defaultRouterDeps())).handled) { processed++; continue; }

      // Find lead by email
      const lead = await Lead.findOne({ where: { email: fromEmail } });
      if (!lead) {
        console.warn(`[MandrillInbound] No lead found for email ${fromEmail}`);
        skipped++;
        continue;
      }

      // Try to link to campaign via In-Reply-To header → CommunicationLog
      let campaignId: string | null = null;
      const inReplyTo = msg.headers?.['In-Reply-To'] || msg.headers?.['in-reply-to'];
      if (inReplyTo) {
        const commLog = await CommunicationLog.findOne({
          where: { provider_message_id: inReplyTo.replace(/[<>]/g, ''), channel: 'email' },
        });
        if (commLog) {
          campaignId = (commLog as any).campaign_id;
        }
      }

      // Fallback: most recent active campaign for this lead
      if (!campaignId) {
        const cl = await CampaignLead.findOne({
          where: { lead_id: lead.id, status: 'active' },
          order: [['enrolled_at', 'DESC']],
        });
        if (cl) campaignId = cl.campaign_id;
      }

      // Log activity (use 'system' type to avoid ENUM migration)
      await logActivity({
        lead_id: lead.id,
        type: 'system',
        subject: 'Email Reply Received',
        body: body.substring(0, 500),
        metadata: {
          channel: 'email',
          direction: 'inbound',
          from_email: fromEmail,
          original_subject: subject,
          campaign_id: campaignId,
        },
      });

      // OH1l: GHL mirror note (setting ghl_mirror_enabled, default off). Fire-and-forget.
      mirrorToGhlInBackground({ event: 'reply_received', lead, subject, body });

      // Record interaction outcome
      await InteractionOutcome.create({
        lead_id: lead.id,
        campaign_id: campaignId,
        channel: 'email',
        outcome: 'replied',
        metadata: {
          direction: 'inbound',
          from_email: fromEmail,
          subject,
          body_preview: body.substring(0, 200),
        },
        lead_industry: lead.industry || null,
        lead_title_category: lead.title || null,
        lead_company_size_bucket: lead.company_size || null,
        lead_source_type: lead.lead_source_type || 'warm',
      } as any);

      // Log to unified communication log
      logCommunication({
        lead_id: lead.id,
        campaign_id: campaignId,
        channel: 'email',
        direction: 'inbound',
        delivery_mode: 'live',
        status: 'delivered',
        to_address: null,
        from_address: fromEmail,
        subject,
        body,
        provider: 'mandrill',
        metadata: { in_reply_to: inReplyTo || null, ...(await agentStampFor(msg, defaultRouterDeps())) },
      }).catch((err) => console.warn('[MandrillInbound] Comm log failed:', err.message));

      // Check if lead has an active simulation — resume it with the reply
      try {
        const activeSim = await CampaignSimulation.findOne({
          where: { test_lead_id: lead.id, status: 'running' },
          order: [['started_at', 'DESC']],
        });
        if (activeSim) {
          const currentStep = await CampaignSimulationStep.findOne({
            where: { simulation_id: activeSim.id, status: 'sent', channel: 'email' },
            order: [['step_index', 'DESC']],
          });
          if (currentStep) {
            await respondAsLead(activeSim.id, 'replied', body.substring(0, 500));
            console.log(`[MandrillInbound] Resumed simulation ${activeSim.id} with email reply`);
          }
        }
      } catch (simErr: any) {
        console.warn(`[MandrillInbound] Failed to resume simulation:`, simErr.message);
      }

      console.log(`[MandrillInbound] Reply processed for lead ${lead.id} (${redactForLogs(lead.name)})`);

      // Opt-out detection goes through the SHARED tightened detector, not a second
      // keyword list. See `detectInboxUnsubscribeIntent` in
      // services/unsubscribeEnforcementService for what the list that used to be
      // here got wrong and what this path cost.
      const detection = detectInboxUnsubscribeIntent(subject, body, fromEmail);
      if (detection.matched) {
        // The stored trigger is now the surface that actually MATCHED, so a
        // suppression can be reviewed later. The old reason stored the first 100
        // characters of the raw body, which is not where the match came from.
        const trigger = detection.via === 'subject' ? (subject || '') : topReplyText(body);
        console.log(`[MandrillInbound] Auto-unsubscribe detected for lead ${lead.id} (${redactForLogs((lead as any).name)}) via ${detection.via}: "${redactForLogs(trigger).substring(0, 80)}"`);
        await processOptOut(lead.id, 'email', `Inbound email opt-out (${detection.via}): "${trigger.substring(0, 100)}"`, 'inbound_reply');
        // Growth Journey OS (Phase 2): record the reply's classification — AFTER the
        // opt-out is processed, fire-and-forget, master-gated, cannot change this response.
        recordReplyClassification({ leadId: lead.id, body, channel: 'email', campaignId, providerMessageId: msg.headers?.['Message-Id'] ?? null });
        // Do NOT auto-reply to someone who asked to unsubscribe
        console.log(`[MandrillInbound] Skipping auto-reply — lead requested unsubscribe`);
        res.status(200).json({ status: 'unsubscribed' });
        return;
      }

      // Enterprise cold (2026-12-06): a reply ends the series and goes to Ali as only their own words.
      // No AI auto-reply and no Cory call for these. Not in an enterprise cold campaign = 'not_cold', unchanged path.
      try {
        const { handleEnterpriseColdReply } = await import('../services/campaignPromptProfiles/enterpriseColdReply');
        const cold = await handleEnterpriseColdReply({
          lead: { id: lead.id, name: (lead as any).name ?? null, company: (lead as any).company ?? null, title: (lead as any).title ?? null, email: (lead as any).email ?? fromEmail },
          campaignId, subject, body: msg.text || body, headers: msg.headers ?? null,
          messageId: msg.headers?.['Message-Id'] ?? msg.headers?.['message-id'] ?? null,
        });
        if (cold !== 'not_cold') {
          recordReplyClassification({ leadId: lead.id, body, channel: 'email', campaignId, providerMessageId: msg.headers?.['Message-Id'] ?? null });
          console.log(`[MandrillInbound] Enterprise cold reply for lead ${lead.id}: ${cold}`);
          processed++;
          continue;
        }
      } catch (coldErr: any) {
        console.error(JSON.stringify({ level: 'error', service: 'enterprise-cold', event: 'enterprise_cold_reply_failed', outcome: 'failure', error_class: coldErr?.name || 'DatabaseError', context: { lead_id: lead.id, message: String(coldErr?.message || '').slice(0, 200) } }));
      }

      // Explorer Growth OS — divert Explorer replies BEFORE the auto-reply
      // below (plan §15.5, §21.3: "Explorer campaigns must NOT use the
      // bypassing auto-reply path").
      //
      // WHAT THAT PATH BYPASSES: the block below calls generateMessage and
      // hands the result straight to nodemailer. It never passes through
      // messageValidatorService, so none of the validator's guards apply —
      // including the Explorer fact guard, whose entire job is to stop a
      // generated message asserting a date or price nobody resolved. An
      // Explorer reply answered here would be answered by an unvalidated
      // generator.
      //
      // ADDITIVE: resolveExplorerReplyRouting returns NOT_HANDLED unless the
      // flag is on AND the sender is a known Explorer. Every existing campaign
      // takes exactly the path it took before, which the tests assert directly.
      // Growth Journey OS (Phase 2): record the reply's classification. Placed after the
      // opt-out check, before the Explorer router — fire-and-forget, master-gated, and it
      // cannot change anything below.
      recordReplyClassification({ leadId: lead.id, body, channel: 'email', campaignId, providerMessageId: msg.headers?.['Message-Id'] ?? null });

      let explorerHandled = false;
      try {
        const routing = await resolveExplorerReplyRouting(lead.id, body);
        if (routing.handled) {
          explorerHandled = routing.suppressAutoReply;
          console.log(
            JSON.stringify({
              level: 'info',
              service: 'explorer-growth',
              event: 'explorer_reply_routed',
              outcome: 'success',
              lead_id: lead.id,
              reply_class: routing.classification?.class ?? null,
              route: routing.classification?.route ?? null,
              source: routing.classification?.source ?? null,
            }),
          );
          // Growth Journey OS (Phase 4, T404): a HUMAN_TASK route becomes a handoff row
          // in the queue the class names. Fire-and-forget, flag-gated inside, never
          // throws; it changes nothing above or below - the route was already logged.
          void recordReplyHandoff({ leadId: lead.id, replyClass: routing.classification?.class ?? null, providerMessageId: msg.headers?.['Message-Id'] ?? null });
        }
      } catch (routeErr: any) {
        // FAIL CLOSED. If we cannot tell whether this is an Explorer, we must
        // not fall through to an unvalidated auto-reply on the assumption that
        // they are not one. Staying silent costs a reply; guessing wrong sends
        // an ungrounded message to a learner.
        explorerHandled = true;
        console.error(
          JSON.stringify({
            level: 'error',
            service: 'explorer-growth',
            event: 'explorer_reply_routing_failed',
            error_class: 'ExplorerRoutingError',
            outcome: 'failure',
            lead_id: lead.id,
            message: String(routeErr?.message ?? '').slice(0, 200),
          }),
        );
      }

      // OH1h: a reply to a MAYA campaign is Maya's to answer - drafted from the one memory into the review queue
      // (sent at once only when maya_email_autoreply_enabled is on, never for an Explorer). The generic auto-reply
      // below never runs for it. Never throws; a non-Maya campaign returns handled=false and nothing changes.
      try {
        const { maybeDraftMayaReply } = await import('../services/maya/mayaReplyDraftService');
        const maya = await maybeDraftMayaReply({
          leadId: lead.id,
          fromEmail,
          leadName: (lead as any).name ?? null,
          subject,
          body,
          messageId: msg.headers?.['Message-Id'] ?? msg.headers?.['message-id'] ?? null,
          inReplyTo: inReplyTo ?? null,
          campaignId,
          explorer: explorerHandled,
        });
        if (maya.handled) {
          console.log(`[MandrillInbound] Maya reply for lead ${lead.id}: ${maya.outcome}`);
          processed++;
          continue;
        }
      } catch (mayaErr: any) {
        console.warn(`[MandrillInbound] Maya reply draft failed for lead ${lead.id}: ${mayaErr?.message}`);
      }
      // Agent comms: a lead-matched message addressed to an agent that Maya's campaign drafter did not take is drafted by that agent.
      if (!explorerHandled && (await draftForAgentAddressedLead(msg, lead as { id: number; name?: string | null }, fromEmail, subject, body, defaultRouterDeps())).handled) { processed++; continue; }

      // Auto-reply: generate an AI response and send it back
      try {
        if (explorerHandled) {
          console.log('[MandrillInbound] Skipping auto-reply — Explorer reply routed to the classifier');
          processed++;
          continue;
        }
        await sendInboundAutoReply({ lead, campaignId, body, subject, fromEmail, inReplyTo });
      } catch (replyErr: any) {
        console.warn(`[MandrillInbound] Auto-reply failed for lead ${lead.id}: ${replyErr.message}`);
      }

      // If this lead received a personal Ali email, call Ali immediately
      try {
        const aliOutreach = await CommunicationLog.findOne({
          where: { lead_id: lead.id, metadata: { trigger: 'ali_personal_outreach' } } as any,
        });
        if (aliOutreach && !env.adminAlertPhone) {
          // No hard-coded fallback: the owner's number lives only in ADMIN_ALERT_PHONE.
          console.warn(JSON.stringify({
            timestamp: new Date().toISOString(),
            level: 'warn',
            service: 'backend',
            event: 'owner_reply_alert_call_skipped',
            outcome: 'failure',
            error_class: 'ConfigMissing',
            context: { lead_id: lead.id, missing_env: 'ADMIN_ALERT_PHONE' },
          }));
        } else if (aliOutreach) {
          const { triggerVoiceCall } = require('../services/synthflowService');
          const leadName = (lead as any).name || 'a lead';
          const leadCompany = (lead as any).company || '';
          const replyPreview = body.substring(0, 150).replace(/\n/g, ' ');
          await triggerVoiceCall({
            name: 'Ali',
            phone: env.adminAlertPhone,
            callType: 'interest',
            prompt: [
              'You are Cory, Ali\'s AI operations manager. You are calling Ali with urgent good news.',
              `Say: "Hi Ali, this is Cory. ${leadName}${leadCompany ? ' from ' + leadCompany : ''} just replied to your personal email. Here is what they said: ${replyPreview}. You should respond right away while they are engaged. The reply is in your inbox at ali@colaberry.com."`,
              'If Ali asks questions about the lead, share what you know. If he asks you to do something, say you will flag it for the team.',
              'Keep it brief and urgent.',
            ].join('\n'),
            context: {
              lead_name: leadName,
              step_goal: 'Notify Ali of high-priority email reply',
            },
          });
          console.log(`[MandrillInbound] Cory calling Ali — ${leadName} replied to personal email`);
        }
      } catch (callErr: any) {
        console.warn(`[MandrillInbound] Cory notification call failed: ${callErr.message}`);
      }

      processed++;
    }

    console.log(`[MandrillInbound] Processed ${processed} inbound emails, skipped ${skipped}`);
    res.status(200).json({ processed, skipped });
  } catch (error: any) {
    console.error('[MandrillInbound] Error:', error.message);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
}
