import type { GridSlot } from './slotGrid';
import { mixGuard, type MixReport, type PillarCap, type PlannedPost } from './mixGuard';
import type { IdeaSource, SixRole } from './ideaStore';

/**
 * The planner's pure core (BE3.3, BCE-15, BCE-18): one week of slots in, one decision per slot out.
 * No I/O, so "running twice produces the same plan" is a property of this function plus the store's
 * guarded writes (plannerStore.ts), and it is tested without a database.
 *
 * Rules, in order, for each slot of the week (time order):
 *   1. A slot that already has a row in any state but "open" is KEPT untouched. An approved, drafted,
 *      skipped or published slot is never replanned (approvalQueue.ts owns those states).
 *   2. A slot whose time has passed is never planned (and never created).
 *   3. Otherwise the first idea that fits is assigned (see `fits`); each idea is used once.
 *      A video slot gets its fallback format and state "needs_media": no idea carries ready media
 *      until the clip cutter ships, so the slot is never silently empty and never a missing video.
 *   4. No idea fits: the slot stays "open" with a reason Ali can read. Nothing is generated to fill it.
 * Monday-session six-pack (BE5.4): an idea tagged with a six_role fits ONLY the slot whose source is that role
 * (exact); untagged session ideas keep the BE3.3 rule as a loose fit. Backlog clips (BE5.4) loosely fit any video
 * slot except the promo, recap and teaser, so a session's own ideas and Ali's captures always win.
 * The mixGuard report covers every slot that holds or will hold a post, and is attached to the week.
 *
 * What's working (Release 5, W3), only when `rank` is given (the switch is on): the fit classes keep their order, so an
 * exact idea always beats a loose one. Within the best class, ideas whose (slot pillar, idea source) group has a median
 * go first, highest first; the rest keep today's order after them, and ties keep today's order. An explore slot instead
 * takes the idea from the group with the fewest window posts (ties: oldest, then id), so untested kinds keep being tried.
 * With no `rank`, every pick is exactly today's.
 */

export interface PlanIdea {
  id: string;
  source: IdeaSource;
  source_ref: string | null;
  pillar: string | null;
  created_at: Date;
  six_role?: SixRole | null;
}

export interface ExistingSlot { id: string; local_date: string; slot_key: string; state: string; idea_item_id: string | null }

export type SlotAction = 'keep' | 'plan' | 'open' | 'past';

export interface SlotDecision {
  key: string;
  grid: GridSlot;
  source: string | null;
  existing: ExistingSlot | null;
  action: SlotAction;
  idea_id: string | null;
  state: string;
  format: string;
  reason: string | null;
}

export interface WeekPlan { decisions: SlotDecision[]; mix: MixReport; open: Array<{ key: string; label: string | null; reason: string }> }

export const slotKey = (localDate: string, slotKeyName: string): string => `${localDate}/${slotKeyName}`;

const kindOf = (ref: string | null): string => (ref ? ref.slice(ref.indexOf(':') + 1) : '');
const isCapture = (i: PlanIdea): boolean => i.source === 'typed' || i.source === 'voice';

/** Slots a backlog clip never takes: they need this week's session. */
const SESSION_ONLY = new Set(['monday_session.promo', 'monday_session.recap', 'monday_session.teaser']);

/** Which ideas may fill a slot, given the slot's declared source (weekly_slots.json), pillar and grid format. */
export function fits(source: string | null, pillar: string, idea: PlanIdea, format: string | null = null): 'exact' | 'loose' | false {
  if (idea.source === 'backlog') return format === 'video' && !SESSION_ONLY.has(source ?? '') ? 'loose' : false;
  if (source?.startsWith('monday_session.')) {
    if (idea.source !== 'monday_session') return false;
    const role = source.slice('monday_session.'.length);
    if (idea.six_role) return idea.six_role === role ? 'exact' : false;
    const k = kindOf(idea.source_ref);
    if (role === 'recap') return k.startsWith('recap:') || k === 'quote' || k === 'topic' ? 'loose' : false;
    if (role.startsWith('clip_')) return k.startsWith('moment:') ? 'loose' : false;
    return false; // promo and teaser come only from the six-pack
  }
  if (source === 'shipped_work') return idea.source === 'shipped_work' ? 'exact' : false;
  // Every other slot takes Ali's own captures: same pillar first, then an idea he gave no pillar.
  if (!isCapture(idea)) return false;
  if (idea.pillar === pillar) return 'exact';
  return idea.pillar == null ? 'loose' : false;
}

export function openReason(source: string | null, pillarLabel: string): string {
  if (source === 'monday_session.promo') return "No promo idea yet: the six-pack makes it from the class's plan once the class has one.";
  if (source === 'monday_session.teaser') return 'No teaser idea yet: the six-pack makes it on the Tuesday after the class.';
  if (source === 'monday_session.recap') return 'No recap idea from a Monday session is waiting.';
  if (source?.startsWith('monday_session.clip_')) return 'No clip from a Monday session or the backlog is waiting.';
  if (source === 'shipped_work') return 'No shipped work has been marked shareable.';
  return `No new idea for ${pillarLabel}. Capture one, or leave the slot empty.`;
}

