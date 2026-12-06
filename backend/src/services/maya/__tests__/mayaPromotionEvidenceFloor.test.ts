import { readFileSync } from 'fs';
import { join } from 'path';

import {
  EvidenceFloorNotMetError, promoteMayaCapability, resolveMayaMode, revertMayaCapability,
  setMayaCapabilityState,
  type MayaPromotionDeps, type PromotionRecord,
} from '../mayaPromotion';
import { evaluateStanding } from '../sendEmailEvidenceFloor';
import type { MayaCapability, MayaEnablement } from '../../mayaEnablement';

/**
 * THE GATE: `sendEmail` cannot be raised to `live` below the evidence floor.
 *
 * Ali set the floor on 2026-12-06 (20 decisions, 5 rejections) after I asked what number should
 * stand between `review` and `live`. A number agreed in conversation and written only into a
 * document is the pattern that has already cost this repository twice: the training voice that
 * was instruction rather than enforcement, and the message validator whose own header described
 * a screen its caller then discarded. So the number is a constant, and this suite is the thing
 * that makes it bite.
 *
 * WHAT EACH TEST DEFENDS, in one line each:
 *   - the refusal happens at all, and names the shortfall
 *   - the THREE-WAY SETTER cannot walk around a check placed only on the promote path
 *   - lowering is never gated, because silencing her must never wait on evidence
 *   - a met floor does not become permission for the OTHER prerequisites
 *   - nothing is written when the gate refuses
 */

function harness(over: Partial<MayaPromotionDeps> & {
  stored?: unknown;
  decisions?: number;
  rejections?: number;
} = {}) {
  let stored: unknown = over.stored ?? null;
  const writes: PromotionRecord[] = [];
  const deps: MayaPromotionDeps = {
    killSwitchActive: async () => false,
    chatEnabled: () => true,
    readRecord: async () => stored,
    writeRecord: async (v) => { stored = v; writes.push(v); },
    // M29 fully ON throughout. If it were off, a promoted capability would resolve `shadow` for
    // the WRONG reason and a regressed gate would look like it was still working.
    m29: async (cap: MayaCapability): Promise<MayaEnablement> => ({
      capability: cap, enabled: true, reason: 'enabled',
    }),
    sendEmailEvidence: async () => evaluateStanding({
      decisions: over.decisions ?? 9,
      rejections: over.rejections ?? 2,
    }),
    now: () => new Date('2026-12-06T13:15:50Z'),
    ...over,
  };
  return { deps, writes, get stored() { return stored; } };
}

const review = { reviewerId: 'ali@colaberry.com', reviewNote: 'Reviewed the queued messages' };

describe('a raise of sendEmail to live is refused below the floor', () => {
  it('refuses, and the error names both shortfalls', async () => {
    // 9 and 2 are the real production standing on the day the floor was set.
    const t = harness({ decisions: 9, rejections: 2 });

    await expect(promoteMayaCapability('sendEmail', review, t.deps))
      .rejects.toThrow(EvidenceFloorNotMetError);
    await expect(promoteMayaCapability('sendEmail', review, t.deps))
      .rejects.toThrow(/11 more decision/);
  });

  it('writes NOTHING when it refuses', async () => {
    // A gate that records the change and then complains is not a gate. The capability must be
    // exactly where it was, with no history entry claiming somebody promoted it.
    const t = harness({ decisions: 9, rejections: 2 });

    await expect(promoteMayaCapability('sendEmail', review, t.deps)).rejects.toThrow();

    expect(t.writes).toHaveLength(0);
    expect(t.stored).toBeNull();
    expect(await resolveMayaMode('sendEmail', t.deps)).toMatchObject({ mode: 'review' });
  });

  it('carries the standing on the error, so the route can show it instead of a stack trace', async () => {
    const t = harness({ decisions: 9, rejections: 2 });

    const err = await promoteMayaCapability('sendEmail', review, t.deps).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(EvidenceFloorNotMetError);
    expect((err as EvidenceFloorNotMetError).standing).toMatchObject({
      decisions: 9, rejections: 2, decisionsShort: 11, rejectionsShort: 3, meetsFloor: false,
    });
    // `EvidenceFloorNotMet`, not `ValidationError`: the route keys its 409 off this.
    expect((err as EvidenceFloorNotMetError).name).toBe('EvidenceFloorNotMet');
  });

  it('THE THREE-WAY SETTER CANNOT WALK AROUND IT', async () => {
    // The reason the check is inside `changeState` and not on the promote route. `promote` is
    // not the only way to reach `live`: `setMayaCapabilityState` can, in one call, and a gate
    // on the route alone would leave this path wide open while looking entirely fixed.
    const t = harness({ decisions: 9, rejections: 2 });

    await expect(setMayaCapabilityState('sendEmail', 'live', review, t.deps))
      .rejects.toThrow(EvidenceFloorNotMetError);
    expect(t.writes).toHaveLength(0);
  });

  it('refuses a raise from shadow too, not only from review', async () => {
    // Someone reverts to shadow during an incident, then tries to go straight to live.
    const t = harness({ decisions: 9, rejections: 2 });
    await revertMayaCapability('sendEmail', { reviewerId: 'ops@colaberry.com', reviewNote: 'Pausing' }, t.deps);

    await expect(setMayaCapabilityState('sendEmail', 'live', review, t.deps))
      .rejects.toThrow(EvidenceFloorNotMetError);
  });
});

