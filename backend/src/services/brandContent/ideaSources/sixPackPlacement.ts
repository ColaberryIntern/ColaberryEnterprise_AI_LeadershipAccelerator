/**
 * Places the Monday session six-pack into its slots and tells Ali what is missing (BE5.4, BCE-07).
 *
 * Runs in BrandIdeaSources (Tuesday 5:00 AM Central) right after mondaySession.ts made the ideas: it plans the
 * class's week with the planner's own guarded writes (plannerJob.planBrandWeek), reads the six target slots back,
 * and writes ONE note keyed "<session_id>:sixpack" naming each role that is not placed (mondaySixPack.sixPackNote).
 * So by 6:00 AM the six ideas are in their slots, or a note says what is missing.
 *
 * FAILURE. A planner or store error propagates to the job, which logs it per brand with its error class and goes on
 * to the next brand; the ideas are already saved, so the daily planner at 5:30 AM still places them. Re-running is
 * safe: the planner keeps every filled slot and the note is keyed.
 */
import type { Actor } from '../../content/contentWorkflowService';
import type { SixRole } from '../ideaStore';
import { createSourcedIdea, type InboxDeps } from '../ideasInbox';
import { planBrandWeek, type PlannerDeps } from '../plannerJob';
import type { ProgramView } from '../programStore';
import { slotGrid, type SlotGridProgram } from '../slotGrid';
import { addDays } from '../zonedTime';
import type { MondayReport } from './mondaySession';
import { sixPackNote, sixPackStatus, type RoleSlot, type RoleStatus } from './mondaySixPack';

const JOB_ACTOR: Actor = { adminId: null, email: null };

export interface SixPackResult { rows: Array<{ role: SixRole; status: RoleStatus; local_date: string }>; note: boolean }

/** The six target slots: every grid slot whose source is a monday_session role; the promo is next week's. */
export function sixPackTargets(fields: SlotGridProgram, monday: string): RoleSlot[] {
  const sources = new Map(fields.slot_grid.slots.map((s) => [`${s.day}/${s.slot_key}`, (s as { source?: string }).source ?? null]));
  const pick = (weekStart: string, wantPromo: boolean): RoleSlot[] => slotGrid(fields, weekStart).flatMap((g) => {
    const src = sources.get(`${g.day}/${g.slot_key}`) ?? '';
    if (!src.startsWith('monday_session.')) return [];
    const role = src.slice('monday_session.'.length) as SixRole;
    if ((role === 'promo') !== wantPromo) return [];
    return [{ role, local_date: g.local_date, slot_key: g.slot_key, scheduled_for: g.scheduled_for }];
  });
  return [...pick(monday, false), ...pick(addDays(monday, 7), true)];
}

export async function placeSixPack(program: ProgramView, report: MondayReport, d: { planner: PlannerDeps; inbox: InboxDeps }): Promise<SixPackResult | null> {
  if (!report.session_id || !report.six) return null;
  await planBrandWeek(program, report.monday, true, d.planner);
  const fields = program.fields as unknown as SlotGridProgram;
  const targets = sixPackTargets(fields, report.monday);
  const slots = await d.planner.store.slots(program.brand_id, [...new Set(targets.map((t) => t.local_date))]);
  const rows = sixPackStatus(targets, slots, report.six.ideas, d.planner.now());
  const note = sixPackNote(report.monday, rows, report.six.missing);
  if (note) {
    await createSourcedIdea(program, JOB_ACTOR, { source: 'monday_session', source_ref: `${report.session_id}:sixpack`, note: true, title: note.title, body: note.body }, d.inbox);
  }
  return { rows, note: !!note };
}
