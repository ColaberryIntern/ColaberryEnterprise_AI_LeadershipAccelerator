import type { BrandVoice } from '../aiMessageService';
import { DEFAULT_BRAND_VOICE } from '../aiMessageService';
import { resolveExplorerBrandContext } from '../explorerIdentity';

/**
 * The identity Maya writes under for Explorer Growth, resolved from the BRAND.
 *
 * ── WHY THIS EXISTS (Ali, 2026-12-02) ───────────────────────────────────────
 *
 * "Maya is Colaberry training so she should be in that brand. Explorer Growth will be built
 * for each brand. Each brand will have its own brain, goals, etc."
 *
 * The brain RULES were already per-brand: `loadBrainRules(brandId)` reads the suffixed
 * `maya_brain_rules:<brandId>` setting, and `runDraftRender` already passes Explorer's brand
 * into it. The brand's published VOICE was not. `liveDeps` returned a module constant:
 *
 *     resolveBrandVoice: async () => DEFAULT_BRAND_VOICE
 *
 * `DEFAULT_BRAND_VOICE` names "Colaberry Enterprise AI Division" - a DIFFERENT brand from the
 * one Explorer's whole population belongs to. Every Explorer draft therefore persisted
 * `brand_voice: { name: 'Colaberry Enterprise AI Division', rules_version: 0 }` on its row, so
 * the audit trail of every message Maya wrote named the wrong brand.
 *
 * `renderDecisionDraft` calls that line THE PHASE 4 SEAM and says "when Phase 4 gives a learner
 * a brand, only this line changes - to read the brand's published `voice` through
 * `getCurrentRules`". Its stated premise, that Explorer has no brand to resolve by, stopped
 * being true when `explorerIdentity` landed. This closes the seam exactly as that note
 * specified.
 *
 * ── WHAT THIS CHANGES TODAY: THE RECORD, NOT THE COPY ───────────────────────
 *
 * Measured on production 2026-12-02: `brand_governance_rules` is EMPTY. No brand has ever
 * published a rule set, so `getCurrentRules` returns `EMPTY_RULES` at version 0 for Colaberry
 * Training as for everyone else.
 *
 * At version 0 there is no `tone` and no `guidance`, and `buildSystemPrompt` omits the BRAND
 * VOICE block entirely rather than rendering an empty heading. The `maya_explorer` persona also
 * returns before `defaultPersona` and the generic email instructions, both of which are the
 * only other places the brand NAME appears. So the generated prompt is byte-identical today.
 *
 * That is the point, and it is stated rather than hidden: this is the wiring, and it is inert
 * until somebody publishes a voice for the brand. What it fixes NOW is the persisted record -
 * a draft stops claiming a brand it was never written for - and what it enables is that the
 * day Colaberry Training publishes a tone, Maya reads it without another code change.
 *
 * ── VERSION 0 IS REPORTED, NEVER LAUNDERED ──────────────────────────────────
 *
 * `rulesVersion` is passed through exactly as `getCurrentRules` answers it. Zero means
 * UNGOVERNED, not approved - `BrandVoice` says so, and `renderDecisionDraft` records
 * `published: rulesVersion > 0` from it. Substituting 1, or treating an empty rule set as a
 * published one, would repeat the failure logged against `resolveContentPageAccess`, which
 * once marked all 153 Explorers CONVERTED by reading absent state as consent.
 */

/**
 * The brand's voice, or the historical default when the brand cannot be resolved.
 *
 * NEVER THROWS. This runs inside the nightly draft render, where an unresolvable brand or an
 * unreadable rules table must degrade to the behaviour that shipped before brands existed
 * rather than take the run down. That is the same contract `loadBrainRules` and
 * `resolveExplorerBrandContext` already hold, and it keeps the failure mode equal to today's.
 */
export async function resolveExplorerBrandVoice(): Promise<BrandVoice> {
  const context = await resolveExplorerBrandContext();
  // Null is a real answer: "Explorer's brand is not resolvable right now". Falling back to the
  // default keeps the prompt identical to what an unbranded render produced.
  if (!context) return DEFAULT_BRAND_VOICE;

  let version = 0;
  let tone = '';
  let guidance = '';
  try {
    const { getCurrentRules } = await import('../content/brandGovernanceService');
    const rules = await getCurrentRules(context.brandId);
    version = Number(rules?.version) || 0;
    tone = String(rules?.voice?.tone ?? '').trim();
    guidance = String(rules?.voice?.guidance ?? '').trim();
  } catch {
    // An unreadable rules table is an UNGOVERNED brand, not a governed one with no opinions.
    // Reported as version 0 with no tone, which is what "nobody has written one down" means.
    version = 0;
    tone = '';
    guidance = '';
  }

  return {
    name: context.brandName,
    // The brand name is already the short form ("Colaberry Training"), so there is no separate
    // team name to carry. `buildSystemPrompt` defaults `teamName` to `name` when it is absent.
    tone: tone || undefined,
    guidance: guidance || undefined,
    rulesVersion: version,
  };
}

export default resolveExplorerBrandVoice;
