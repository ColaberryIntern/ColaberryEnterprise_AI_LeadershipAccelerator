import {
  DEFAULT_STATES, parseRecord, promoteMayaCapability, resolveAllMayaModes, resolveMayaMode, revertMayaCapability,
  PromotionReviewError, type MayaPromotionDeps, type PromotionRecord,
} from '../mayaPromotion';
import type { MayaCapability, MayaEnablement } from '../../mayaEnablement';
import { evaluateStanding } from '../sendEmailEvidenceFloor';

/**
 * M37 - the shadow-to-live switch. Every acceptance criterion of the ticket is a test here:
 *   - each capability promotes independently
 *   - promote, verify, revert, verify again (the cycle)
 *   - the kill switch silences her immediately, and an unreadable switch counts as on
 *   - no promotion without human review (reviewer + note), and no promotion by default
 * The settings row is an in-memory value: these tests are about decisions, not Postgres.
 */

function harness(over: Partial<MayaPromotionDeps> & { m29On?: boolean; stored?: unknown } = {}) {
  let stored: unknown = over.stored ?? null;
  const writes: PromotionRecord[] = [];
  const m29On = over.m29On ?? false;
  const deps: MayaPromotionDeps = {
    killSwitchActive: async () => false,
    chatEnabled: () => true,
    readRecord: async () => stored,
    writeRecord: async (v) => { stored = v; writes.push(v); },
    m29: async (cap: MayaCapability): Promise<MayaEnablement> => (m29On
      ? { capability: cap, enabled: true, reason: 'enabled' }
      : { capability: cap, enabled: false, reason: 'growth_flag_off:journeyExecution' }),
    // The evidence floor is MET here. This suite is not about the floor, and a short
    // standing would make its promotions fail for a reason it is not testing. The floor
    // itself is covered in sendEmailEvidenceFloor.test.ts and mayaPromotionEvidenceFloor.test.ts.
    sendEmailEvidence: async () => evaluateStanding({ decisions: 20, rejections: 5 }),
    now: () => new Date('2026-11-09T15:00:00Z'),
    ...over,
  };
  return { deps, writes, get stored() { return stored; } };
}

const review = { reviewerId: 'ali@colaberry.com', reviewNote: 'Reviewed shadow output for a week' };

describe('resolveMayaMode defaults (Q2: A)', () => {
  it('starts the DM reply live and everything else in shadow, with no stored record', async () => {
    const { deps } = harness();
    const modes = Object.fromEntries((await resolveAllMayaModes(deps)).map((m) => [m.capability, m]));
    expect(modes.respondToExplorerDm).toMatchObject({ mode: 'live', reason: 'default_live' });
    expect(modes.sendInAppWelcome).toMatchObject({ mode: 'shadow', reason: 'not_promoted' });
    expect(modes.createJourneyHandoff).toMatchObject({ mode: 'shadow', reason: 'not_promoted' });
    expect(modes.readPerson360).toMatchObject({ mode: 'shadow', reason: 'not_promoted' });
    // T8, 2026-11-15: `review`, not `shadow`. A review row is a message with a decision waiting
    // on it; a shadow row is an artifact nobody is asked to look at. The thing that has not
    // changed is that neither one sends.
    expect(modes.sendEmail).toMatchObject({ mode: 'review', reason: 'default_review' });
    expect(DEFAULT_STATES.respondToExplorerDm).toBe('live');
  });

  it('keeps the DM reply live even though every M29 flag is off (production today)', async () => {
    const m29 = jest.fn();
    const { deps } = harness({ m29 });
    expect((await resolveMayaMode('respondToExplorerDm', deps)).mode).toBe('live');
    expect(m29).not.toHaveBeenCalled();
  });

  it('turns the DM reply off when ENABLE_CHAT is off', async () => {
    const { deps } = harness({ chatEnabled: () => false });
    expect(await resolveMayaMode('respondToExplorerDm', deps)).toMatchObject({ mode: 'off', reason: 'chat_off' });
  });
});

describe('the kill switch silences every capability', () => {
  it('on -> off for all four, regardless of promotion', async () => {
    const t = harness({ m29On: true });
    for (const cap of ['sendInAppWelcome', 'createJourneyHandoff', 'readPerson360'] as const) await promoteMayaCapability(cap, review, t.deps);
    t.deps.killSwitchActive = async () => true;
    for (const m of await resolveAllMayaModes(t.deps)) expect(m).toMatchObject({ mode: 'off', reason: 'kill_switch' });
  });

  it('unreadable switch fails CLOSED', async () => {
    const { deps } = harness({ killSwitchActive: async () => { throw new Error('db down'); } });
    for (const m of await resolveAllMayaModes(deps)) expect(m).toMatchObject({ mode: 'off', reason: 'kill_switch_unreadable' });
  });

  it('unreadable promotion record fails CLOSED', async () => {
    const { deps } = harness({ readRecord: async () => { throw new Error('db down'); } });
    expect(await resolveMayaMode('respondToExplorerDm', deps)).toMatchObject({ mode: 'off', reason: 'promotion_unreadable' });
  });
});