describe('what the floor does NOT gate', () => {
  it('allows the raise once both halves are met', async () => {
    const t = harness({ decisions: 20, rejections: 5 });

    const result = await promoteMayaCapability('sendEmail', review, t.deps);

    expect(result).toMatchObject({ capability: 'sendEmail', state: 'live', changed: true });
    expect(t.writes).toHaveLength(1);
  });

  it('CONTROL: the gate is what refused, not something else in the harness', async () => {
    // Without this, every refusal test above would pass just as well against a harness that
    // could never promote anything for an unrelated reason.
    const t = harness({ decisions: 20, rejections: 5 });

    await expect(promoteMayaCapability('sendEmail', review, t.deps)).resolves.toMatchObject({
      state: 'live',
    });
  });

  it('never gates LOWERING, even at zero evidence', async () => {
    // Pulling Maya back must never wait on evidence, or on one person. This is the asymmetry the
    // routes already encode, and the floor must not quietly reverse it.
    const t = harness({ decisions: 20, rejections: 5 });
    await promoteMayaCapability('sendEmail', review, t.deps);
    t.deps.sendEmailEvidence = async () => evaluateStanding({ decisions: 0, rejections: 0 });

    await expect(revertMayaCapability('sendEmail', { reviewerId: 'ops@colaberry.com', reviewNote: 'Stop' }, t.deps))
      .resolves.toMatchObject({ state: 'shadow', changed: true });
    await expect(setMayaCapabilityState('sendEmail', 'review', review, t.deps))
      .resolves.toMatchObject({ state: 'review' });
  });

  it('does not gate a capability that is ALREADY live (the no-op save)', async () => {
    // The console calls this on every save. A capability already live must not be retroactively
    // refused by a gate added afterwards, or the next save becomes an outage.
    const t = harness({ decisions: 20, rejections: 5 });
    await promoteMayaCapability('sendEmail', review, t.deps);
    t.deps.sendEmailEvidence = async () => evaluateStanding({ decisions: 0, rejections: 0 });

    await expect(promoteMayaCapability('sendEmail', review, t.deps))
      .resolves.toMatchObject({ state: 'live', changed: false });
  });

  it('does not gate any OTHER capability', async () => {
    // The floor is about the one action that reaches an inbox and cannot be withdrawn. Applying
    // it to the in-app capabilities would be a different decision, and not one Ali made.
    const t = harness({ decisions: 0, rejections: 0 });

    for (const cap of ['sendInAppWelcome', 'createJourneyHandoff', 'readPerson360'] as const) {
      await expect(promoteMayaCapability(cap, review, t.deps)).resolves.toMatchObject({ state: 'live' });
    }
  });

  it('does not consult the queue at all when the change is not a raise to live', async () => {
    // Cheap, but it is also the proof that a lowering cannot be blocked by a database that is
    // down: a read in that path would make the stop button depend on Postgres.
    const sendEmailEvidence = jest.fn(async () => evaluateStanding({ decisions: 0, rejections: 0 }));
    const t = harness({ decisions: 20, rejections: 5 });

    await promoteMayaCapability('sendEmail', review, t.deps);
    t.deps.sendEmailEvidence = sendEmailEvidence;
    await revertMayaCapability('sendEmail', { reviewerId: 'ops@colaberry.com', reviewNote: 'Stop' }, t.deps);
    await setMayaCapabilityState('sendInAppWelcome', 'live', review, t.deps);

    expect(sendEmailEvidence).not.toHaveBeenCalled();
  });
});

describe('the wiring is pinned, because a check in the wrong place is invisible', () => {
  const SRC = readFileSync(join(__dirname, '..', 'mayaPromotion.ts'), 'utf8');

  it('the gate lives in changeState, the one function every caller passes through', () => {
    // Behavioural tests above prove the setter cannot walk around it TODAY. This reads the
    // source so that moving the check onto one caller later cannot be silent.
    expect(SRC).toMatch(/async function changeState[\s\S]*EvidenceFloorNotMetError/);
  });

  it('CONTROL: the scan is aimed at the right file', () => {
    expect(SRC).toContain('export function setMayaCapabilityState');
    expect(SRC).not.toContain('a string that is deliberately not in this module');
  });

  it('is checked AFTER the no-op return, so an already-live capability is not refused', () => {
    const noop = SRC.indexOf('if (current === target) return');
    const gate = SRC.indexOf('sendEmailEvidence()');
    expect(noop).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(noop);
  });

  it('is checked BEFORE the write', () => {
    const gate = SRC.indexOf('sendEmailEvidence()');
    expect(SRC.indexOf('await deps.writeRecord(next', gate)).toBeGreaterThan(gate);
  });
});
