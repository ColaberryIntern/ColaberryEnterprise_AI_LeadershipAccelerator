/**
 * BE1.5 (BCE-04): the brand's LinkedIn member account and the 7-day reconnect email.
 *
 * The job runs against fakes for its I/O; the fake ledger behaves like email_send_ledger
 * (sent = refuse, failed = the one state a later claim may retry), so "run twice sends one" is the
 * ledger's rule exercised, not a counter in the test.
 */
import {
  centralDaysUntil, needsEmail, pickBrandLinkedInAccount, reconnectEmail, reconnectVerdict, verdictLine,
  RECONNECT_WARNING_DAYS, type AccountFacts,
} from '../linkedInHealth';
import { businessEventId, runBrandLinkedInHealth, type HealthJobDeps, type ProgramRow } from '../linkedInHealthJob';
import type { SendOnceResult } from '../../email/idempotentSend';

const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const ACC = 'a0000000-0000-4000-8000-000000000001';
const ACC2 = 'a0000000-0000-4000-8000-000000000002';
/** 8:05 AM Central (CST, UTC-6) on Friday 2026-12-11: the cron's own minute. */
const NOW = new Date('2026-12-11T14:05:00Z');

const account = (over: Partial<AccountFacts> = {}): AccountFacts => ({
  id: ACC, brand_id: BRAND, provider: 'linkedin_member', status: 'connected', revoked_at: null,
  display_name: 'Ali Muwwakkil', connected_by: 'admin-ali', access_token_expires_at: '2026-12-18T18:00:00Z', ...over,
});
/** An expiry `days` Central calendar days after NOW, at noon Central. */
const expiresIn = (days: number) => new Date(Date.UTC(2026, 11, 11 + days, 18, 0, 0)).toISOString();

const program: ProgramRow = { program_id: 'p1', brand_id: BRAND, brand_name: 'The Workflow Architect', channel_account_id: null, approver_admin_id: 'a1b2c3d4-0000-4000-8000-00000000a11c' };

function harness(accounts: AccountFacts[], opts: { failMail?: number; killSwitch?: boolean } = {}) {
  const ledger = new Map<string, 'sent' | 'failed'>();
  const mails: Array<{ to: string; subject: string; text: string }> = [];
  const logs: string[] = [];
  let failuresLeft = opts.failMail ?? 0;
  let clock = NOW;
  const deps: HealthJobDeps = {
    now: () => clock,
    listPrograms: async () => [program],
    listAccounts: async () => accounts,
    // Only the program's own approver id gets the approver's address, so the job must pass it in (BE2.6 re-grade).
    recipientFor: async (adminId) => (adminId === program.approver_admin_id ? 'approver@example.test' : 'wrong-recipient@example.test'),
    killSwitch: async () => opts.killSwitch ?? false,
    sendOnce: async (id, send): Promise<SendOnceResult> => {
      const key = `${id.recipient}|${id.subject}|${id.businessEventId}`;
      if (ledger.get(key) === 'sent') return { outcome: 'skipped', reason: 'already_sent', idempotencyKey: key };
      const r = await send();
      ledger.set(key, r.ok ? 'sent' : 'failed');
      return r.ok
        ? { outcome: 'sent', ledgerId: key, idempotencyKey: key, messageId: r.messageId }
        : { outcome: 'failed', ledgerId: key, idempotencyKey: key, errorClass: r.errorClass ?? 'Unknown', error: r.error ?? '' };
    },
    sendMail: async (m) => {
      if (failuresLeft > 0) { failuresLeft -= 1; throw Object.assign(new Error('connect ETIMEDOUT'), { name: 'SmtpTimeoutError' }); }
      mails.push(m);
      return { messageId: `m${mails.length}` };
    },
    reconnectUrl: (b) => `https://example.test/admin/marketing/brands?brand=${b}&tab=channels`,
    log: (l) => { logs.push(l); },
  };
  return { deps, mails, logs, ledger, setClock: (d: Date) => { clock = d; } };
}