/** Monday-session ideas freshest first (last week's class beats an older one); Ali's captures oldest first. */
function ordered(ideas: readonly PlanIdea[]): PlanIdea[] {
  const t = (i: PlanIdea) => i.created_at.getTime();
  return [...ideas].sort((a, b) => {
    const sa = a.source === 'monday_session' ? -t(a) : t(a);
    const sb = b.source === 'monday_session' ? -t(b) : t(b);
    return sa - sb || a.id.localeCompare(b.id);
  });
}

/** Release 5 (W3): the "what's working" order. Given only when the switch is on. */
export interface PlanRank {
  /** The (pillar, source) group's median score when it has one to rank by, else null (today's order, after the scored). */
  groupMedian(pillar: string, source: string): number | null;
  /** Window posts in the (pillar, source) group; 0 means untested. */
  windowCount(pillar: string, source: string): number;
  /** Slots that explore, as `<day>.<slot_key>`: positions 4, 8 and 12 of the program's own slot_grid order. */
  explore: ReadonlySet<string>;
}

export const exploreKey = (g: Pick<GridSlot, 'day' | 'slot_key'>): string => `${g.day}.${g.slot_key}`;

/** The idea a slot takes: the best fit class first (exact, then loose), then the rank's order within it when there is one. */
export function pickIdea(free: readonly PlanIdea[], source: string | null, g: GridSlot, rank?: PlanRank): PlanIdea | undefined {
  const exact = free.filter((i) => fits(source, g.pillar, i, g.format) === 'exact');
  const best = exact.length ? exact : free.filter((i) => fits(source, g.pillar, i, g.format) === 'loose');
  if (!rank || best.length === 0) return best[0];
  if (rank.explore.has(exploreKey(g))) {
    return [...best].sort((a, b) => rank.windowCount(g.pillar, a.source) - rank.windowCount(g.pillar, b.source)
      || a.created_at.getTime() - b.created_at.getTime() || a.id.localeCompare(b.id))[0];
  }
  // Array.prototype.sort is stable, so equal medians keep today's order.
  const scored = best.map((i) => ({ i, m: rank.groupMedian(g.pillar, i.source) })).filter((x): x is { i: PlanIdea; m: number } => x.m !== null);
  return scored.sort((a, b) => b.m - a.m)[0]?.i ?? best[0];
}

export interface PlanWeekInput {
  grid: readonly GridSlot[];
  /** Declared source per slot key (`<local_date>/<slot_key>`), from the program's slot grid. */
  sources: ReadonlyMap<string, string | null>;
  ideas: readonly PlanIdea[];
  existing: readonly ExistingSlot[];
  pillars: readonly PillarCap[];
  now: Date;
  /** Release 5 (W3). Absent: today's picks, exactly. */
  rank?: PlanRank;
}

export function planWeek(input: PlanWeekInput): WeekPlan {
  const byKey = new Map(input.existing.map((e) => [slotKey(String(e.local_date).slice(0, 10), e.slot_key), e]));
  const label = (p: string) => input.pillars.find((c) => c.key === p)?.label ?? p;
  const pool = ordered(input.ideas);
  const used = new Set<string>();
  const decisions: SlotDecision[] = [];

  for (const g of input.grid) {
    const key = slotKey(g.local_date, g.slot_key);
    const source = input.sources.get(key) ?? null;
    const existing = byKey.get(key) ?? null;
    const base = { key, grid: g, source, existing, format: g.format };
    if (existing && existing.state !== 'open') {
      decisions.push({ ...base, action: 'keep', idea_id: existing.idea_item_id, state: existing.state, reason: null });
      continue;
    }
    if (g.scheduled_for.getTime() <= input.now.getTime()) {
      decisions.push({ ...base, action: 'past', idea_id: null, state: existing?.state ?? 'open', reason: null });
      continue;
    }
    const free = pool.filter((i) => !used.has(i.id));
    const pick = pickIdea(free, source, g, input.rank);
    if (!pick) {
      decisions.push({ ...base, action: 'open', idea_id: null, state: 'open', reason: openReason(source, label(g.pillar)) });
      continue;
    }
    used.add(pick.id);
    if (g.format === 'video') {
      const fallback = g.fallback_format ?? g.format;
      decisions.push({
        ...base, action: 'plan', idea_id: pick.id, state: 'needs_media', format: fallback,
        reason: g.fallback_format ? `Needs media: posts as ${fallback} until the video is ready.` : 'Needs media: no fallback format, the video must be ready.',
      });
    } else {
      decisions.push({ ...base, action: 'plan', idea_id: pick.id, state: 'planned', reason: null });
    }
  }

  const posts: PlannedPost[] = decisions
    .filter((d) => !['open', 'skipped', 'missed'].includes(d.state) && d.action !== 'past')
    .map((d) => ({
      slot: `${d.grid.day}/${d.grid.slot_key}`,
      pillar: d.grid.pillar,
      // At plan time a post "names a Colaberry offer" exactly when it sits in the Proof and offer pillar.
      isOffer: d.grid.pillar === 'proof_offer',
      ctas: d.grid.cta_audience && d.grid.cta_audience !== 'none' ? [d.grid.cta_audience] : [],
    }));
  const mix = mixGuard(posts, { pillars: input.pillars });
  const open = decisions.filter((d) => d.action === 'open').map((d) => ({ key: d.key, label: d.grid.label, reason: d.reason as string }));
  return { decisions, mix, open };
}
