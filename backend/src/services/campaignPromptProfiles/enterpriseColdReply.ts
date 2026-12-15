/**
 * Replies to an enterprise cold campaign (2026-12-06, session CC-20261125-k4vd).
 *
 * Ali: "if they reply should come to me but I don't want to see the original messages - only
 * the replies". The campaign sends through Mandrill (never Gmail), with Reply-To on the inbound
 * reply domain, so a reply arrives at the Mandrill inbound webhook. There this module:
 *   1. ends the person's membership in every running enterprise cold campaign (cancels what is
 *      queued, reason `lead_replied`), so no further chapter email goes and on_complete never
 *      moves them on;
 *   2. forwards ONLY their own words (quoted history stripped) to Ali as a new email from
 *      info@colaberry.com, subject "Campaign reply: <name>, <company>", which the Inbox
 *      Manager's hard rule 0a keeps in the inbox;
 *   3. never auto-replies (the caller skips the generic AI auto-reply and the Cory call).
 * An out-of-office or other automatic reply is recorded but neither forwarded nor allowed to end
 * the series. Opt-outs are handled before this runs (processOptOut cancels everything).
 *
 * Idempotent: Mandrill retries a failed delivery, so the forward is keyed on the reply's
 * Message-Id (an Activity row records it) and is sent at most once.
 * Failure: a failed forward is logged with error_class and the series is still ended; the
 * reply itself is already in communication_logs, so nothing is lost.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { env } from '../../config/env';
import { ENTERPRISE_COLD } from './enterpriseColdProfile';

export const FORWARD_SUBJECT_PREFIX = 'Campaign reply:';
export const DEFAULT_FORWARD_TO = 'ali@colaberry.com';
export const FORWARD_FROM = '"Colaberry Campaign Replies" <info@colaberry.com>';
const FORWARD_ACTIVITY = 'Enterprise cold reply forwarded';

export interface ColdReplyInput {
  lead: { id: number; name?: string | null; company?: string | null; title?: string | null; email?: string | null };
  campaignId: string | null;
  subject: string;
  body: string;
  headers?: Record<string, unknown> | null;
  messageId?: string | null;
}

export interface ColdReplyDeps {
  findColdCampaignsForLead(leadId: number, campaignId: string | null): Promise<Array<{ id: string; settings: Record<string, any> | null }>>;
  finish(campaignId: string, leadId: number): Promise<boolean>;
  alreadyForwarded(leadId: number, messageId: string): Promise<boolean>;
  recordForward(leadId: number, messageId: string, campaignId: string): Promise<void>;
  send(mail: { from: string; to: string; subject: string; text: string; html: string }): Promise<void>;
  log(event: string, context: Record<string, unknown>): void;
}

export type ColdReplyOutcome = 'not_cold' | 'auto_reply' | 'forwarded' | 'duplicate' | 'forward_failed';

/** The sender's own words, case kept: everything above the first quoted-history marker. */
export function ownReplyText(raw: string): string {
  const lines = (raw || '').replace(/\r/g, '').split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) break;
    if (/^\s*On\b.*\bwrote:\s*$/i.test(line)) break;
    if (/^\s*-{2,}\s*(original message|forwarded message)\b/i.test(line)) break;
    if (/^\s*_{5,}\s*$/.test(line)) break;
    if (/^\s*(from|sent|to|subject|date):\s/i.test(line) && kept.length > 0) break;
    kept.push(line);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Out-of-office and other machine replies (RFC 3834 headers, then the usual subjects). */
export function isAutomaticReply(subject: string, headers?: Record<string, unknown> | null): boolean {
  const h = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), String(v ?? '').toLowerCase()]));
  if (h['auto-submitted'] && h['auto-submitted'] !== 'no') return true;
  if ('x-autoreply' in h || 'x-autorespond' in h) return true;
  if (/^(bulk|auto_reply|junk|list)$/.test(h['precedence'] || '')) return true;
  return /\b(out of (the )?office|automatic reply|auto-?reply|autoreply|away from (the )?office|on vacation|on leave)\b/i.test(subject || '');
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function buildForward(input: ColdReplyInput, words: string): { subject: string; text: string; html: string } {
  const name = (input.lead.name || input.lead.email || 'Someone').trim();
  const who = [name, input.lead.company].filter(Boolean).join(', ');
  const role = [input.lead.title, input.lead.company].filter(Boolean).join(' at ');
  const link = `${env.frontendUrl}/admin/leads/${input.lead.id}`;
  const text = `${who} replied:\n\n${words || '(no text above the quoted email)'}\n\n${role ? `${role}\n` : ''}${input.lead.email || ''}\nLead and full thread: ${link}`;
  const html = `<p><b>${esc(who)}</b> replied:</p>`
    + `<blockquote style="margin:0 0 16px;padding-left:12px;border-left:3px solid #ccc">${esc(words || '(no text above the quoted email)').replace(/\n/g, '<br>')}</blockquote>`
    + `<p style="color:#555">${esc(role)}${role ? '<br>' : ''}${esc(input.lead.email || '')}<br><a href="${link}">Lead and full thread</a></p>`;
  return { subject: `${FORWARD_SUBJECT_PREFIX} ${who}`, text, html };
}

