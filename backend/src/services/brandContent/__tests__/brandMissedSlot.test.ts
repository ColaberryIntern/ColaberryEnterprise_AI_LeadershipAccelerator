import {
  runMissedSlots, closeSlot, pastCutoff, isApprovedToPublish, reminderMail, APPROVAL_CUTOFF_MS, LOOKBACK_MS,
  type CutoffItem, type CutoffSlot, type MissedDeps,
} from '../missedSlot';
import { toneProblems } from '../approvalDigestMail';
import type { SendOnceResult } from '../../email/idempotentSend';

/**
 * BE4.3 (BCE-22): nothing unapproved goes out. The slot is at 12:15 Central on Tuesday 15 December 2026
 * (18:15 UTC). The fake clock is set 31, 30 and 29 minutes before it.
 */
const BRAND = '11111111-1111-4111-8111-111111111111';
const AT = '2026-12-15T18:15:00.000Z';
const before = (min: number, iso = AT) => new Date(Date.parse(iso) - min * 60_000);

type SendIdentity = Parameters<MissedDeps['sendOnce']>[0];
type Provider = { ok: boolean; messageId?: string; error?: string; errorClass?: string };

function setup(item: CutoffItem | null, over: Partial<MissedDeps> = {}, at = AT) {
  const slot: CutoffSlot & { reason?: string } = { id: 'slot-1', brand_id: BRAND, slot_key: 'pm', scheduled_for: new Date(at), state: item ? 'ready_for_review' : 'open', content_item_id: item?.id ?? null };
  const jobs = [{ item: item?.id, state: 'pending' }, { item: item?.id, state: 'retrying' }, { item: item?.id, state: 'published' }];
  const ledger = new Map<string, string>();
  const mails: Array<{ to: string; subject: string; text: string }> = [];
  const logs: string[] = [];
  const deps: MissedDeps = {
    now: () => before(30, at),
    dueSlots: async (now) => (['missed', 'skipped', 'published'].includes(slot.state)
      || slot.scheduled_for.getTime() > now.getTime() + APPROVAL_CUTOFF_MS
      || slot.scheduled_for.getTime() < now.getTime() - LOOKBACK_MS ? [] : [{ ...slot }]),
    item: async () => (item ? { ...item } : null),
    cancelJobs: jest.fn(async (id: string) => {
      let n = 0;
      for (const j of jobs) if (j.item === id && ['pending', 'retrying'].includes(j.state)) { j.state = 'cancelled'; n += 1; }
      return n;
    }),
    markMissed: jest.fn(async (_id: string, reason: string) => {
      if (['missed', 'skipped', 'published'].includes(slot.state)) return false;
      slot.state = 'missed'; slot.reason = reason; return true;
    }),
    approverOf: async () => null,
    recipientFor: async () => 'approver@example.com',
    brandName: async () => 'Split the Work',
    killSwitch: async () => false,
    sendOnce: jest.fn(async (id: SendIdentity, send: () => Promise<Provider>): Promise<SendOnceResult> => {
      const key = `${id.recipient}|${id.subject}|${id.businessEventId}`;
      if (ledger.get(key) === 'sent') return { outcome: 'skipped', reason: 'already_sent', idempotencyKey: key };
      const r = await send();
      ledger.set(key, r.ok ? 'sent' : 'failed');
      return r.ok ? { outcome: 'sent', ledgerId: 'l', idempotencyKey: key, messageId: r.messageId }
        : { outcome: 'failed', ledgerId: 'l', idempotencyKey: key, errorClass: r.errorClass ?? 'X', error: r.error ?? '' };
    }),
    sendMail: jest.fn(async (m) => { mails.push(m); return { messageId: 'm' }; }),
    appUrl: () => 'https://app.example',
    log: (l) => logs.push(l),
    correlationId: () => 'cid',
    ...over,
  };
  return { deps, slot, jobs, mails, logs };
}

const draft: CutoffItem = { id: 'item-1', status: 'ready_for_review', human_approved: false };
const approved: CutoffItem = { id: 'item-1', status: 'scheduled', human_approved: true };