describe('BE1.5 the brand resolves its LinkedIn member account', () => {
  it('the brand\'s single live member account resolves with no binding', () => {
    expect(pickBrandLinkedInAccount(BRAND, [account()], null)?.id).toBe(ACC);
  });

  it('a bound account wins when it is live on the brand; a stale binding falls back to the single live one', () => {
    const two = [account(), account({ id: ACC2 })];
    expect(pickBrandLinkedInAccount(BRAND, two, ACC2)?.id).toBe(ACC2);
    expect(pickBrandLinkedInAccount(BRAND, [account()], 'gone')?.id).toBe(ACC);
  });

  it('never guesses: two live and unbound, another brand\'s, a company page or a revoked account resolve to null', () => {
    expect(pickBrandLinkedInAccount(BRAND, [account(), account({ id: ACC2 })], null)).toBeNull();
    expect(pickBrandLinkedInAccount(BRAND, [account({ brand_id: 'other' })], null)).toBeNull();
    expect(pickBrandLinkedInAccount(BRAND, [account({ provider: 'linkedin_organization' })], null)).toBeNull();
    expect(pickBrandLinkedInAccount(BRAND, [account({ status: 'revoked' })], null)).toBeNull();
    expect(pickBrandLinkedInAccount(BRAND, [account({ revoked_at: '2026-12-01T00:00:00Z' })], null)).toBeNull();
    expect(pickBrandLinkedInAccount(BRAND, [account({ status: 'disabled' })], ACC)).toBeNull();
    expect(pickBrandLinkedInAccount(BRAND, [account({ status: 'needs_selection' })], null)).toBeNull();
    expect(pickBrandLinkedInAccount(BRAND, [account({ status: 'needs_reconnect' })], null)?.id).toBe(ACC);
    expect(pickBrandLinkedInAccount(BRAND, [], null)).toBeNull();
  });
});

describe('BE1.5 days are Central calendar days', () => {
  it('counts the expiry date, not the hours: 1 AM Central on the 18th is 7 days all day on the 11th', () => {
    const at = '2026-12-18T07:00:00Z'; // 1:00 AM CST on Dec 18
    expect(centralDaysUntil(at, new Date('2026-12-11T06:30:00Z'))).toBe(7); // 12:30 AM CST Dec 11
    expect(centralDaysUntil(at, new Date('2026-12-12T05:59:00Z'))).toBe(7); // 11:59 PM CST Dec 11
    expect(centralDaysUntil(at, new Date('2026-12-12T06:00:00Z'))).toBe(6); // midnight CST Dec 12
  });

  it('counts across the year boundary: Dec 28 to Jan 4 is 7 days, to Jan 5 is 8', () => {
    const now = new Date('2026-12-28T14:05:00Z');
    expect(centralDaysUntil('2027-01-04T18:00:00Z', now)).toBe(7);
    expect(reconnectVerdict(account({ access_token_expires_at: '2027-01-05T18:00:00Z' }), now)).toEqual({ kind: 'ok', daysLeft: 8 });
    expect(businessEventId(ACC, new Date('2027-01-01T05:30:00Z'))).toBe(`brand-linkedin-reconnect:${ACC}:2026-12-31`); // 11:30 PM CST Dec 31
  });

  it('holds across the March DST change', () => {
    expect(centralDaysUntil('2027-03-16T12:00:00Z', new Date('2027-03-09T12:00:00Z'))).toBe(7);
  });
});

describe('BE1.5 the verdict: 6, 7 and 8 days, expired, needs_reconnect', () => {
  it.each([
    [6, 'expiring', true],
    [7, 'expiring', true],
    [8, 'ok', false],
  ])('%i days out is %s (email: %s)', (days, kind, email) => {
    const v = reconnectVerdict(account({ access_token_expires_at: expiresIn(days) }), NOW);
    expect(v).toEqual({ kind, daysLeft: days });
    expect(needsEmail(v)).toBe(email);
  });

  it('the boundary is the constant', () => {
    expect(RECONNECT_WARNING_DAYS).toBe(7);
  });

  it('expired earlier today (0 days) and yesterday are both expired', () => {
    expect(reconnectVerdict(account({ access_token_expires_at: '2026-12-11T13:00:00Z' }), NOW).kind).toBe('expired');
    expect(reconnectVerdict(account({ access_token_expires_at: expiresIn(-1) }), NOW).kind).toBe('expired');
  });

  it('later today is still "expiring" with 0 days left', () => {
    expect(reconnectVerdict(account({ access_token_expires_at: '2026-12-11T23:00:00Z' }), NOW)).toEqual({ kind: 'expiring', daysLeft: 0 });
  });

  it('needs_reconnect wins whatever the expiry says', () => {
    const v = reconnectVerdict(account({ status: 'needs_reconnect', access_token_expires_at: expiresIn(40) }), NOW);
    expect(v).toEqual({ kind: 'needs_reconnect', daysLeft: 40 });
    expect(needsEmail(v)).toBe(true);
  });

  it('an unknown expiry is ok (nothing to count); no account is its own verdict and no email', () => {
    expect(reconnectVerdict(account({ access_token_expires_at: null }), NOW)).toEqual({ kind: 'ok', daysLeft: null });
    expect(needsEmail(reconnectVerdict(null, NOW))).toBe(false);
  });

  it('the lines say what to do', () => {
    expect(verdictLine({ kind: 'expiring', daysLeft: 1 }, 'Ali')).toBe('LinkedIn (Ali) access ends in 1 day. Reconnect it before then.');
    expect(verdictLine({ kind: 'expiring', daysLeft: 7 }, 'Ali')).toContain('in 7 days');
    expect(verdictLine({ kind: 'no_account' }, 'x')).toBe('No LinkedIn account is connected to this brand.');
  });
});