describe('promotion requires a human review', () => {
  it('rejects a promotion with no note or no reviewer, and stores nothing', async () => {
    const t = harness({ m29On: true });
    await expect(promoteMayaCapability('sendInAppWelcome', { reviewerId: 'ali@colaberry.com', reviewNote: '  ' }, t.deps)).rejects.toBeInstanceOf(PromotionReviewError);
    await expect(promoteMayaCapability('sendInAppWelcome', { reviewerId: '', reviewNote: 'looks fine' }, t.deps)).rejects.toBeInstanceOf(PromotionReviewError);
    expect(t.writes).toHaveLength(0);
    expect((await resolveMayaMode('sendInAppWelcome', t.deps)).mode).toBe('shadow');
  });

  it('a promoted proactive capability stays shadow while M29 is off (NOTHING SENDS)', async () => {
    const t = harness({ m29On: false });
    await promoteMayaCapability('sendInAppWelcome', review, t.deps);
    expect(await resolveMayaMode('sendInAppWelcome', t.deps)).toMatchObject({ mode: 'shadow', reason: 'm29:growth_flag_off:journeyExecution' });
  });
});

describe('promote, verify, revert, verify again', () => {
  it('runs the full cycle on one capability without touching the others', async () => {
    const t = harness({ m29On: true });
    expect((await resolveMayaMode('sendInAppWelcome', t.deps)).mode).toBe('shadow');

    const p = await promoteMayaCapability('sendInAppWelcome', review, t.deps);
    expect(p).toEqual({ capability: 'sendInAppWelcome', state: 'live', changed: true });
    expect(await resolveMayaMode('sendInAppWelcome', t.deps)).toMatchObject({ mode: 'live', reason: 'promoted' });
    expect((await resolveMayaMode('createJourneyHandoff', t.deps)).mode).toBe('shadow'); // independent

    const r = await revertMayaCapability('sendInAppWelcome', { reviewerId: 'ops@colaberry.com', reviewNote: 'Pausing after a complaint' }, t.deps);
    expect(r).toEqual({ capability: 'sendInAppWelcome', state: 'shadow', changed: true });
    expect((await resolveMayaMode('sendInAppWelcome', t.deps)).mode).toBe('shadow');

    await promoteMayaCapability('sendInAppWelcome', review, t.deps);
    expect((await resolveMayaMode('sendInAppWelcome', t.deps)).mode).toBe('live');

    const rec = parseRecord(t.stored);
    expect(rec.history.map((h) => `${h.action}:${h.by}`)).toEqual([
      'promote:ali@colaberry.com', 'revert:ops@colaberry.com', 'promote:ali@colaberry.com',
    ]);
  });

  it('can revert the default-live DM reply to shadow, and that sticks', async () => {
    const t = harness();
    await revertMayaCapability('respondToExplorerDm', review, t.deps);
    expect(await resolveMayaMode('respondToExplorerDm', t.deps)).toMatchObject({ mode: 'shadow', reason: 'not_promoted' });
  });

  it('promoting the default-live DM reply is a no-op: nothing written, no history entry', async () => {
    const t = harness();
    expect(await promoteMayaCapability('respondToExplorerDm', review, t.deps)).toEqual({ capability: 'respondToExplorerDm', state: 'live', changed: false });
    expect(t.writes).toHaveLength(0);
  });

  it('promoting an already-promoted capability is a no-op (idempotent)', async () => {
    const t = harness({ m29On: true });
    await promoteMayaCapability('createJourneyHandoff', review, t.deps);
    const again = await promoteMayaCapability('createJourneyHandoff', review, t.deps);
    expect(again.changed).toBe(false);
    expect(t.writes).toHaveLength(1);
  });
});

