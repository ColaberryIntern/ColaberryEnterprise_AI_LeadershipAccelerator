import weeklySlots from '../seedData/weekly_slots.json';
import { runApprovalDigest, isDue, actionsFor, LINK_CUTOFF_MS, type DigestDeps, type DigestRow } from '../approvalDigest';
import { renderDigest, toneProblems, dayLabel, clockLabel } from '../approvalDigestMail';
import type { QueueSlot, QueueWeek, SlotState } from '../approvalQueue';
import type { ProgramView } from '../programStore';
import type { MintInput } from '../actionTokens';
import type { SendOnceResult } from '../../email/idempotentSend';

type SendIdentityLite = Parameters<DigestDeps['sendOnce']>[0];
type ProviderLite = { ok: boolean; messageId?: string; error?: string; errorClass?: string };

/**
 * BE4.2 (BCE-20): the 6:00 PM Central email with tomorrow's posts. Monday 14 December 2026, Central is UTC-6, so
 * 18:05 Central is 00:05 UTC on the 15th. Tomorrow (Tuesday 15th) has two slots: 07:45 and 12:15 Central.
 */
const BRAND = '11111111-1111-4111-8111-111111111111';
const BRAND_B = '22222222-2222-4222-8222-222222222222';
const AT = (central: string) => new Date(`2026-12-14T${central}:00-06:00`);
const NOW = AT('18:05');
const AM_UTC = '2026-12-15T13:45:00.000Z';
const PM_UTC = '2026-12-15T18:15:00.000Z';

const program = (brandId = BRAND, over: Record<string, unknown> = {}): ProgramView => ({
  id: `p-${brandId}`, tenant_id: 't', brand_id: brandId, updated_at: '2026-12-01T00:00:00Z',
  fields: { slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: weeklySlots.slots }, enabled: true, approver_admin_id: null, digest_time_local: '18:00', ...over },
});

const slot = (key: 'am' | 'pm', state: SlotState, body: string | null = `The ${key} post body.`, over: Partial<QueueSlot> = {}): QueueSlot => ({
  id: `slot-${key}`, local_date: '2026-12-15', slot_key: key, scheduled_for: key === 'am' ? AM_UTC : PM_UTC, pillar: 'build', format: 'text', state,
  item: body === null ? null : { id: `item-${key}`, status: 'ready_for_review', revision: 2, title: null, body, scheduled_for: null, media: [] },
  ...over,
});

function setup(slots: QueueSlot[], over: Partial<DigestDeps> = {}) {
  const rows: DigestRow[] = [];
  const ledger = new Map<string, 'sent' | 'failed'>();
  const minted: MintInput[] = [];
  const mails: Array<{ to: string; subject: string; text: string }> = [];
  const logs: string[] = [];
  const week: QueueWeek = { brand_id: BRAND, week_start: '2026-12-14', today: '2026-12-14', today_slots: [], week: slots };
  const deps: DigestDeps = {
    now: () => NOW,
    programs: async () => [program()],
    brandName: async () => 'Split the Work',
    readWeek: jest.fn(async () => week),
    digestExists: async (b, d) => rows.some((r) => r.brand_id === b && r.digest_date === d),
    recordDigest: jest.fn(async (r: DigestRow) => { if (!rows.some((x) => x.brand_id === r.brand_id && x.digest_date === r.digest_date)) rows.push(r); }),
    recipientFor: async () => ({ email: 'approver@example.com', adminId: null }),
    mint: jest.fn(async (input: MintInput) => { minted.push(input); return `tok${minted.length}`; }),
    killSwitch: async () => false,
    sendOnce: jest.fn(async (id: SendIdentityLite, send: () => Promise<ProviderLite>): Promise<SendOnceResult> => {
      const key = `${id.recipient}|${id.subject}|${id.businessEventId}`;
      if (ledger.get(key) === 'sent') return { outcome: 'skipped', reason: 'already_sent', idempotencyKey: key };
      const r = await send();
      ledger.set(key, r.ok ? 'sent' : 'failed');
      return r.ok ? { outcome: 'sent', ledgerId: 'l', idempotencyKey: key, messageId: r.messageId }
        : { outcome: 'failed', ledgerId: 'l', idempotencyKey: key, errorClass: r.errorClass ?? 'X', error: r.error ?? '' };
    }),
    sendMail: jest.fn(async (m) => { mails.push(m); return { messageId: `msg-${mails.length}` }; }),
    appUrl: () => 'https://app.example',
    log: (l) => logs.push(l),
    correlationId: () => 'cid-1',
    ...over,
  };
  return { deps, rows, minted, mails, logs, ledger };
}