describe('BE1.5 the email', () => {
  it('is plain text with Central time, the brand, and the reconnect link; no em dash', () => {
    const m = reconnectEmail({ kind: 'expiring', daysLeft: 7 }, 'Ali Muwwakkil', 'The Workflow Architect', 'https://x.test/r', '2026-12-18T18:00:00Z');
    expect(m.subject).toBe('Reconnect LinkedIn for The Workflow Architect');
    expect(m.text).toContain('Access ends: Dec 18, 2026, 12:00 PM Central');
    expect(m.text).toContain('Reconnect here: https://x.test/r');
    expect(m.text).toContain('Posts still publish until then');
    expect(m.text).not.toMatch(/[—<]/);
  });

  it('an expired or needs_reconnect email says posts cannot publish', () => {
    expect(reconnectEmail({ kind: 'expired', daysLeft: -1 }, 'A', 'B', 'u', null).text).toContain('approved posts for this brand cannot publish');
    expect(reconnectEmail({ kind: 'needs_reconnect', daysLeft: null }, 'A', 'B', 'u', null).text).toContain('Access ends: unknown');
  });
});

describe('stop guard R5: a kill-switch block is a hold, never a send', () => {
  it.each(['blocked_by_kill_switch_unreadable', 'blocked_by_kill_switch'])('%s stub: the ledger records failed, so the reminder is not burned', async (response) => {
    const h = harness([account({ access_token_expires_at: expiresIn(7) })]);
    h.deps.sendMail = async () => ({ response }) as never;
    const r = await runBrandLinkedInHealth(h.deps);
    expect(r[0].outcome).toBe('failed');
    expect([...h.ledger.values()]).toEqual(['failed']);
  });
});

