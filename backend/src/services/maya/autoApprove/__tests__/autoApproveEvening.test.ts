import { endOfDayNote, withdrawUnsentExplorerDrafts, type EndOfDayDeps } from '../autoApproveEndOfDay';
import { centralDay, digestHtml, digestSendIdentity, digestSubject, sendDailyDigest, type DigestDeps, type DigestFacts } from '../autoApproveDigest';
import { AUTO_APPROVE_DEFAULTS, type AutoApproveSettings } from '../autoApproveSettings';

/**
 * The evening job (2026-12-26, "generation and sends match"): at 19:05 Central, withdraw the Explorer
 * email that did not go out today, then send the reviewer one digest instead of a copy per send.
 */

// 19:05 CST on 2026-12-26.
const EVENING = new Date('2026-12-27T01:05:00Z');
const ON: AutoApproveSettings = { ...AUTO_APPROVE_DEFAULTS, enabled: true, copyMode: 'digest', dailyCap: 50 };

describe('end of day: unsent Explorer email is withdrawn, never approved', () => {
  function eod(on: boolean) {
    const calls: Array<{ before: Date; note: string }> = [];
    let pending = 3;
    const d: EndOfDayDeps = {
      autoApproveOn: async () => on,
      withdrawPendingBefore: async (before, note) => { calls.push({ before, note }); const n = pending; pending = 0; return n; },
    };
    return { d, calls };
  }

  it('withdraws what is still pending, with a note saying why and what happens next', async () => {
    const { d, calls } = eod(true);
    expect(await withdrawUnsentExplorerDrafts(EVENING, d)).toEqual({ withdrawn: 3 });
    expect(calls[0].before).toEqual(EVENING);
    expect(calls[0].note).toMatch(/not sent by the end of its send day/);
    expect(calls[0].note).toMatch(/drafted again on their next turn/);
  });

  it('a second run withdraws nothing', async () => {
    const { d } = eod(true);
    await withdrawUnsentExplorerDrafts(EVENING, d);
    expect(await withdrawUnsentExplorerDrafts(EVENING, d)).toEqual({ withdrawn: 0 });
  });

  it('does nothing while auto-approval is off: a person working the queue keeps it', async () => {
    const { d, calls } = eod(false);
    expect(await withdrawUnsentExplorerDrafts(EVENING, d)).toEqual({ withdrawn: 0, skipped: 'auto_approve_off' });
    expect(calls).toEqual([]);
  });

  it('the note names the Central time', () => {
    expect(endOfDayNote(EVENING)).toMatch(/7:05/);
  });

  it('the production UPDATE writes only withdrawn, from pending, on Explorer email, with no decider', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'autoApproveEndOfDay.ts'), 'utf8') as string;
    const sql = src.slice(src.indexOf('UPDATE maya_outbound_approvals'), src.indexOf('RETURNING'));
    expect(sql).toMatch(/SET status = 'withdrawn'/);
    expect(sql).toMatch(/WHERE status = 'pending_approval' AND composed_by LIKE 'explorer_growth:%'/);
    expect(sql).not.toMatch(/decided_by|'sent'|'sending'|'approved'/);
  });
});

describe('the daily digest', () => {
  const facts: DigestFacts = {
    day: '2026-12-26', sent: 48, failed: 1, withdrawnUnsent: 9, stillPending: 0, becameUnsendable: 2, repliedToday: 3,
    samples: [{ recipient: 'a<b>@example.com', deliveredAt: new Date('2026-12-26T15:01:00Z'), subject: 'Your <next> step', body: '<p>Hi there</p>' }],
  };

  it('dedups on the day key but gives the ledger a real UUID correlation id (live 2026-12-27 failure)', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const a = digestSendIdentity('r@example.com', 'subj', 'maya-auto-digest-2026-12-27');
    const b = digestSendIdentity('r@example.com', 'subj', 'maya-auto-digest-2026-12-27');
    expect(a.businessEventId).toBe('maya-auto-digest-2026-12-27');
    expect(a.correlationId).toMatch(uuid);
    expect(a.correlationId).not.toBe(b.correlationId);
    expect({ ...a, correlationId: '' }).toEqual({ ...b, correlationId: '' });
  });

  function digest(s: AutoApproveSettings, f: DigestFacts = facts) {
    const sent: Array<{ to: string; subject: string; html: string; key: string }> = [];
    const d: DigestDeps = {
      settings: async () => s,
      facts: async () => f,
      panelUrl: async () => 'https://example.test/admin/outbound-approvals',
      send: async (to, subject, html, key) => { sent.push({ to, subject, html, key }); },
    };
    return { d, sent };
  }

  it('sends one digest a day, keyed to the Central date, to the copy address', async () => {
    const { d, sent } = digest(ON);
    expect(await sendDailyDigest(EVENING, d)).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'ali@colaberry.com', key: 'maya-auto-digest-2026-12-26' });
  });

  it('keeps the counts out of the subject, so a re-run cannot pass the send-once key with a new subject', () => {
    expect(digestSubject(facts)).toBe('[Maya daily digest] Explorer emails for 2026-12-26');
    const later: DigestFacts = { ...facts, sent: 49 };
    expect(digestSubject(later)).toBe(digestSubject(facts));
  });

  it('carries every total, the switch state and the samples, escaping what it did not write', () => {
    const html = digestHtml(facts, ON, 'https://example.test/x');
    for (const t of ['48', '1', '9', '2', '3', 'daily cap 50']) expect(html).toContain(t);
    expect(html).toContain('a&lt;b&gt;@example.com');
    expect(html).toContain('Your &lt;next&gt; step');
    expect(html).toContain('<p>Hi there</p>');
    expect(digestHtml(facts, { ...ON, enabled: false, tripped: { reason: 'auto_send_failed', at: 'x', detail: '3 failed' } }, 'u'))
      .toContain('OFF: tripped (auto_send_failed, 3 failed)');
  });

  it('sends nothing when copies are off, in per-send mode, or on a day nothing was auto-decided', async () => {
    expect(await sendDailyDigest(EVENING, digest({ ...ON, copyToReviewer: false }).d)).toBe('copies_off');
    expect(await sendDailyDigest(EVENING, digest({ ...ON, copyMode: 'each' }).d)).toBe('not_digest_mode');
    expect(await sendDailyDigest(EVENING, digest(ON, { ...facts, sent: 0, failed: 0 }).d)).toBe('nothing_today');
  });

  it('reads the day on the Chicago calendar', () => {
    expect(centralDay(EVENING)).toBe('2026-12-26');
  });
});
