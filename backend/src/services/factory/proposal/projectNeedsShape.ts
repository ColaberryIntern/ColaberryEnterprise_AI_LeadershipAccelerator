import type { HumanNeed } from './proposalReviewTypes';
import { aggregateNeeds } from './aggregateNeeds';
import { goldNeedFor, type GoldDocState } from './goldGate';

/**
 * The PURE half of collectProjectNeeds (GP1b, CC-20261205-sch1: split out so the board's batched need counts shape rows
 * exactly as a single project's list does, without importing the database). No I/O.
 */

export function isHumanNeed(n: unknown): n is HumanNeed {
  if (!n || typeof n !== 'object') return false;
  const o = n as Record<string, unknown>;
  return typeof o.key === 'string' && typeof o.kind === 'string' && Array.isArray(o.usedIn);
}

/** PURE: drop needs whose key already has a recorded resolution (an answered gap carrying that need_key). */
export function dropResolved(needs: HumanNeed[], resolvedKeys: Set<string>): HumanNeed[] {
  return needs.filter((n) => !resolvedKeys.has(n.key));
}

/** PURE: extract HumanNeeds from raw gap `need` values and from version finding arrays (resolver==='human'). The gap's
 *  own `suggestions` (example good answers) are carried onto the need when it has none, so the Fill form can show what
 *  a good answer looks like instead of only a terse label. */
export function extractNeeds(
  gapNeeds: Array<{ need?: unknown; suggestions?: unknown }>,
  findingSets: Array<unknown>,
): HumanNeed[] {
  const out: HumanNeed[] = [];
  for (const g of gapNeeds) {
    if (isHumanNeed(g?.need)) {
      const need = g.need;
      if ((!Array.isArray(need.suggestions) || need.suggestions.length === 0) && Array.isArray(g.suggestions)) {
        const ex = (g.suggestions as unknown[]).filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 3);
        if (ex.length) need.suggestions = ex;
      }
      out.push(need);
    }
  }
  for (const set of findingSets) {
    if (!Array.isArray(set)) continue;
    for (const f of set) {
      const rec = f as Record<string, unknown> | null;
      if (rec && rec.resolver === 'human' && isHumanNeed(rec.need)) out.push(rec.need);
    }
  }
  return out;
}

export interface NeedVersionRow { doc_key: string; superseded: boolean; findings: unknown; passes: boolean; gold_status: string | null }

/**
 * PURE (GP1b): one project's open needs from its rows: open gap needs, current-version findings + Gold state, and the
 * need keys already resolved. collectProjectNeeds (one project) and the board's batched need counts (services/board/govNeedCounts.ts, needCountsFrom) both shape through here, so a
 * card's count and the card's list can never disagree.
 */
export function needsFromRows(gaps: Array<{ need: unknown; suggestions: unknown }>, versions: NeedVersionRow[], resolvedKeys: Set<string>): HumanNeed[] {
  const needs = extractNeeds(gaps, versions.map((v) => v.findings));
  // T13: the single Gold package approval need, when the project is ready and Gold isn't already given.
  const goldDocs: GoldDocState[] = versions.map((v) => ({ docKey: v.doc_key, passes: !!v.passes, superseded: !!v.superseded, goldApproved: v.gold_status === 'approved' }));
  const gold = goldNeedFor(goldDocs);
  if (gold) needs.push(gold);
  return dropResolved(aggregateNeeds(needs), resolvedKeys);
}