describe('stop guard R5: a kill-switch block is a hold, never a send', () => {
  it.each(['blocked_by_kill_switch_unreadable', 'blocked_by_kill_switch'])('%s stub: the slot is still missed, the reminder is recorded failed, never sent', async (response) => {
    const { deps, slot } = setup(draft, { sendMail: jest.fn(async () => ({ response }) as never) });
    const [r] = await runMissedSlots(deps);
    expect(r).toMatchObject({ outcome: 'missed', reminder: 'failed' });
    expect(slot.state).toBe('missed');
    const send = (deps.sendOnce as jest.Mock).mock.results[0].value as Promise<{ outcome: string; errorClass?: string }>;
    await expect(send).resolves.toMatchObject({ outcome: 'failed', errorClass: 'AutomatedSendBlocked' });
  });
});

describe('the 30-minute rule', () => {
  it('at 31 minutes nothing happens', async () => {
    const { deps, slot, mails, jobs } = setup(draft);
    deps.now = () => before(31);
    expect(await runMissedSlots(deps)).toEqual([]);
    expect(slot.state).toBe('ready_for_review');
    expect(mails).toHaveLength(0);
    expect(jobs.map((j) => j.state)).toEqual(['pending', 'retrying', 'published']);
  });

  it('at 30 minutes: queued jobs cancelled, slot missed, one reminder', async () => {
    const { deps, slot, mails, jobs } = setup(draft);
    const [r] = await runMissedSlots(deps);
    expect(r).toMatchObject({ outcome: 'missed', jobs_cancelled: 2, reminder: 'sent' });
    expect(slot.state).toBe('missed');
    expect(slot.reason).toBe('Not approved 30 minutes before its time.');
    expect(jobs.map((j) => j.state)).toEqual(['cancelled', 'cancelled', 'published']); // what went out is history
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe('Missed: Split the Work, Tuesday, December 15 at 12:15 PM Central');
    expect(mails[0].text).toContain('was not approved 30 minutes before its time, so it will not go out');
  });

  it('a rerun sends no second reminder and changes nothing', async () => {
    const { deps, mails } = setup(draft);
    await runMissedSlots(deps);
    expect(await runMissedSlots(deps)).toEqual([]);
    expect(mails).toHaveLength(1);
  });

  it('two runs racing on one slot: only the one that marks it sends', async () => {
    const { deps, mails, slot } = setup(draft);
    const a = await closeSlot({ ...slot, scheduled_for: new Date(AT) }, deps, before(30), 'c1');
    const b = await closeSlot({ ...slot, scheduled_for: new Date(AT) }, deps, before(30), 'c2');
    expect([a.outcome, b.outcome]).toEqual(['missed', 'raced']);
    expect(mails).toHaveLength(1);
  });

  it('an approved, scheduled post is left alone', async () => {
    const { deps, slot, mails, jobs } = setup(approved);
    const [r] = await runMissedSlots(deps);
    expect(r.outcome).toBe('approved');
    expect(slot.state).toBe('ready_for_review');
    expect(mails).toHaveLength(0);
    expect(jobs[0].state).toBe('pending');
  });

  it('an approval invalidated at 29 minutes (edited: back to draft) leads to missed, not published', async () => {
    const { deps, slot, jobs } = setup({ id: 'item-1', status: 'draft', human_approved: false });
    deps.now = () => before(29);
    const [r] = await runMissedSlots(deps);
    expect(r.outcome).toBe('missed');
    expect(slot.state).toBe('missed');
    expect(jobs.filter((j) => j.state === 'pending' || j.state === 'retrying')).toHaveLength(0);
  });

  it('a scheduled status without a person\'s approval is not approved', async () => {
    const { deps, slot } = setup({ id: 'item-1', status: 'scheduled', human_approved: false });
    expect((await runMissedSlots(deps))[0].outcome).toBe('missed');
    expect(slot.state).toBe('missed');
  });

  it('an open slot with no post is missed too, with its own wording', async () => {
    const { deps, slot, mails } = setup(null);
    const [r] = await runMissedSlots(deps);
    expect(r).toMatchObject({ outcome: 'missed', jobs_cancelled: 0 });
    expect(slot.reason).toBe('No post 30 minutes before its time.');
    expect(mails[0].text).toContain('had no post 30 minutes before its time');
    expect(deps.cancelJobs).not.toHaveBeenCalled();
  });

  it('a slot whose time passed while the backend was down is still closed, within the 24-hour lookback', async () => {
    const { deps, slot } = setup(draft);
    deps.now = () => new Date(Date.parse(AT) + 6 * 3_600_000);
    expect((await runMissedSlots(deps))[0].outcome).toBe('missed');
    expect(slot.state).toBe('missed');
  });

  it('DST night: the cutoff is 30 real minutes before the instant, either side of the change', () => {
    const fallBack = '2026-11-01T07:30:00.000Z'; // 1:30 AM CST, after the 2:00 AM CDT rollback
    expect(pastCutoff(new Date(fallBack), before(31, fallBack))).toBe(false);
    expect(pastCutoff(new Date(fallBack), before(30, fallBack))).toBe(true);
    const springForward = '2026-03-08T08:30:00.000Z'; // 3:30 AM CDT, just after the jump
    expect(pastCutoff(new Date(springForward), before(31, springForward))).toBe(false);
    expect(pastCutoff(new Date(springForward), before(29, springForward))).toBe(true);
    expect(reminderMail('B', new Date(springForward), true, 'https://q').subject).toBe('Missed: B, Sunday, March 8 at 3:30 AM Central');
  });
});

