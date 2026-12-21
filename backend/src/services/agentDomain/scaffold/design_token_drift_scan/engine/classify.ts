/**
 * design_token_drift_scan: value classification against the contract (CC-20261218-cd73).
 *
 * Pure. Given a normalised value and the role(s) it paints, returns one of R0 3.2's outcomes. The
 * rules are the signed ones, applied in this order:
 *
 *   1. The value does not parse (a template, a computed hsl())        -> unclassified  (R0 3.2)
 *   2. Some light-theme token has exactly this value (alpha equal):
 *        exactly one semantic token of the role's family matches     -> exact          (D3)
 *        otherwise (several, or none of the role's family)          -> exact-ambiguous, candidates listed
 *   3. No token equals it, but one is within CIEDE2000 2.0, alpha equal -> near          (D4)
 *   4. Nothing within 2.0                                            -> gap            (D7)
 *
 * The role's family is chosen by NAME PREFIX, in whichever layer declares it (L1 step 7: "the DS
 * semantic group is by name prefix"). That is how Mihret's recorded outcomes were reached: at 48fb4906
 * it reproduces every one of them, including `--status-unmapped-bg` (declared in tokens.css) as a
 * background candidate for #F1F1F0. Restricting the family to the DS layer changes that one value.
 *
 * A chart role (A1) is matched against the DS chart palette only: exact, or a dataviz gap.
 * An occurrence painted in several roles takes its least-resolved outcome (L1 step 33's rule).
 *
 * Dark theme is never matched (Ali's 2026-11-02 advice; R0 2.3). In L1 `dark-only` was decided from
 * where a literal sits (a dark palette), which is a recorded decision, not a value rule.
 *
 * Spacing (R0 2.3, A6, D3): zero is allow-listed; a value equal to a DS --space-N token is exact with
 * that name; anything else is a spacing gap. Spacing has no near.
 */
import { CHART_TOKEN, NEAR_THRESHOLD_DE2000, ROLE_FAMILY, ROOT_FONT_SIZE_PX, SPACING_TOKEN } from '../rules/signedRules';
import type { Contract } from './cssTokenParser';
import { deltaE2000, parseColour, sameColour, toLab, type Rgba } from './colourMath';

export type ColourOutcome = 'exact' | 'exact-ambiguous' | 'near' | 'gap' | 'unclassified';
export interface ColourClassification {
  readonly outcome: ColourOutcome;
  /** exact: the one token; exact-ambiguous: the role-family candidates (may be empty: D3 step 2); near: tokens within 2.0, closest first. */
  readonly candidates: readonly string[];
  /** near only: distance to the closest token. */
  readonly distance?: number;
  /** The layer of the first candidate, when there is one. */
  readonly layer?: string;
  readonly reason: string;
}
export type SpacingOutcome = 'exact' | 'allow-listed' | 'gap';

const RANK: Record<ColourOutcome, number> = { exact: 0, 'exact-ambiguous': 1, near: 2, gap: 3, unclassified: 4 };

interface ParsedToken { readonly name: string; readonly layer: string; readonly rgba: Rgba; readonly lab: [number, number, number] }

/** The colour tokens of a contract, parsed once per scan. */
export class ColourIndex {
  private readonly tokens: ParsedToken[];
  constructor(contract: Contract) {
    this.tokens = [];
    for (const t of contract.light.values()) {
      const rgba = parseColour(t.effective);
      if (rgba) this.tokens.push({ name: t.name, layer: t.layer, rgba, lab: toLab(rgba) });
    }
  }

  private classifyRole(rgba: Rgba, role: string): ColourClassification {
    const equal = this.tokens.filter((t) => sameColour(t.rgba, rgba));
    if (role === 'chart') {
      const chart = equal.filter((t) => CHART_TOKEN(t.name));
      return chart.length
        ? { outcome: 'exact', candidates: chart.map((t) => t.name), layer: chart[0].layer, reason: 'A1 chart token' }
        : { outcome: 'gap', candidates: [], reason: 'A1 dataviz gap' };
    }
    if (equal.length) {
      const family = ROLE_FAMILY[role];
      const fam = family ? equal.filter((t) => family(t.name)) : [];
      if (fam.length === 1) return { outcome: 'exact', candidates: [fam[0].name], layer: fam[0].layer, reason: `D3: the one semantic ${role} token` };
      return {
        outcome: 'exact-ambiguous', candidates: fam.map((t) => t.name), layer: fam.length ? fam[0].layer : undefined,
        reason: fam.length ? `D3: ${fam.length} semantic ${role} tokens match; no signed rule picks one` : 'D3 step 2: tokens match, none of this role\'s family',
      };
    }
    const lab = toLab(rgba);
    const near = this.tokens
      .filter((t) => Math.abs(t.rgba.a - rgba.a) < 1e-9)
      .map((t) => ({ t, d: deltaE2000(lab, t.lab) }))
      .filter((x) => x.d <= NEAR_THRESHOLD_DE2000)
      .sort((a, b) => a.d - b.d || (a.t.name < b.t.name ? -1 : 1));
    if (near.length) {
      return { outcome: 'near', candidates: near.map((x) => x.t.name), distance: Math.round(near[0].d * 100) / 100, layer: near[0].t.layer, reason: 'D4: CIEDE2000 at or under 2.0, alpha equal' };
    }
    return { outcome: 'gap', candidates: [], reason: 'D7: no token within CIEDE2000 2.0' };
  }

  /** Classify one value painted in these roles (empty = role unknown). */
  classify(value: string, roles: readonly string[]): ColourClassification {
    const rgba = parseColour(value);
    if (!rgba) return { outcome: 'unclassified', candidates: [], reason: 'R0 3.2: dynamic or unreadable value' };
    let worst: ColourClassification | null = null;
    for (const role of roles.length ? roles : ['unknown']) {
      const c = this.classifyRole(rgba, role);
      if (!worst || RANK[c.outcome] > RANK[worst.outcome]) worst = c;
    }
    return worst as ColourClassification;
  }
}

/** Spacing tokens by px value: the DS --space-N names only (D3). */
export function spacingScale(contract: Contract): Map<number, string> {
  const scale = new Map<number, string>();
  for (const t of contract.light.values()) {
    if (!SPACING_TOKEN(t.name) || t.layer !== 'ds') continue;
    const m = t.effective.trim().match(/^(-?\d*\.?\d+)(px|rem)?$/);
    if (!m) continue;
    const px = Number(m[1]) * (m[2] === 'rem' ? ROOT_FONT_SIZE_PX : 1);
    if (!scale.has(px)) scale.set(px, t.name);
  }
  return scale;
}

export function classifySpacing(px: number, scale: ReadonlyMap<number, string>): { outcome: SpacingOutcome; token: string | null } {
  if (px === 0) return { outcome: 'allow-listed', token: null };
  const token = scale.get(px) ?? null;
  return token ? { outcome: 'exact', token } : { outcome: 'gap', token: null };
}
