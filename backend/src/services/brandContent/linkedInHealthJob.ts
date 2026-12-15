import { randomUUID } from 'crypto';
import { blockedSendResult } from '../email/emailPurpose';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { env } from '../../config/env';
import { centralDateKey } from '../centralDate';
import type { SendOnceResult } from '../email/idempotentSend';
import {
  needsEmail, pickBrandLinkedInAccount, reconnectEmail, reconnectVerdict,
  type AccountFacts, type Verdict,
} from './linkedInHealth';

/**
 * The daily LinkedIn reconnect check for every brand with a content program (BE1.5, BCE-04).
 *
 * ONE EMAIL PER ACCOUNT PER CENTRAL DAY. The send goes through `sendOnce` with business event
 * `brand-linkedin-reconnect:<account>:<central date>` and a subject that does not change during the
 * day, so the email_send_ledger refuses a second send however many times the job runs.
 *
 * FAILURE PATH. A failed send is logged with its error class and the ledger marks it failed, which is
 * the one state the ledger lets a later claim retry: the next run (a manual re-run the same day, or
 * tomorrow's under a new key) tries again. No retry loop here. The kill switch is checked BEFORE the
 * ledger claim, because guardedSendMail answers a blocked send with a stub the ledger would record as sent.
 * A brand whose account cannot be resolved (none, or more than one live) gets no email from this
 * job: "no account" is shown in the admin tab instead, because the job cannot name what to reconnect.
 */

export const ALI_FALLBACK_RECIPIENT = 'ali@colaberry.com';

export interface ProgramRow { program_id: string; brand_id: string; brand_name: string; channel_account_id: string | null; approver_admin_id: string | null }

export interface HealthJobDeps {
  now: () => Date;
  listPrograms: () => Promise<ProgramRow[]>;
  listAccounts: (brandId: string) => Promise<AccountFacts[]>;
  recipientFor: (approverAdminId: string | null) => Promise<string>;
  killSwitch: () => Promise<boolean>;
  sendOnce: (id: { recipient: string; subject: string; businessEventId: string; correlationId?: string }, send: () => Promise<{ ok: boolean; messageId?: string; error?: string; errorClass?: string }>) => Promise<SendOnceResult>;
  sendMail: (opts: { to: string; subject: string; text: string }) => Promise<{ messageId?: string } | undefined>;
  reconnectUrl: (brandId: string) => string;
  log: (line: string) => void;
  /** One id per run, on every log line and the ledger row. Defaults to a fresh UUID v4. */
  correlationId?: () => string;
}

export interface HealthJobResult {
  brand_id: string;
  account_id: string | null;
  verdict: Verdict['kind'];
  outcome: 'no_email_needed' | 'no_account' | 'kill_switch' | 'sent' | 'skipped' | 'failed';
}

export const businessEventId = (accountId: string, now: Date) => `brand-linkedin-reconnect:${accountId}:${centralDateKey(now.getTime())}`;

function line(level: 'info' | 'error', event: string, correlationId: string, context: Record<string, unknown>, errorClass?: string): string {
  return JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, correlation_id: correlationId,
    outcome: level === 'error' ? 'failure' : 'success', ...(errorClass ? { error_class: errorClass } : {}), context,
  });
}

