import { leadIdOfRef, runAutoApproveTick, type AutoApproveRunDeps } from '../autoApproveRun';
import { AUTO_APPROVE_DEFAULTS, type AutoApproveSettings } from '../autoApproveSettings';
import type { AutoApproveCandidate } from '../autoApproveEligibility';
import type { EvidenceStanding } from '../../sendEmailEvidenceFloor';

/**
 * The 5-minute tick. Every rule is a gate it must pass in order; the order matters because the
 * cheap global stops (off, tripwires, floor, window, cap) must end the tick before any message is
 * read, and because at most one message may be approved per tick.
 */

// 10:00 CST on 2026-12-21, inside the send window.
const NOW = new Date('2026-12-21T16:00:00Z');
const ON: AutoApproveSettings = { ...AUTO_APPROVE_DEFAULTS, enabled: true, enabledAt: '2026-12-20T00:00:00.000Z' };
const MET = { meetsFloor: true } as EvidenceStanding;

const row = (id: string, over: Partial<AutoApproveCandidate> = {}): AutoApproveCandidate => ({
  id, composed_by: 'explorer_growth:day2', status: 'pending_approval', channel: 'email',
  created_at: new Date(NOW.getTime() - 3_600_000), expires_at: null, subject: 'Next step', body: '<p>Hi</p>',
  correlation_id: '1', recipient_ref: 'lead:42', draft_status: 'explorer_draft',
  quality_gate: { valid: true, issues: [] }, score: 32, ...over,
});

function deps(over: Partial<AutoApproveRunDeps> = {}) {
  const saved: AutoApproveSettings[] = [];
  const approved: string[] = [];
  const copies: string[] = [];
  const d: AutoApproveRunDeps = {
    now: () => NOW,
    withLock: async (fn) => ({ acquired: true, value: await fn() }),
    settings: async () => ON,
    saveSettings: async (s) => { saved.push(s); },
    standing: async () => MET,
    autoOutcomesSince: async () => ({ failedIds: [], sentLeadIds: [] }),
    // Every lead is a suspect, so the exact check sees each one (the production SQL narrows this).
    suspectLeads: async (ids) => ids,
    sendable: async () => ({ sendable: true }),
    autoSentToday: async () => 0,
    candidates: async () => [row('a')],
    guardBlock: async () => null,
    approve: async (id) => { approved.push(id); return { ok: true, id, status: 'sent' }; },
    sendCopy: async (id, to) => { copies.push(`${id}->${to}`); },
    log: () => undefined,
    ...over,
  };
  return { d, saved, approved, copies };
}

describe('happy path', () => {
  it('approves the first eligible message and sends Ali a copy', async () => {
    const { d, approved, copies } = deps();
    expect(await runAutoApproveTick({}, d)).toMatchObject({ outcome: 'sent', approvalId: 'a' });
    expect(approved).toEqual(['a']);
    expect(copies).toEqual(['a->ali@colaberry.com']);
  });

  it('approves at most one message per tick', async () => {
    const { d, approved } = deps({ candidates: async () => [row('a'), row('b'), row('c')] });
    await runAutoApproveTick({}, d);
    expect(approved).toEqual(['a']);
  });

  it('a dry run evaluates everything and approves nothing', async () => {
    const { d, approved } = deps();
    expect(await runAutoApproveTick({ dryRun: true }, d)).toMatchObject({ outcome: 'would_send', approvalId: 'a' });
    expect(approved).toEqual([]);
  });

  it('a failed copy is logged, never treated as a failed send', async () => {
    const { d, saved } = deps({ sendCopy: async () => { throw new Error('smtp'); } });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('sent');
    expect(saved).toEqual([]);
  });
});

