import {
  DEFAULT_STATES, REFUSED_CAPABILITIES, isRefusedCapability, resolveMayaMode,
  type MayaPromotionDeps,
} from '../mayaPromotion';
import { ALL_MAYA_CAPABILITIES, type MayaToolCapability } from '../mayaToolGovernance';
import type { MayaCapability, MayaEnablement } from '../../mayaEnablement';
import { evaluateStanding } from '../sendEmailEvidenceFloor';

/**
 * A capability nobody declared must resolve OFF, and every capability that exists must be declared.
 *
 * ── THE BUG THIS PINS ───────────────────────────────────────────────────────
 *
 * `resolveMayaMode` used to end with `const state: PromotionState = stored?.state ??
 * DEFAULT_STATES[cap]`, then test `state === 'shadow'` and `state === 'review'` and otherwise fall
 * through to a `live` return. `DEFAULT_STATES` is keyed by `PromotableCapability` while the
 * parameter is the wider `MayaToolCapability`, so TypeScript typed that lookup as `PromotionState`
 * and handed back `undefined` at runtime for any name not in the table. `undefined` matched neither
 * branch, so it reached `live` - and the M29 gate was skipped on the way, because an unknown name is
 * not an M29 capability.
 *
 * Measured against production on 2026-12-01, while verifying Ali's decision to put `sendEmail` in
 * review mode: `resolveMayaMode('zzzNotARealCapability')` answered `live / default_live`. It was
 * LATENT - all 16 real capabilities had entries - but the trigger needed no deploy and no flag:
 * adding a capability and forgetting its default was enough, and it would have shipped `live`
 * instead of `shadow`, silently, in the module whose own docblock says "EVERY CAPABILITY IS OFF
 * UNTIL SOMEBODY TURNS IT ON".
 *
 * ── WHY TWO TESTS AND NOT ONE ───────────────────────────────────────────────
 *
 * The first asserts the GUARD: an undeclared name fails closed. The second asserts the guard is
 * never reached by real code, by checking every member of `ALL_MAYA_CAPABILITIES` is either refused
 * by name or has a `DEFAULT_STATES` entry. Either one alone is weak: a guard with no inventory check
 * lets a real capability silently become `off`, and an inventory check with no guard goes back to
 * `live` the moment someone adds a capability to the union and nothing else.
 *
 * ── WHY `off` AND NOT `shadow` ──────────────────────────────────────────────
 *
 * `shadow` still invokes the handler and records what it would have done, which asserts we know what
 * the capability IS. For a name nobody declared we do not. `off` plus a logged
 * `ContractViolation` is the honest answer.
 */

function harness(over: Partial<MayaPromotionDeps> = {}): MayaPromotionDeps {
  return {
    killSwitchActive: async () => false,
    chatEnabled: () => true,
    readRecord: async () => null,
    writeRecord: async () => undefined,
    m29: async (cap: MayaCapability): Promise<MayaEnablement> => ({
      // Deliberately ENABLED. If the guard regressed, an M29 "off" would mask it by answering
      // shadow for the wrong reason, and this test would pass while the bug was back.
      capability: cap, enabled: true, reason: 'enabled',
    }),
    // The evidence floor is MET here. This suite is not about the floor, and a short
    // standing would make its promotions fail for a reason it is not testing. The floor
    // itself is covered in sendEmailEvidenceFloor.test.ts and mayaPromotionEvidenceFloor.test.ts.
    sendEmailEvidence: async () => evaluateStanding({ decisions: 20, rejections: 5 }),
    now: () => new Date('2026-12-01T20:00:00Z'),
    ...over,
  };
}

describe('an undeclared capability fails closed', () => {
  it('resolves off, not live, and says why', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const answer = await resolveMayaMode('zzzNotARealCapability' as MayaToolCapability, harness());
    expect(answer).toMatchObject({ mode: 'off', reason: 'unknown_capability' });
    // Silent containment is its own defect: nobody fixes a capability that merely does nothing.
    expect(String(warn.mock.calls[0]?.[0])).toContain('maya_unknown_capability');
    warn.mockRestore();
  });

  it('is off even with the kill switch down and M29 wide open', async () => {
    // The two things that could otherwise be credited with the `off`.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const answer = await resolveMayaMode('anotherFakeCapability' as MayaToolCapability, harness());
    expect(answer.mode).toBe('off');
    expect(answer.reason).not.toBe('kill_switch');
    warn.mockRestore();
  });

  it('a stored promotion cannot rescue it, because parseRecord drops unknown keys', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const deps = harness({
      readRecord: async () => ({
        capabilities: {
          zzzNotARealCapability: {
            state: 'live', reviewerId: 'ali@colaberry.com', reviewNote: 'hand written', at: '2026-12-01T00:00:00Z',
          },
        },
      }),
    });
    const answer = await resolveMayaMode('zzzNotARealCapability' as MayaToolCapability, deps);
    expect(answer).toMatchObject({ mode: 'off', reason: 'unknown_capability' });
    warn.mockRestore();
  });
});

describe('so the guard is never reached by real code', () => {
  it('every capability is either refused by name or has a DEFAULT_STATES entry', () => {
    const undeclared = ALL_MAYA_CAPABILITIES.filter(
      (cap) => !isRefusedCapability(cap) && (DEFAULT_STATES as Record<string, unknown>)[cap] === undefined,
    );
    // Named in the failure rather than counted, so the message says WHICH one to declare.
    expect(undeclared).toEqual([]);
  });

  it('no real capability resolves unknown_capability', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const answers = await Promise.all(
      ALL_MAYA_CAPABILITIES.map((cap) => resolveMayaMode(cap, harness())),
    );
    expect(answers.filter((a) => a.reason === 'unknown_capability').map((a) => a.capability)).toEqual([]);
    warn.mockRestore();
  });

  it('the refused list is covered by refusal rather than by a default', () => {
    // Refusal returns before the lookup, so these intentionally have no DEFAULT_STATES entry.
    for (const cap of REFUSED_CAPABILITIES) {
      expect({ cap, refused: isRefusedCapability(cap) }).toEqual({ cap, refused: true });
    }
  });
});