export async function runBrandLinkedInHealth(deps: HealthJobDeps): Promise<HealthJobResult[]> {
  const now = deps.now();
  const correlationId = (deps.correlationId ?? randomUUID)();
  const results: HealthJobResult[] = [];
  for (const p of await deps.listPrograms()) {
    const account = pickBrandLinkedInAccount(p.brand_id, await deps.listAccounts(p.brand_id), p.channel_account_id);
    const verdict = reconnectVerdict(account, now);
    const base = { brand_id: p.brand_id, account_id: account?.id ?? null, verdict: verdict.kind };
    if (!account) { results.push({ ...base, outcome: 'no_account' }); continue; }
    if (!needsEmail(verdict)) { results.push({ ...base, outcome: 'no_email_needed' }); continue; }
    if (await deps.killSwitch()) { results.push({ ...base, outcome: 'kill_switch' }); continue; }

    const name = account.display_name ?? 'LinkedIn member';
    const mail = reconnectEmail(verdict, name, p.brand_name, deps.reconnectUrl(p.brand_id), account.access_token_expires_at);
    const recipient = await deps.recipientFor(p.approver_admin_id);
    const r = await deps.sendOnce(
      { recipient, subject: mail.subject, businessEventId: businessEventId(account.id, now), correlationId },
      async () => {
        try {
          const info = await deps.sendMail({ to: recipient, subject: mail.subject, text: mail.text });
          // Stop guard R5: a kill-switch block (flag on, or unreadable) is a hold, never a send.
          const blocked = blockedSendResult(info);
          if (blocked) return { ok: false, error: blocked.error, errorClass: blocked.errorClass };
          return { ok: true, messageId: info?.messageId };
        } catch (err: unknown) {
          const e = err as Error;
          return { ok: false, error: String(e?.message ?? err), errorClass: e?.name && e.name !== 'Error' ? e.name : 'MailTransportError' };
        }
      },
    );
    if (r.outcome === 'failed') {
      deps.log(line('error', 'brand_linkedin_reconnect_email_failed', correlationId, { brand_id: p.brand_id, account_id: account.id, verdict: verdict.kind }, r.errorClass));
    } else {
      deps.log(line('info', 'brand_linkedin_reconnect_email', correlationId, { brand_id: p.brand_id, account_id: account.id, verdict: verdict.kind, outcome: r.outcome }));
    }
    results.push({ ...base, outcome: r.outcome });
  }
  return results;
}

/** Live accounts on a brand, with the access token's expiry. Shared by the job and the admin status route. */
export async function listBrandAccounts(brandId: string): Promise<AccountFacts[]> {
  return sequelize.query<AccountFacts>(
    `SELECT a.id, a.brand_id, a.provider, a.status, a.revoked_at, a.display_name, a.connected_by, c.token_expires_at AS access_token_expires_at
       FROM marketing_channel_accounts a
       LEFT JOIN marketing_connector_credentials c ON c.channel_account_id = a.id AND c.credential_type = 'access_token'
      WHERE a.brand_id = :brandId AND a.revoked_at IS NULL`,
    { replacements: { brandId }, type: QueryTypes.SELECT },
  );
}

export function defaultHealthDeps(): HealthJobDeps {
  return {
    now: () => new Date(),
    listPrograms: () => sequelize.query<ProgramRow>(
      `SELECT p.id AS program_id, p.brand_id, b.name AS brand_name, p.channel_account_id, p.approver_admin_id
         FROM brand_content_programs p JOIN brands b ON b.id = p.brand_id`,
      { type: QueryTypes.SELECT },
    ),
    listAccounts: listBrandAccounts,
    recipientFor: async (approverAdminId) => {
      if (!approverAdminId) return ALI_FALLBACK_RECIPIENT;
      const rows = await sequelize.query<{ email: string }>('SELECT email FROM admin_users WHERE id = :id', { replacements: { id: approverAdminId }, type: QueryTypes.SELECT });
      return rows[0]?.email ?? ALI_FALLBACK_RECIPIENT;
    },
    killSwitch: async () => (await import('../launchSafety')).isKillSwitchActive(),
    sendOnce: async (id, send) => (await import('../email/idempotentSend')).sendOnce(id, send),
    sendMail: async (opts) => (await import('../emailService')).guardedSendMail(opts, 'automated') as Promise<{ messageId?: string }>,
    reconnectUrl: (brandId) => `${env.frontendUrl}/admin/marketing/brands?brand=${brandId}&tab=channels`,
    log: (l) => (l.includes('"level":"error"') ? console.error(l) : console.log(l)),
  };
}