describe('global stops end the tick before any message is read', () => {
  const noCandidates = () => { throw new Error('must not read candidates'); };

  it('off does nothing', async () => {
    const { d } = deps({ settings: async () => AUTO_APPROVE_DEFAULTS, candidates: noCandidates });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('off');
  });

  it('another instance holding the lock does nothing', async () => {
    const { d, approved } = deps({ withLock: async () => ({ acquired: false }) });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('skipped_lock');
    expect(approved).toEqual([]);
  });

  it('the floor is re-checked every tick', async () => {
    const { d } = deps({ standing: async () => ({ meetsFloor: false }) as EvidenceStanding, candidates: noCandidates });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('floor_not_met');
  });

  it('outside 8:00 to 19:00 Central does nothing', async () => {
    const late = new Date('2026-12-22T02:00:00Z'); // 20:00 CST
    const { d } = deps({ now: () => late, candidates: noCandidates });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('outside_window');
  });

  it('the daily cap stops it', async () => {
    const { d } = deps({ autoSentToday: async () => 3, candidates: noCandidates });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('daily_cap_reached');
  });
});

describe('tripwires switch it off and keep the reason', () => {
  it('a failed auto-send since it was switched on trips it', async () => {
    const { d, saved, approved } = deps({ autoOutcomesSince: async () => ({ failedIds: ['x'], sentLeadIds: [] }) });
    expect(await runAutoApproveTick({}, d)).toMatchObject({ outcome: 'tripped', trip: 'auto_send_failed' });
    expect(saved[0]).toMatchObject({ enabled: false, tripped: { reason: 'auto_send_failed' } });
    expect(approved).toEqual([]);
  });

  it('a person it emailed who became unsendable (unsubscribed, bounced) trips it', async () => {
    const { d, saved } = deps({
      autoOutcomesSince: async () => ({ failedIds: [], sentLeadIds: [7, 7] }),
      sendable: async () => ({ sendable: false, reason: 'unsubscribed' }),
    });
    expect(await runAutoApproveTick({}, d)).toMatchObject({ outcome: 'tripped', trip: 'recipient_became_unsendable' });
    expect(saved[0].tripped?.detail).toBe('1 (threshold 1), first lead 7: unsubscribed');
  });

  // 2026-12-26: at ~555 sends a day, the first unsubscribe must not stop every Explorer's email.
  it('at volume, trips on the trip percentage of the last 7 days of sends, not the first one', async () => {
    const sent = Array.from({ length: 500 }, (_, i) => i + 1); // 2% of 500 = 10
    const bad = new Set(sent.slice(0, 9));
    const nine = deps({
      autoOutcomesSince: async () => ({ failedIds: [], sentLeadIds: sent }),
      sendable: async (id) => (bad.has(id) ? { sendable: false, reason: 'unsubscribed' } : { sendable: true }),
    });
    expect((await runAutoApproveTick({}, nine.d)).outcome).toBe('sent');
    bad.add(10);
    const ten = deps({
      autoOutcomesSince: async () => ({ failedIds: [], sentLeadIds: sent }),
      sendable: async (id) => (bad.has(id) ? { sendable: false, reason: 'unsubscribed' } : { sendable: true }),
    });
    expect(await runAutoApproveTick({}, ten.d)).toMatchObject({ outcome: 'tripped', trip: 'recipient_became_unsendable' });
    expect(ten.saved[0].tripped?.detail).toMatch(/^10 \(threshold 10\)/);
  });

  it('failed sends trip on the same percentage', async () => {
    const sent = Array.from({ length: 196 }, (_, i) => i + 1);
    const three = deps({ autoOutcomesSince: async () => ({ failedIds: ['x', 'y', 'z'], sentLeadIds: sent }) }); // 199 -> 4
    expect((await runAutoApproveTick({}, three.d)).outcome).toBe('sent');
    const four = deps({ autoOutcomesSince: async () => ({ failedIds: ['w', 'x', 'y', 'z'], sentLeadIds: sent }) });
    expect(await runAutoApproveTick({}, four.d)).toMatchObject({ outcome: 'tripped', trip: 'auto_send_failed' });
  });

  it('looks back 7 days, or to when it was switched on if that is later', async () => {
    const seen: Date[] = [];
    const longAgo = deps({ settings: async () => ({ ...ON, enabledAt: '2026-11-01T00:00:00.000Z' }),
      autoOutcomesSince: async (since) => { seen.push(since); return { failedIds: [], sentLeadIds: [] }; } });
    await runAutoApproveTick({}, longAgo.d);
    expect(seen[0].toISOString()).toBe('2026-12-14T16:00:00.000Z');
    const recent = deps({ autoOutcomesSince: async (since) => { seen.push(since); return { failedIds: [], sentLeadIds: [] }; } });
    await runAutoApproveTick({}, recent.d);
    expect(seen[1].toISOString()).toBe('2026-12-20T00:00:00.000Z');
  });

  it('only the suspects are checked exactly', async () => {
    const checked: number[] = [];
    const { d } = deps({
      autoOutcomesSince: async () => ({ failedIds: [], sentLeadIds: [1, 2, 3] }),
      suspectLeads: async () => [2],
      sendable: async (id) => { checked.push(id); return { sendable: true }; },
    });
    await runAutoApproveTick({}, d);
    expect(checked).toEqual([2]);
  });
});