describe('stop guard R5: a kill-switch block is a hold, never a send', () => {
  it.each(['blocked_by_kill_switch_unreadable', 'blocked_by_kill_switch'])('%s stub: the ledger records failed (AutomatedSendBlocked) and no digest row is written', async (response) => {
    const { deps, rows, ledger } = setup([slot('am', 'ready_for_review')], { sendMail: jest.fn(async () => ({ response }) as never) });
    const [r] = await runApprovalDigest(deps);
    expect(r).toMatchObject({ outcome: 'failed', error_class: 'AutomatedSendBlocked' });
    expect([...ledger.values()]).toEqual(['failed']);
    expect(rows).toHaveLength(0);
  });
});

describe('the evening email', () => {
  it('normal: both posts in full, three links each bound to the shown revision, one row with the item ids', async () => {
    const { deps, rows, minted, mails } = setup([slot('am', 'ready_for_review'), slot('pm', 'drafted')]);
    const [r] = await runApprovalDigest(deps);
    expect(r).toMatchObject({ outcome: 'sent', digest_date: '2026-12-14', all_approved: false });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe('approver@example.com');
    expect(mails[0].subject).toBe("Tomorrow's posts for Split the Work: Tuesday, December 15");
    expect(mails[0].text).toContain('The am post body.');
    expect(mails[0].text).toContain('The pm post body.');
    expect(mails[0].text).toContain('1. 7:45 AM Central.');
    expect(mails[0].text).toContain('2. 12:15 PM Central.');
    expect(mails[0].text.match(/^Approve: https:\/\/app\.example\/api\/content-action\/tok\d$/gm)).toHaveLength(2);
    expect(mails[0].text.match(/^(Edit|Skip): /gm)).toHaveLength(4);
    expect(mails[0].text).toContain('Queue: https://app.example/admin/marketing/brand-engine');
    expect(minted).toHaveLength(6);
    expect(minted.every((m) => m.revision === 2 && m.actor.email === 'approver@example.com')).toBe(true);
    expect(minted.find((m) => m.slotId === 'slot-am')?.notAfter?.toISOString()).toBe(new Date(Date.parse(AM_UTC) - LINK_CUTOFF_MS).toISOString());
    expect(rows).toEqual([{ brand_id: BRAND, digest_date: '2026-12-14', sent_at: NOW, message_ref: 'msg-1', item_ids: ['item-am', 'item-pm'] }]);
  });

  it('both approved: one line, no links minted', async () => {
    const { deps, minted, mails } = setup([slot('am', 'approved'), slot('pm', 'scheduled')]);
    const [r] = await runApprovalDigest(deps);
    expect(r).toMatchObject({ outcome: 'sent', all_approved: true });
    expect(mails[0].text.split('\n')[0]).toBe('Both posts for Tuesday, December 15 (7:45 AM and 12:15 PM Central) are approved. Nothing to do.');
    expect(mails[0].text).not.toMatch(/Approve:|Edit:|Skip:/);
    expect(minted).toHaveLength(0);
  });

  it('an open slot is named at the top and gets no links', async () => {
    const { deps, minted, mails } = setup([slot('am', 'ready_for_review'), slot('pm', 'open', null)]);
    await runApprovalDigest(deps);
    expect(mails[0].text).toMatch(/^Open slot with no post yet: 12:15 PM \(.+\) Central\.$/m);
    expect(mails[0].text).toContain('2. 12:15 PM Central.');
    expect(mails[0].text).toContain('Open: no post yet.');
    expect(minted.every((m) => m.slotId === 'slot-am')).toBe(true);
  });

  it('a missing slot (no row for the grid time) is named too', async () => {
    const { deps, mails } = setup([slot('pm', 'ready_for_review')]);
    await runApprovalDigest(deps);
    expect(mails[0].text).toContain('Missing: no slot was planned for this time.');
    expect(mails[0].text).toMatch(/^Open slot with no post yet: 7:45 AM/m);
  });

  it('an approved post still gets Edit and Skip; a skipped one gets nothing and its text is not repeated', async () => {
    const { deps, minted, mails } = setup([slot('am', 'approved'), slot('pm', 'skipped')]);
    await runApprovalDigest(deps);
    expect(minted.map((m) => `${m.slotId}:${m.action}`)).toEqual(['slot-am:edit', 'slot-am:skip']);
    expect(mails[0].text).toContain('Skipped.');
    expect(mails[0].text).not.toContain('The pm post body.');
  });

  it('media is described in words, never as a signed link', async () => {
    const s = slot('am', 'ready_for_review');
    s.item!.media = [{ url: 'https://signed.example/x?sig=secret', mime_type: 'image/png', alt_text: 'The four steps', position: 0 }];
    const { deps, mails } = setup([s, slot('pm', 'ready_for_review')]);
    await runApprovalDigest(deps);
    expect(mails[0].text).toContain('Media: 1 attached (image). See them in the queue.');
    expect(mails[0].text).toContain('1. The four steps');
    expect(mails[0].text).not.toContain('sig=secret');
  });

  it('a post already inside its 30-minute cutoff is listed with no links', async () => {
    const late = slot('pm', 'ready_for_review', 'Just after midnight.', { id: 'slot-x', slot_key: 'x1', scheduled_for: '2026-12-15T06:20:00.000Z' }); // 00:20 Central
    const { deps, minted, mails } = setup([slot('am', 'ready_for_review'), slot('pm', 'ready_for_review'), late]);
    deps.now = () => AT('23:55');
    await runApprovalDigest(deps);
    expect(mails[0].text).toContain('Just after midnight.');
    expect(minted.some((m) => m.slotId === 'slot-x')).toBe(false);
    expect(minted).toHaveLength(6);
  });

  it('a post moved onto tomorrow outside the grid is still listed, at its own time', async () => {
    const extra = slot('pm', 'ready_for_review', 'Moved post.', { id: 'slot-x', slot_key: 'x1', scheduled_for: '2026-12-15T21:00:00.000Z' });
    const { deps, mails } = setup([slot('am', 'ready_for_review'), slot('pm', 'ready_for_review'), extra]);
    await runApprovalDigest(deps);
    expect(mails[0].text).toContain('3. 3:00 PM Central.');
    expect(mails[0].text).toContain('Moved post.');
  });
});