describe('safety first, then the email', () => {
  it('a reminder that fails leaves the slot missed and the jobs cancelled, and is logged', async () => {
    const sendMail = jest.fn().mockRejectedValue(Object.assign(new Error('smtp'), { name: 'SmtpError' }));
    const { deps, slot, jobs, logs } = setup(draft, { sendMail });
    const [r] = await runMissedSlots(deps);
    expect(r).toMatchObject({ outcome: 'missed', reminder: 'failed' });
    expect(slot.state).toBe('missed');
    expect(jobs[0].state).toBe('cancelled');
    expect(logs.some((l) => JSON.parse(l).event === 'brand_missed_slot_reminder_failed' && JSON.parse(l).error_class === 'SmtpError')).toBe(true);
  });

  it('an approval racing the cutoff queues a job after the first cancel: it is cancelled too, nothing goes out', async () => {
    const { deps, slot, jobs } = setup(draft);
    const mark = deps.markMissed;
    deps.markMissed = jest.fn(async (id: string, reason: string) => {
      jobs.push({ item: 'item-1', state: 'pending' }); // the approval finished between our read and the mark
      return mark(id, reason);
    });
    const [r] = await runMissedSlots(deps);
    expect(r).toMatchObject({ outcome: 'missed', jobs_cancelled: 3 });
    expect(slot.state).toBe('missed');
    expect(jobs.filter((j) => j.state === 'pending' || j.state === 'retrying')).toHaveLength(0);
  });

  it('jobs are cancelled before the slot is marked, and the mail comes last', async () => {
    const { deps } = setup(draft);
    await runMissedSlots(deps);
    const order = [(deps.cancelJobs as jest.Mock).mock.invocationCallOrder[0], (deps.markMissed as jest.Mock).mock.invocationCallOrder[0], (deps.sendOnce as jest.Mock).mock.invocationCallOrder[0]];
    expect([...order].sort((x, y) => x - y)).toEqual(order);
  });

  it('the kill switch stops the email, never the close', async () => {
    const { deps, slot, mails } = setup(draft, { killSwitch: async () => true });
    expect((await runMissedSlots(deps))[0]).toMatchObject({ outcome: 'missed', reminder: 'kill_switch' });
    expect(slot.state).toBe('missed');
    expect(mails).toHaveLength(0);
  });

  it('a slot that fails is logged and the next one still runs', async () => {
    const { deps } = setup(draft);
    const good: CutoffSlot = { id: 'slot-2', brand_id: BRAND, slot_key: 'am', scheduled_for: new Date(AT), state: 'drafted', content_item_id: 'item-1' };
    deps.dueSlots = async () => [{ ...good, id: 'bad' }, good];
    deps.markMissed = jest.fn().mockRejectedValueOnce(Object.assign(new Error('db'), { name: 'SequelizeConnectionError' })).mockResolvedValueOnce(true);
    const out = await runMissedSlots(deps);
    expect(out.map((r) => r.outcome)).toEqual(['failed', 'missed']);
    expect(out[0].error_class).toBe('SequelizeConnectionError');
  });

  it('the brand\'s own name is data: a name with a banned word does not block the reminder', async () => {
    const { deps, slot, mails } = setup(draft, { brandName: async () => 'Free Stuff' });
    expect((await runMissedSlots(deps))[0]).toMatchObject({ outcome: 'missed', reminder: 'sent' });
    expect(slot.state).toBe('missed');
    expect(mails[0].subject).toContain('Free Stuff');
  });
});

