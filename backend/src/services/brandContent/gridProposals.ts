import { tagChoices } from './postKinds';
import type { ProgramView } from './programStore';
import type { GridSlotSpec } from './slotGrid';
import { evaluate, median, twoWeeksRunning, type EvalRows, type Evaluation, type Group } from './whatsWorking';
import { addDays } from './zonedTime';

/**
 * Grid proposals (Release 5, W4): a change to one slot of the weekly grid, drafted from two weeks of results, for Ali to
 * approve or dismiss. PURE: this file decides what to propose; gridProposalStore.ts writes it; programStore.applyEdit is
 * the only thing that ever changes the grid, and only when Ali approves.
 *
 * WHAT IS PROPOSED. For the grid's own fields, pillar and format: each group that TRAILS the brand two weeks running gets
 * one proposal, when a group of the same field BEATS the brand two weeks running (the best one, by median, then name):
 *   - the slot changed is one that holds the trailing value: the lowest-scoring such slot (median score of the window
 *     posts that went out in it), slots with no posts after the scored ones, ties by grid order;
 *   - the new value must be in the program's own lists (its pillars, its grid's formats), so a proposal can never put a
 *     value in the grid that the rest of the engine does not know.
 * A kind of post (post_kind) is not a grid field, so it informs the scorecard but never proposes a change (build note,
 * assumption 2).
 */
export type GridField = 'pillar' | 'format';
export const GRID_FIELDS: readonly GridField[] = ['pillar', 'format'];

export interface GroupEvidence { value: string; median: number; posts: number; post_ids: string[] }
export interface ProposalEvidence {
  week: string; before_week: string; brand_median: number;
  trailing: GroupEvidence; beating: GroupEvidence;
  slot: { key: string; position: number; score: number | null; posts: string[] };
}
export interface ProposalDraft {
  brand_id: string; week_start: string; slot_key: string; field: GridField; from_value: string; to_value: string; reason: string; evidence: ProposalEvidence;
}

const evidenceOf = (g: Group): GroupEvidence => ({ value: g.value, median: g.median, posts: g.posts.n, post_ids: [...g.posts.rows] });
const fmt = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));
export const positionKey = (s: Pick<GridSlotSpec, 'day' | 'slot_key'>): string => `${s.day}.${s.slot_key}`;

export function gridSlots(program: Pick<ProgramView, 'fields'>): GridSlotSpec[] {
  const grid = program.fields.slot_grid as { slots?: GridSlotSpec[] } | null | undefined;
  return Array.isArray(grid?.slots) ? grid.slots : [];
}

/** Median score of the window posts that went out in each grid position; null for a position with none. */
export function slotScores(e: Evaluation): (key: string) => { score: number | null; posts: string[] } {
  const by = new Map<string, Array<{ id: string; score: number }>>();
  for (const p of e.posts) if (p.slot) by.set(p.slot, [...(by.get(p.slot) ?? []), { id: p.id, score: p.score }]);
  return (key) => {
    const ps = by.get(key) ?? [];
    return { score: ps.length ? median(ps.map((p) => p.score)) : null, posts: ps.map((p) => p.id) };
  };
}

export function draftProposals(program: Pick<ProgramView, 'brand_id' | 'fields'>, rows: EvalRows, week: string): ProposalDraft[] {
  const e = evaluate(rows, week);
  const running = twoWeeksRunning(rows, week);
  const choices = tagChoices(program);
  const allowed: Record<GridField, Set<string>> = { pillar: new Set(choices.pillars.map((c) => c.key)), format: new Set(choices.formats.map((c) => c.key)) };
  const slots = gridSlots(program);
  const scoreOf = slotScores(e);
  const out: ProposalDraft[] = [];
  for (const field of GRID_FIELDS) {
    const mine = running.map((r) => r.now).filter((g) => g.dimension === field);
    const best = mine.filter((g) => g.verdict === 'beats').sort((a, b) => b.median - a.median || a.value.localeCompare(b.value))[0];
    if (!best || !allowed[field].has(best.value)) continue;
    for (const trail of mine.filter((g) => g.verdict === 'trails').sort((a, b) => a.value.localeCompare(b.value))) {
      const holding = slots.map((s, i) => ({ s, i, ...scoreOf(positionKey(s)) })).filter((x) => x.s[field] === trail.value);
      // Scored slots first, lowest score first; then slots with no posts; ties by grid order.
      const target = holding.sort((a, b) => Number(a.score === null) - Number(b.score === null) || (a.score ?? 0) - (b.score ?? 0) || a.i - b.i)[0];
      if (!target) continue;
      const key = positionKey(target.s);
      out.push({
        brand_id: program.brand_id, week_start: week, slot_key: key, field, from_value: trail.value, to_value: best.value,
        reason: `${field === 'pillar' ? 'Pillar' : 'Format'} "${trail.value}" trailed two weeks running (median score ${fmt(trail.median)}, `
          + `${trail.posts.n} posts) while "${best.value}" beat the brand (median ${fmt(best.median)}, ${best.posts.n} posts). `
          + `Change ${key} from ${trail.value} to ${best.value}.`,
        evidence: {
          week, before_week: addDays(week, -7), brand_median: e.brand_median, trailing: evidenceOf(trail), beating: evidenceOf(best),
          slot: { key, position: target.i + 1, score: target.score, posts: target.posts },
        },
      });
    }
  }
  return out;
}

/** The program's slot_grid with one slot's field changed: the edit applyEdit receives on approve. Null if the slot is gone. */
export function editedGrid(program: Pick<ProgramView, 'fields'>, slotKey: string, field: GridField, to: string): Record<string, unknown> | null {
  const grid = program.fields.slot_grid as { slots?: GridSlotSpec[] } & Record<string, unknown> | null | undefined;
  const slots = gridSlots(program);
  const at = slots.findIndex((s) => positionKey(s) === slotKey);
  if (!grid || at < 0) return null;
  return { ...grid, slots: slots.map((s, i) => (i === at ? { ...s, [field]: to } : s)) };
}

/** The slot's value for the field now, or null when the slot is no longer in the grid. */
export function currentValue(program: Pick<ProgramView, 'fields'>, slotKey: string, field: GridField): string | null {
  return gridSlots(program).find((s) => positionKey(s) === slotKey)?.[field] ?? null;
}