describe('BE1.5 the daily job', () => {
  it('7 days out: exactly one email, to the approver, keyed on account and Central date', async () => {
    const h = harness([account({ access_token_expires_at: expiresIn(7) })]);
    const r = await runBrandLinkedInHealth(h.deps);
    expect(r).toEqual([{ brand_id: BRAND, account_id: ACC, verdict: 'expiring', outcome: 'sent' }]);
    expect(h.mails).toHaveLength(1);
    expect(h.mails[0].to).toBe('approver@example.test');
    expect([...h.ledger.keys()][0]).toContain(`brand-linkedin-reconnect:${ACC}:2026-12-11`);
    expect(businessEventId(ACC, NOW)).toBe(`brand-linkedin-reconnect:${ACC}:2026-12-11`);
  });

  it('run twice the same day sends one; the second run is a ledger skip', async () => {
    const h = harness([account({ access_token_expires_at: expiresIn(7) })]);
    await runBrandLinkedInHealth(h.deps);
    h.setClock(new Date('2026-12-11T22:00:00Z')); // 4 PM Central, same Central day
    const second = await runBrandLinkedInHealth(h.deps);
    expect(second[0].outcome).toBe('skipped');
    expect(h.mails).toHaveLength(1);
  });

  it('the next Central day is a new key, so it emails again (6 days out)', async () => {
    const h = harness([account({ access_token_expires_at: expiresIn(7) })]);
    await runBrandLinkedInHealth(h.deps);
    h.setClock(new Date('2026-12-12T14:05:00Z'));
    const r = await runBrandLinkedInHealth(h.deps);
    expect(r[0]).toMatchObject({ verdict: 'expiring', outcome: 'sent' });
    expect(h.mails).toHaveLength(2);
  });

  it('8 days out: nothing goes out', async () => {
    const h = harness([account({ access_token_expires_at: expiresIn(8) })]);
    const r = await runBrandLinkedInHealth(h.deps);
    expect(r[0]).toMatchObject({ verdict: 'ok', outcome: 'no_email_needed' });
    expect(h.mails).toHaveLength(0);
    expect(h.ledger.size).toBe(0);
  });

  it('needs_reconnect emails even with a far expiry', async () => {
    const h = harness([account({ status: 'needs_reconnect', access_token_expires_at: expiresIn(50) })]);
    const r = await runBrandLinkedInHealth(h.deps);
    expect(r[0]).toMatchObject({ verdict: 'needs_reconnect', outcome: 'sent' });
    expect(h.mails[0].text).toContain('needs reconnecting now');
  });

  it('a mail failure is logged with its error class, recorded failed, and the next run retries and sends once', async () => {
    const h = harness([account({ access_token_expires_at: expiresIn(7) })], { failMail: 1 });
    const first = await runBrandLinkedInHealth(h.deps);
    expect(first[0].outcome).toBe('failed');
    const err = h.logs.map((l) => JSON.parse(l)).find((l) => l.level === 'error');
    expect(err).toMatchObject({ event: 'brand_linkedin_reconnect_email_failed', error_class: 'SmtpTimeoutError', outcome: 'failure' });
    expect(JSON.stringify(err)).not.toContain('approver@example.test');
    const second = await runBrandLinkedInHealth(h.deps);
    expect(second[0].outcome).toBe('sent');
    const third = await runBrandLinkedInHealth(h.deps);
    expect(third[0].outcome).toBe('skipped');
    expect(h.mails).toHaveLength(1);
  });

  it('a plain Error is classed MailTransportError, never a bare "Error"', async () => {
    const h = harness([account({ access_token_expires_at: expiresIn(7) })]);
    h.deps.sendMail = async () => { throw new Error('boom'); };
    await runBrandLinkedInHealth(h.deps);
    expect(JSON.parse(h.logs[0]).error_class).toBe('MailTransportError');
  });

  it('the kill switch sends nothing and claims nothing', async () => {
    const h = harness([account({ access_token_expires_at: expiresIn(3) })], { killSwitch: true });
    const r = await runBrandLinkedInHealth(h.deps);
    expect(r[0].outcome).toBe('kill_switch');
    expect(h.mails).toHaveLength(0);
    expect(h.ledger.size).toBe(0);
  });

  it('a disabled sibling does not hide the connected account, and a disabled bound account gets no email', async () => {
    const h = harness([account({ access_token_expires_at: expiresIn(3) }), account({ id: ACC2, status: 'disabled', access_token_expires_at: expiresIn(1) })]);
    const r = await runBrandLinkedInHealth(h.deps);
    expect(r[0]).toMatchObject({ account_id: ACC, verdict: 'expiring', outcome: 'sent' });
    expect(h.mails).toHaveLength(1);
  });

  it('every log line and the ledger claim carry one correlation id per run', async () => {
    const h = harness([account({ access_token_expires_at: expiresIn(7) })], { failMail: 1 });
    const ids: Array<string | undefined> = [];
    const inner = h.deps.sendOnce;
    h.deps.sendOnce = (id, send) => { ids.push(id.correlationId); return inner(id, send); };
    h.deps.correlationId = () => 'corr-1';
    await runBrandLinkedInHealth(h.deps);
    expect(ids).toEqual(['corr-1']);
    expect(JSON.parse(h.logs[0]).correlation_id).toBe('corr-1');
    delete h.deps.correlationId;
    await runBrandLinkedInHealth(h.deps);
    expect(JSON.parse(h.logs[1]).correlation_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('no resolvable account: no email (the tab shows "no account")', async () => {
    const h = harness([account(), account({ id: ACC2 })]);
    const r = await runBrandLinkedInHealth(h.deps);
    expect(r[0]).toEqual({ brand_id: BRAND, account_id: null, verdict: 'no_account', outcome: 'no_account' });
    expect(h.mails).toHaveLength(0);
  });
});
