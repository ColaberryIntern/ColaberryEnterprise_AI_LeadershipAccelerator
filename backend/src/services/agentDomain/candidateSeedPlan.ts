/**
 * Which four capabilities a builder is offered at `L0-CHOOSE`, and why those four.
 *
 * ## The gap this closes
 *
 * `agent_domain_candidates` was EMPTY for every domain. The first rung of the capability ladder
 * asks the builder to pick one of four candidates, and there was nothing to pick from, so every
 * builder stopped there. Sarbjit Kaur reported it by email on 2026-12-01 and Victoria
 * Spencer-Auber filed a change request through the product the same morning — two independent
 * builders hitting the same wall, one of them using the product exactly as intended.
 *
 * Nothing seeded it because nothing was ever written to: the provisioner creates projects,
 * releases and stories and never touches this table, the schema helper's own comment says it
 * cannot write a row, and the only writers are three admin endpoints somebody has to call.
 *
 * ## The rule, and its limit stated plainly
 *
 * Four candidates per domain, taken from that domain's committed capability matrix, which is the
 * researched catalog the rung means by its `research` source.
 *
 * They are capabilities **2 through 5 in file order**, not 1 through 4, because the FIRST
 * capability in a matrix is the one already in flight: `liveCapabilityIds` defaults to exactly
 * that one, and it is the capability whose seven rungs are expanded on the board. Offering a
 * builder the thing they are already doing is noise. Verified against production before this was
 * written — marketing's live capability is the first in `marketing.json`, admissions' is the first
 * in `admissions.json`.
 *
 * **The limit:** file order is the matrix AUTHOR's order, not a measured readiness ranking. For
 * `recruiting` and `communications` it is deliberately most-hand-doable-first. For the original
 * ten it is whatever that research run chose, and this module does not pretend to know. What it
 * does guarantee is that every candidate is a real, evidence-backed capability of that domain
 * rather than an invented one, and the builder still chooses.
 *
 * ## What a seeded row claims
 *
 * As little as possible. `source: 'research'` because that is where it came from.
 * `product_state: 'unchecked'` because nobody has looked at whether the product can already do it
 * — that check is the builder's next rung, and claiming otherwise would skip it.
 * `matched_feature_key` stays null, which the schema requires while unchecked.
 */
import { loadAllMatrices } from './capabilityRecord';

/** How many a builder picks from. The rung's own wording: "pick one from the list" of four. */
export const CANDIDATES_PER_DOMAIN = 4;

/**
 * The index of the first capability OFFERED. 1, not 0: index 0 is the live one.
 * Named rather than inlined so the reason survives, and asserted in the tests.
 */
export const FIRST_OFFERED_INDEX = 1;

export interface PlannedCandidate {
  readonly domain_key: string;
  readonly title: string;
  /** Always 'research': these come from the committed capability matrices. */
  readonly source: 'research';
  /** Where it came from, so a builder can trace a candidate back to its record. */
  readonly source_note: string;
  /** Always 'unchecked': whether the product can do it is the builder's next step, not ours. */
  readonly product_state: 'unchecked';
}

/**
 * The candidates for one domain. Fewer than four when the matrix has fewer than five
 * capabilities, which is reported rather than padded — a fabricated fifth option would be the
 * exact failure this whole table exists to avoid.
 */
export function planCandidatesForDomain(domainKey: string): PlannedCandidate[] {
  const matrix = loadAllMatrices().get(domainKey);
  if (!matrix) throw new Error(`No capability matrix for domain '${domainKey}'`);

  return matrix.capabilities
    .slice(FIRST_OFFERED_INDEX, FIRST_OFFERED_INDEX + CANDIDATES_PER_DOMAIN)
    .map((c) => ({
      domain_key: domainKey,
      title: c.name,
      source: 'research' as const,
      source_note:
        `${c.capability_id} · ${c.classification} · built: ${c.implementation_state}`
        + ` · from the committed capability matrix for this domain`,
      product_state: 'unchecked' as const,
    }));
}

/** Every domain's candidates, in domain order. */
export function planAllCandidates(): PlannedCandidate[] {
  return [...loadAllMatrices().keys()].sort().flatMap((k) => planCandidatesForDomain(k));
}

/** The capability each domain is already working, excluded from its candidates above. */
export function liveCapabilityTitle(domainKey: string): string | null {
  const matrix = loadAllMatrices().get(domainKey);
  if (!matrix || matrix.capabilities.length === 0) return null;
  return matrix.capabilities[0].name;
}