describe('copy mode (2026-12-26: a daily digest instead of a copy per send)', () => {
  it('digest mode sends no per-message copy', async () => {
    const { d, copies, approved } = deps({ settings: async () => ({ ...ON, copyMode: 'digest' }) });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('sent');
    expect(approved).toEqual(['a']);
    expect(copies).toEqual([]);
  });

  it('asks for candidates with the per-person cadence, so recently contacted people are never read', async () => {
    const asked: number[] = [];
    const { d } = deps({ settings: async () => ({ ...ON, perPersonDays: 4 }), candidates: async (_a, _n, days) => { asked.push(days); return [row('a')]; } });
    await runAutoApproveTick({}, d);
    expect(asked).toEqual([4]);
  });

  it('a delivery that fails during this tick trips it at once', async () => {
    const { d, saved } = deps({ approve: async (id) => ({ ok: false, id, status: 'failed' }) });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('delivery_failed');
    expect(saved[0]).toMatchObject({ enabled: false, tripped: { reason: 'auto_send_failed' } });
  });

  it('the kill switch withdrawing a send stops the tick without tripping', async () => {
    const { d, saved } = deps({ approve: async (id) => ({ ok: false, id, status: 'withdrawn' }) });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('delivery_failed');
    expect(saved).toEqual([]);
  });
});

describe('per-message refusals', () => {
  it('skips ineligible and guard-blocked rows and approves the next good one', async () => {
    const { d, approved } = deps({
      candidates: async () => [row('old', { body: 'Join us December 18' }), row('blocked'), row('good')],
      guardBlock: async (c) => (c.id === 'blocked' ? 'unsubscribed' : null),
    });
    const r = await runAutoApproveTick({}, d);
    expect(r).toMatchObject({ outcome: 'sent', approvalId: 'good', skipped: { names_a_past_date: 1, send_guard: 1 } });
    expect(approved).toEqual(['good']);
  });

  it('a person contacted too recently moves on to the next message', async () => {
    const { d } = deps({
      candidates: async () => [row('a'), row('b')],
      approve: async (id) => (id === 'a'
        ? { ok: false, id, status: 'pending_approval', refusal: 'person_contacted_too_recently' }
        : { ok: true, id, status: 'sent' }),
    });
    expect(await runAutoApproveTick({}, d)).toMatchObject({ outcome: 'sent', approvalId: 'b', skipped: { person_cadence: 1 } });
  });

  it('the 5-minute gap, the ceiling or the window refusing stops the tick', async () => {
    for (const refusal of ['sending_too_soon', 'daily_ceiling_reached', 'outside_send_window'] as const) {
      const { d, approved } = deps({
        candidates: async () => [row('a'), row('b')],
        approve: async (id) => { approved.push(id); return { ok: false, id, status: 'pending_approval', refusal }; },
      });
      expect((await runAutoApproveTick({}, d)).outcome).toBe('paced');
      expect(approved).toEqual(['a']);
    }
  });

  it('nothing eligible says so', async () => {
    const { d } = deps({ candidates: async () => [] });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('nothing_eligible');
  });
});