describe('helpers', () => {
  it('isApprovedToPublish needs both a person\'s approval and an approved status', () => {
    expect(isApprovedToPublish(null)).toBe(false);
    expect(isApprovedToPublish({ id: 'i', status: 'scheduled', human_approved: true })).toBe(true);
    expect(isApprovedToPublish({ id: 'i', status: 'published', human_approved: true })).toBe(true);
    expect(isApprovedToPublish({ id: 'i', status: 'ready_for_review', human_approved: true })).toBe(false);
    expect(isApprovedToPublish({ id: 'i', status: 'scheduled', human_approved: false })).toBe(false);
  });

  it('the reminder is clean of dashes, emoji and the word "free" in both wordings', () => {
    expect(toneProblems(reminderMail('Split the Work', new Date(AT), true, 'https://q'))).toEqual([]);
    expect(toneProblems(reminderMail('Split the Work', new Date(AT), false, 'https://q'))).toEqual([]);
  });
});

describe('BE7.7 an approved post that failed to post: the approver is told, and pointed at a new time', () => {
  const failedPost: CutoffItem = { id: 'item-1', status: 'publish_failed', human_approved: true };
  const afterSlot = (min: number) => () => new Date(Date.parse(AT) + min * 60_000);

  it('the slot closes with its own reason, and ONE email says it did not post and links the queue', async () => {
    const { deps, slot, mails, logs } = setup(failedPost);
    deps.now = afterSlot(35);
    const [r] = await runMissedSlots(deps);
    expect(r).toMatchObject({ outcome: 'missed', reminder: 'sent' });
    expect(slot).toMatchObject({ state: 'missed', reason: 'Approved, but posting failed and it stopped trying.' });
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe('Did not post: Split the Work, Tuesday, December 15 at 12:15 PM Central');
    expect(mails[0].text).toContain('was approved, but posting it failed and it stopped trying. It will not go out late by itself.');
    expect(mails[0].text).toContain('Pick a new time for it in the queue: https://app.example/');
    expect(mails[0].text).not.toContain('not approved');
    expect(JSON.parse(logs[0]).context).toMatchObject({ failed_to_post: true, item_status: 'publish_failed' });
    // A rerun sends nothing more.
    expect(await runMissedSlots(deps)).toEqual([]);
    expect(mails).toHaveLength(1);
  });

  it('a post still retrying inside its window is approved: nothing is closed, nothing is sent', async () => {
    const { deps, slot, mails } = setup({ id: 'item-1', status: 'publishing', human_approved: true });
    deps.now = afterSlot(5);
    expect((await runMissedSlots(deps))[0].outcome).toBe('approved');
    expect(slot.state).not.toBe('missed');
    expect(mails).toHaveLength(0);
  });

  it('a failed post nobody approved keeps the "not approved" wording', async () => {
    const { deps, mails } = setup({ id: 'item-1', status: 'publish_failed', human_approved: false });
    deps.now = afterSlot(35);
    await runMissedSlots(deps);
    expect(mails[0].subject.startsWith('Missed:')).toBe(true);
  });

  it('the failed-post email is clean of dashes, emoji and the word "free"', () => {
    expect(toneProblems(reminderMail('Split the Work', new Date(AT), true, 'https://q', true))).toEqual([]);
  });
});