/**
 * Handle one inbound reply. Returns 'not_cold' when the person is in no enterprise cold
 * campaign, and the caller carries on exactly as before.
 */
export async function handleEnterpriseColdReply(input: ColdReplyInput, deps: ColdReplyDeps = defaultDeps()): Promise<ColdReplyOutcome> {
  const campaigns = await deps.findColdCampaignsForLead(input.lead.id, input.campaignId);
  if (campaigns.length === 0) return 'not_cold';
  const primary = campaigns[0];

  if (isAutomaticReply(input.subject, input.headers)) {
    deps.log('enterprise_cold_auto_reply_ignored', { outcome: 'success', context: { lead_id: input.lead.id, campaign_id: primary.id } });
    return 'auto_reply';
  }

  for (const c of campaigns) await deps.finish(c.id, input.lead.id);

  const key = (input.messageId || '').replace(/[<>]/g, '').trim() || `${input.lead.id}:${input.subject}:${input.body.length}`;
  if (await deps.alreadyForwarded(input.lead.id, key)) return 'duplicate';

  const to = typeof primary.settings?.reply_forward_to === 'string' && /@colaberry\.com$/i.test(primary.settings.reply_forward_to)
    ? primary.settings.reply_forward_to
    : DEFAULT_FORWARD_TO;
  const mail = buildForward(input, ownReplyText(input.body));
  try {
    await deps.send({ from: FORWARD_FROM, to, ...mail });
    await deps.recordForward(input.lead.id, key, primary.id);
    deps.log('enterprise_cold_reply_forwarded', { outcome: 'success', context: { lead_id: input.lead.id, campaign_id: primary.id } });
    return 'forwarded';
  } catch (err: any) {
    deps.log('enterprise_cold_reply_forward_failed', { outcome: 'failure', error_class: err?.name || 'UpstreamUnavailable', context: { lead_id: input.lead.id, campaign_id: primary.id, message: String(err?.message || '').slice(0, 200) } });
    return 'forward_failed';
  }
}

/** Running enterprise cold memberships for this person, the reply's own campaign first. */
export const COLD_MEMBERSHIPS_SQL = `
SELECT c.id, c.settings FROM campaign_leads cl JOIN campaigns c ON c.id = cl.campaign_id
 WHERE cl.lead_id = :leadId AND cl.status IN ('enrolled', 'active')
   AND c.settings->>'prompt_profile' = :profile
 ORDER BY (c.id::text = :campaignId) DESC, cl.enrolled_at DESC`;

function defaultDeps(): ColdReplyDeps {
  return {
    findColdCampaignsForLead: (leadId, campaignId) => sequelize.query<{ id: string; settings: Record<string, any> | null }>(COLD_MEMBERSHIPS_SQL, {
      replacements: { leadId, campaignId: campaignId || '', profile: ENTERPRISE_COLD }, type: QueryTypes.SELECT,
    }),
    finish: async (campaignId, leadId) => {
      const { finishMembership } = await import('../campaignMembership');
      return finishMembership(campaignId, leadId, 'replied');
    },
    alreadyForwarded: async (leadId, messageId) => {
      const { Activity } = await import('../../models');
      const row = await Activity.findOne({ where: { lead_id: leadId, subject: FORWARD_ACTIVITY, metadata: { message_id: messageId } } as any });
      return !!row;
    },
    recordForward: async (leadId, messageId, campaignId) => {
      const { Activity } = await import('../../models');
      await Activity.create({ lead_id: leadId, type: 'system', subject: FORWARD_ACTIVITY, metadata: { message_id: messageId, campaign_id: campaignId } } as any);
    },
    send: async (mail) => {
      const { guardedSendMail } = await import('../emailService');
      await guardedSendMail({ ...mail, headers: { 'X-Colaberry-Event': 'enterprise-cold-reply' } }, 'staff');
    },
    log: (event, context) => process.stdout.write(`${JSON.stringify({ timestamp: new Date().toISOString(), level: context.outcome === 'failure' ? 'error' : 'info', service: 'enterprise-cold', event, ...context })}\n`),
  };
}