describe('leadIdOfRef', () => {
  it('reads lead ids and refuses anything else', () => {
    expect(leadIdOfRef('lead:12398')).toBe(12398);
    expect(leadIdOfRef('lead:abc')).toBeNull();
    expect(leadIdOfRef('')).toBeNull();
  });
});


describe('pacing dials reach the send', () => {
  it('a narrowed window stops the tick before any message is read', async () => {
    // NOW is 10:00 CST; a window opening at 11:00 excludes it.
    const { d, approved } = deps({ settings: async () => ({ ...ON, windowStartHour: 11 }) });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('outside_window');
    expect(approved).toEqual([]);
  });

  it('every dial is passed to the queue, which applies (and clamps) them', async () => {
    const seen: unknown[] = [];
    const { d } = deps({
      settings: async () => ({ ...ON, minGapMinutes: 20, perPersonDays: 7, windowStartHour: 9, windowEndHour: 17 }),
      approve: async (id, _note, stricter) => { seen.push(stricter); return { ok: true, id, status: 'sent' }; },
    });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('sent');
    expect(seen).toEqual([{ minGapMinutes: 20, perPersonDays: 7, windowStartHour: 9, windowEndHour: 17 }]);
  });
});

describe('schedule dials reach the tick (Ali, 2026-12-22: days, how often, spread)', () => {
  const noCandidates = () => { throw new Error('must not read candidates'); };

  it('does nothing on a day that is not chosen', async () => {
    // NOW is Monday; weekdays-only minus Monday.
    const { d } = deps({ settings: async () => ({ ...ON, activeDays: [2, 3, 4, 5] }), candidates: noCandidates });
    expect((await runAutoApproveTick({}, d)).outcome).toBe('not_a_send_day');
  });

  it('acts only on its check interval', async () => {
    // 10:00 is 120 minutes after 8:00: a 45-minute check skips it, a 30-minute check acts.
    const skip = deps({ settings: async () => ({ ...ON, checkEveryMinutes: 45 }), candidates: noCandidates });
    expect((await runAutoApproveTick({}, skip.d)).outcome).toBe('not_a_check_tick');
    const act = deps({ settings: async () => ({ ...ON, checkEveryMinutes: 30 }) });
    expect((await runAutoApproveTick({}, act.d)).outcome).toBe('sent');
  });

  it('waits for the next spread-out slot once one has gone today', async () => {
    // Cap 3 over 8-19: the 2nd send opens at 11:40, so at 10:00 with 1 sent it waits.
    const wait = deps({ autoSentToday: async () => 1, candidates: noCandidates });
    expect((await runAutoApproveTick({}, wait.d)).outcome).toBe('waiting_for_slot');
    const bunched = deps({ autoSentToday: async () => 1, settings: async () => ({ ...ON, spreadEvenly: false }) });
    expect((await runAutoApproveTick({}, bunched.d)).outcome).toBe('sent');
  });

  it('writes the schedule into the decision note', async () => {
    const notes: string[] = [];
    const { d } = deps({
      settings: async () => ({ ...ON, activeDays: [1, 2, 3, 4, 5], checkEveryMinutes: 30 }),
      approve: async (id, note) => { notes.push(note); return { ok: true, id, status: 'sent' }; },
    });
    await runAutoApproveTick({}, d);
    expect(notes[0]).toContain('days Mon/Tue/Wed/Thu/Fri, check every 30m, spread evenly');
  });
});