describe('sendEmail (MR2): the capability that leaves the platform', () => {
  // sendEmail is the first Maya capability whose action reaches somebody outside the product, so
  // the question these tests answer is not "can it be promoted" but "how many independent things
  // must be true before it can send". The answer must be more than one.

  it('defaults to review: composed, queued, and not sent until a person says so', () => {
    // T8, 2026-11-15. It shipped `shadow` in MR2 and moved here in the SAME change that taught
    // `mayaEmailService` what `review` means, which is the whole reason it was not flipped
    // earlier: a dial reading "queued for Ali" while the service recorded and discarded would
    // have been worse than shadow, because it reads as safer than it is.
    expect(DEFAULT_STATES.sendEmail).toBe('review');
    // AND IT IS STILL NOT LIVE. That is the property this describe block exists for.
    expect(DEFAULT_STATES.sendEmail).not.toBe('live');
  });

  it('a promotion ALONE does not make it live: M29 still has to agree', async () => {
    // This is the load-bearing one. Promoting is a recorded human decision, and it is still not
    // sufficient - GROWTH_JOURNEY_EXECUTION_ENABLED is a separate switch with a separate owner.
    // If this test ever passes with mode 'live', one signature has become enough to mail a
    // stranger.
    const t = harness({ m29On: false });
    await promoteMayaCapability('sendEmail', review, t.deps);
    const mode = await resolveMayaMode('sendEmail', t.deps);
    expect(mode.mode).toBe('shadow');
    expect(mode.reason).toBe('m29:growth_flag_off:journeyExecution');
  });

  it('goes live only when BOTH the promotion and the execution flag are in place', async () => {
    const t = harness({ m29On: true });
    await promoteMayaCapability('sendEmail', review, t.deps);
    expect(await resolveMayaMode('sendEmail', t.deps)).toMatchObject({ mode: 'live', reason: 'promoted' });
  });

  it('the kill switch beats a promotion and the flag together', async () => {
    const t = harness({ m29On: true, killSwitchActive: async () => true });
    await promoteMayaCapability('sendEmail', review, harness({ m29On: true }).deps);
    expect(await resolveMayaMode('sendEmail', t.deps)).toMatchObject({ mode: 'off', reason: 'kill_switch' });
  });

  it('an unreadable kill switch turns it off rather than giving it the benefit of the doubt', async () => {
    const t = harness({ m29On: true, killSwitchActive: async () => { throw new Error('settings down'); } });
    expect(await resolveMayaMode('sendEmail', t.deps)).toMatchObject({ mode: 'off', reason: 'kill_switch_unreadable' });
  });

  it('cannot be promoted without a reviewer and a note', async () => {
    const t = harness({ m29On: true });
    await expect(promoteMayaCapability('sendEmail', { reviewerId: '', reviewNote: 'ok' }, t.deps))
      .rejects.toThrow(PromotionReviewError);
    await expect(promoteMayaCapability('sendEmail', { reviewerId: 'ali@colaberry.com', reviewNote: 'x' }, t.deps))
      .rejects.toThrow(PromotionReviewError);
    expect(t.writes).toHaveLength(0);
  });

  it('reverting it returns it to shadow and records who and why', async () => {
    const t = harness({ m29On: true });
    await promoteMayaCapability('sendEmail', review, t.deps);
    expect(await revertMayaCapability('sendEmail', { reviewerId: 'ops@colaberry.com', reviewNote: 'Pausing email' }, t.deps))
      .toMatchObject({ capability: 'sendEmail', state: 'shadow', changed: true });
    expect(await resolveMayaMode('sendEmail', t.deps)).toMatchObject({ mode: 'shadow' });
    const last = t.writes[t.writes.length - 1];
    expect(last.history[last.history.length - 1]).toMatchObject({
      capability: 'sendEmail', action: 'revert', by: 'ops@colaberry.com', note: 'Pausing email',
    });
  });

  it('promoting it does not promote anything else', async () => {
    const t = harness({ m29On: true });
    await promoteMayaCapability('sendEmail', review, t.deps);
    const modes = Object.fromEntries((await resolveAllMayaModes(t.deps)).map((m) => [m.capability, m]));
    expect(modes.sendEmail.mode).toBe('live');
    expect(modes.sendInAppWelcome.mode).toBe('shadow');
    expect(modes.createJourneyHandoff.mode).toBe('shadow');
    expect(modes.readPerson360.mode).toBe('shadow');
  });
});

describe('parseRecord', () => {
  it('ignores unknown capabilities and malformed states rather than trusting them', () => {
    const rec = parseRecord({ capabilities: { sendInAppWelcome: { state: 'on' }, bogus: { state: 'live' }, readPerson360: { state: 'live', by: 'a', at: 'b', note: 'c' } } });
    expect(Object.keys(rec.capabilities)).toEqual(['readPerson360']);
    expect(parseRecord('nonsense')).toEqual({ capabilities: {}, history: [] });
  });
});
