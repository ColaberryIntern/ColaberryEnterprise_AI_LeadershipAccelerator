/**
 * enterpriseClientAccount - every Enterprise Client has a business account (W38, W39).
 *
 * Ali, 2026-11-29: "Every Enterprise customer gets a business account which gives them access to the
 * training account and the ability to invite people from work. The Enterprise customer and the
 * Business Account should be merged." The account is made the moment the /demo-pilot form arrives.
 *
 * WHAT IT REUSES. `orgService.registerManager` is the one place a business account is made: the
 * owner's training enrollment, the organization, the manager roster row and the lead link, all
 * find-or-create. A person who already has an account (from /try, or a second demo-pilot) gets the
 * SAME organization back, so this never makes a duplicate. `signIn: true` because the client is not
 * signed in: a NEW account's welcome carries a sign-in link to /portal/company.
 *
 * IDEMPOTENT. `org_id` is written only while it is empty (a conditional UPDATE), so a re-run, the
 * sweep and the form racing each other all end with the same link and one welcome email.
 *
 * FAILURE. Best-effort at the form: the client's response is never delayed or failed by it.
 *   - What fails: registerManager (DB, email) or the link write. Logged with an error_class.
 *   - Retry: the sweep step `client_accounts` retries intakes from the last 7 days that are still
 *     unlinked, 10 a run, every 5 minutes. No backoff is needed: the operation is cheap and
 *     idempotent, and the 7-day window bounds it.
 *   - After the window: the intake stays unlinked and its admin page says "No business account".
 *     Recovery is a manual re-run of `ensureClientAccount(<intake id>)`.
 *   - Not handled: a person whose email already owns a different kind of account keeps that kind
 *     (registerManager never reclassifies an existing account).
 */
import { Op } from 'sequelize';
import EnterpriseIntake from '../../models/EnterpriseIntake';
import { registerManager } from '../orgService';

export const ACCOUNT_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
export const ACCOUNTS_PER_SWEEP = 10;

export type AccountResult = 'linked' | 'already' | 'missing' | 'failed';

function log(event: string, outcome: 'success' | 'partial' | 'failure', context: Record<string, unknown>, errorClass?: string): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level: outcome === 'success' ? 'info' : outcome === 'partial' ? 'warn' : 'error',
    service: 'enterprise-intake',
    event,
    outcome,
    ...(errorClass ? { error_class: errorClass } : {}),
    context,
  });
  if (outcome === 'failure') console.error(line);
  else console.log(line);
}

/** Make (or find) the client's business account and link it to the intake. Never throws. */
export async function ensureClientAccount(intakeId: string): Promise<AccountResult> {
  try {
    const i = await EnterpriseIntake.findByPk(intakeId);
    if (!i) return 'missing';
    if (i.org_id) return 'already';
    const out = await registerManager({
      name: i.full_name,
      email: i.email,
      company: i.company,
      phone: i.phone,
      accountType: 'enterprise_customer',
      signIn: true,
    } as Parameters<typeof registerManager>[0]);
    const [linked] = await EnterpriseIntake.update(
      { org_id: out.organization.id },
      { where: { id: i.id, org_id: { [Op.is]: null } } as never },
    );
    log('enterprise_client_account_linked', 'success', { intake_id: i.id, org_id: out.organization.id, existing_account: out.existing_account, wrote: linked });
    return linked ? 'linked' : 'already';
  } catch (err) {
    const e = err as Error;
    log('enterprise_client_account_failed', 'failure', { intake_id: intakeId, message: String(e?.message || err).slice(0, 300) }, e?.name || 'UnknownError');
    return 'failed';
  }
}

/** Right after the form. Off the client's response: it can neither delay nor fail it. */
export function accountSoon(intakeId: string): void {
  void ensureClientAccount(intakeId);
}

/** Sweep (W39): recent intakes still without an account. One failure never stops the rest. */
export async function syncClientAccounts(now = new Date(), limit = ACCOUNTS_PER_SWEEP): Promise<{ linked: number; failed: number }> {
  const rows = await EnterpriseIntake.findAll({
    where: { org_id: { [Op.is]: null }, created_at: { [Op.gte]: new Date(now.getTime() - ACCOUNT_LOOKBACK_MS) } } as never,
    order: [['created_at', 'ASC']],
    limit,
    attributes: ['id'],
  });
  let linked = 0;
  let failed = 0;
  for (const r of rows) {
    const res = await ensureClientAccount(r.id);
    if (res === 'linked') linked++;
    else if (res === 'failed') failed++;
  }
  return { linked, failed };
}