describe('the comment links (BE6.4, BCE-47)', () => {
  const links = [{ network: 'youtube' as const, label: 'The Split', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', published_at: '2026-12-13T15:00:00.000Z' }];

  it('lists recent posts and videos to open, even when both posts are approved; links only, no replies', async () => {
    const commentLinks = jest.fn(async () => links);
    const { deps, mails } = setup([slot('am', 'approved'), slot('pm', 'scheduled')], { commentLinks });
    const [r] = await runApprovalDigest(deps);
    expect(r.outcome).toBe('sent');
    expect(commentLinks).toHaveBeenCalledWith(BRAND, NOW);
    expect(mails[0].text).toContain('Comments to read and answer yourself (the engine never replies): 1 from the last 7 days.');
    expect(mails[0].text).toContain('- YouTube, 2026-12-13, The Split: https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(mails[0].text).not.toContain('Nothing to do.');
  });

  it('a failed comment read is logged and the email still goes without the section', async () => {
    const { deps, mails, logs } = setup([slot('am', 'ready_for_review'), slot('pm', 'drafted')], { commentLinks: async () => { throw Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }); } });
    const [r] = await runApprovalDigest(deps);
    expect(r.outcome).toBe('sent');
    expect(mails[0].text).not.toContain('Comments to read');
    expect(logs.some((l) => l.includes('brand_approval_digest_comments_failed') && l.includes('SequelizeConnectionError'))).toBe(true);
  });
});

describe('idempotency and failure', () => {
  it('run twice sends once', async () => {
    const { deps, mails, rows } = setup([slot('am', 'ready_for_review'), slot('pm', 'ready_for_review')]);
    await runApprovalDigest(deps);
    const [again] = await runApprovalDigest(deps);
    expect(again.outcome).toBe('already_sent');
    expect(mails).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });

  it('mail failure leaves no row, logs the class, and the next tick sends', async () => {
    const sendMail = jest.fn().mockRejectedValueOnce(Object.assign(new Error('smtp 421'), { name: 'SmtpError' })).mockResolvedValueOnce({ messageId: 'm2' });
    const { deps, rows, logs } = setup([slot('am', 'ready_for_review'), slot('pm', 'ready_for_review')], { sendMail });
    const [r] = await runApprovalDigest(deps);
    expect(r).toMatchObject({ outcome: 'failed', error_class: 'SmtpError' });
    expect(rows).toHaveLength(0);
    expect(logs.some((l) => JSON.parse(l).event === 'brand_approval_digest_failed' && JSON.parse(l).error_class === 'SmtpError')).toBe(true);
    const [retry] = await runApprovalDigest(deps);
    expect(retry.outcome).toBe('sent');
    expect(rows).toHaveLength(1);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it('a row write that fails after the mail went: the next tick records it and sends nothing new', async () => {
    const { deps, rows, mails } = setup([slot('am', 'ready_for_review'), slot('pm', 'ready_for_review')]);
    const record = deps.recordDigest;
    deps.recordDigest = jest.fn().mockRejectedValueOnce(Object.assign(new Error('db'), { name: 'SequelizeConnectionError' })).mockImplementation(record);
    const [first] = await runApprovalDigest(deps);
    expect(first).toMatchObject({ outcome: 'failed', error_class: 'SequelizeConnectionError' });
    const [second] = await runApprovalDigest(deps);
    expect(second.outcome).toBe('skipped');
    expect(mails).toHaveLength(1);
    expect(rows).toHaveLength(1);
    expect(rows[0].message_ref).toBeNull();
  });

  it('before the digest time nothing is read or sent; at it, it sends', async () => {
    const { deps, mails } = setup([slot('am', 'ready_for_review'), slot('pm', 'ready_for_review')]);
    deps.now = () => AT('17:59');
    expect((await runApprovalDigest(deps))[0].outcome).toBe('not_yet');
    expect(deps.readWeek).not.toHaveBeenCalled();
    deps.now = () => AT('18:00');
    expect((await runApprovalDigest(deps))[0].outcome).toBe('sent');
    expect(mails).toHaveLength(1);
  });

  it('a disabled program, the kill switch, and a day with no slots send nothing', async () => {
    const a = setup([slot('am', 'ready_for_review')], { programs: async () => [program(BRAND, { enabled: false })] });
    expect((await runApprovalDigest(a.deps))[0].outcome).toBe('disabled');
    const b = setup([slot('am', 'ready_for_review')], { killSwitch: async () => true });
    expect((await runApprovalDigest(b.deps))[0].outcome).toBe('kill_switch');
    const noTuesday = weeklySlots.slots.filter((s) => s.day !== 'tue');
    const c = setup([], { programs: async () => [program(BRAND, { slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: noTuesday } })] });
    expect((await runApprovalDigest(c.deps))[0].outcome).toBe('nothing_tomorrow');
    expect([...a.mails, ...b.mails, ...c.mails]).toHaveLength(0);
    expect([...a.rows, ...b.rows, ...c.rows]).toHaveLength(0);
  });

  it('one brand failing does not stop the next', async () => {
    const { deps, mails } = setup([slot('am', 'ready_for_review'), slot('pm', 'ready_for_review')], { programs: async () => [program(BRAND_B), program(BRAND)] });
    deps.readWeek = jest.fn(async (b: string) => {
      if (b === BRAND_B) throw Object.assign(new Error('boom'), { name: 'SequelizeDatabaseError' });
      return { brand_id: BRAND, week_start: '2026-12-14', today: '2026-12-14', today_slots: [], week: [slot('am', 'ready_for_review'), slot('pm', 'ready_for_review')] };
    });
    const out = await runApprovalDigest(deps);
    expect(out.map((r) => r.outcome)).toEqual(['failed', 'sent']);
    expect(out[0].error_class).toBe('SequelizeDatabaseError');
    expect(mails).toHaveLength(1);
  });
});

describe('tone rules', () => {
  const STATES: SlotState[] = ['open', 'planned', 'drafted', 'needs_media', 'ready_for_review', 'approved', 'scheduled', 'published', 'skipped', 'missed'];

  it.each(STATES)('our own words are clean with a slot in state %s', async (state) => {
    const { deps, mails } = setup([slot('am', state, state === 'open' ? null : 'Body.'), slot('pm', 'ready_for_review', 'Body two.')]);
    await runApprovalDigest(deps);
    expect(toneProblems(mails[0])).toEqual([]);
  });

  it('the all-approved line and the missing line are clean too', () => {
    const grid = { slot_key: 'am', local_time: '07:45', label: 'Teardown', pillar: 'p', format: 'text' };
    expect(toneProblems(renderDigest({ brandName: 'B', date: '2026-12-15', queueUrl: 'https://q', entries: [{ grid, slot: null, links: {} }] }))).toEqual([]);
    expect(toneProblems(renderDigest({ brandName: 'B', date: '2026-12-15', queueUrl: 'https://q', entries: [{ grid, slot: slot('am', 'approved'), links: {} }] }))).toEqual([]);
  });

  it('a post body is quoted exactly as it will publish, even one that breaks a rule, and the mail still goes', async () => {
    const { deps, mails } = setup([slot('am', 'drafted', 'Draft with an em dash \u2014 still shown.'), slot('pm', 'ready_for_review')]);
    const [r] = await runApprovalDigest(deps);
    expect(r.outcome).toBe('sent');
    expect(mails[0].text).toContain('Draft with an em dash \u2014 still shown.');
  });

  it('data never blocks the email: a brand name and an image description with banned words are quoted', async () => {
    const s = slot('am', 'ready_for_review');
    s.item!.media = [{ url: null, mime_type: 'image/png', alt_text: 'Steps \u2014 one to four', position: 0 }];
    const { deps, mails } = setup([s, slot('pm', 'ready_for_review')], { brandName: async () => 'Free \u2014 Stuff' });
    expect((await runApprovalDigest(deps))[0].outcome).toBe('sent');
    expect(mails[0].subject).toContain('Free \u2014 Stuff');
  });

  it('our own copy breaking a rule is refused as a ContractViolation and nothing is sent', async () => {
    const labelled = weeklySlots.slots.map((x) => (x.day === 'tue' && x.slot_key === 'pm' ? { ...x, label: 'Free \u2014 webinar' } : x));
    const { deps, mails, rows, logs } = setup([slot('am', 'ready_for_review'), slot('pm', 'ready_for_review')], { programs: async () => [program(BRAND, { slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: labelled } })] });
    const [r] = await runApprovalDigest(deps);
    expect(r).toMatchObject({ outcome: 'tone_refused', error_class: 'ContractViolation' });
    expect(mails).toHaveLength(0);
    expect(rows).toHaveLength(0);
    expect(JSON.parse(logs[0]).context.problems).toEqual(['em or en dash', 'banned price word']);
  });

  it('checks emoji, and ignores a token inside a link', () => {
    expect(toneProblems({ subject: 's', text: 'Nice \u{1F680}' })).toEqual(['emoji']);
    expect(toneProblems({ subject: 's', text: 'Approve: https://a.example/api/content-action/ab-free-cd' })).toEqual([]);
  });
});

describe('helpers', () => {
  it('labels days and clocks', () => {
    expect(dayLabel('2026-12-15')).toBe('Tuesday, December 15');
    expect(dayLabel('2027-01-01')).toBe('Friday, January 1');
    expect(clockLabel('00:05')).toBe('12:05 AM');
    expect(clockLabel('12:15')).toBe('12:15 PM');
    expect(clockLabel('07:45')).toBe('7:45 AM');
  });

  it('isDue reads Central wall time across DST, and falls back to 18:00 for a bad setting', () => {
    expect(isDue('18:30', AT('18:15'))).toBe(false);
    expect(isDue('18:30', AT('18:30'))).toBe(true);
    expect(isDue('nonsense', AT('17:59'))).toBe(false);
    expect(isDue(undefined, AT('18:00'))).toBe(true);
    expect(isDue('18:00', new Date('2026-07-01T23:00:00Z'))).toBe(true); // 18:00 CDT
    expect(isDue('18:00', new Date('2026-07-01T22:59:00Z'))).toBe(false);
  });

  it('actionsFor: approve only where approving makes sense', () => {
    expect(actionsFor(null)).toEqual([]);
    expect(actionsFor(slot('am', 'open', null))).toEqual([]);
    expect(actionsFor(slot('am', 'ready_for_review'))).toEqual(['approve', 'edit', 'skip']);
    expect(actionsFor(slot('am', 'needs_media'))).toEqual(['edit', 'skip']);
    expect(actionsFor(slot('am', 'published'))).toEqual([]);
  });
});
