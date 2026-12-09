import { addDays, promotionSlots } from '../brief/briefCalendar';
import * as bc from './handoffBasecamp';
import { POSTING_WEEK_MARKER, contentTodoTitle, postingWeekHtml } from './contentTodo';

/**
 * Put the promotion week on Piyush and Sohail's content to-do when Ali approves the brief (WL9.6).
 *
 * ## WHY THIS IS A SECOND STEP RATHER THAN PART OF THE HANDOFF
 *
 * The week belongs to the NEXT class, which has no topic and no brief on the night of the last one.
 * Measured: the Dec 7 handoff ran at 20:42 Central on Dec 7; the Dec 14 brief was approved at 18:38
 * on Dec 8, nearly a day later. So the handoff creates the to-do and this adds the schedule to it
 * once the schedule exists.
 *
 * ## WHICH TO-DO IT LANDS ON
 *
 * The content to-do for the class a week before the air date, matched on its exact title. Weekly Live
 * runs Mondays, so for a Dec 14 air date that is the Dec 7 class, whose content Piyush is cutting in
 * the same week he shoots the promo Short. When no such to-do exists the function does nothing and
 * says so: a missing to-do is not worth inventing one for, because the handoff is what owns creating it.
 *
 * ## IT NEVER THROWS
 *
 * The caller is the approve path that sends Jackie her brief. That send is the promise; a failure
 * posting a convenience comment on another to-do must not fail it or make Ali approve twice.
 */

export interface AnnounceDeps {
  liveTarget: typeof bc.liveTarget;
  findTodoByTitle: (t: bc.HandoffTarget, title: string) => Promise<number | null>;
  listComments: typeof bc.listComments;
  personSgid: typeof bc.personSgid;
  postComment: typeof bc.postComment;
}

export const REAL_ANNOUNCE: AnnounceDeps = {
  liveTarget: bc.liveTarget,
  findTodoByTitle: bc.findTodoByTitle,
  listComments: bc.listComments,
  personSgid: bc.personSgid,
  postComment: bc.postComment,
};

export type AnnounceOutcome =
  | { posted: true; todoId: number; commentId: number }
  | { posted: false; reason: 'no_content_todo' | 'already_posted' | 'no_slots' | 'failed'; detail?: string };

/** The class whose content to-do carries this air date's promotion week: one week earlier. */
export const contentTodoDateFor = (airDate: string): string => addDays(airDate, -7);

export async function announcePostingWeek(
  p: { airDate: string; approvedOn: string },
  deps: AnnounceDeps = REAL_ANNOUNCE,
): Promise<AnnounceOutcome> {
  try {
    const slots = promotionSlots(p.approvedOn, p.airDate);
    if (!slots.length) return { posted: false, reason: 'no_slots' };

    const target = deps.liveTarget();
    const title = contentTodoTitle(contentTodoDateFor(p.airDate));
    const todoId = await deps.findTodoByTitle(target, title);
    if (!todoId) return { posted: false, reason: 'no_content_todo', detail: title };

    const existing = await deps.listComments(target, todoId);
    if (existing.some((c) => String(c.content || '').includes(POSTING_WEEK_MARKER))) {
      return { posted: false, reason: 'already_posted' };
    }

    const people = [...(target.assignee ? [target.assignee] : []), ...target.mentions];
    const mentionSgids = await Promise.all(people.map((id) => deps.personSgid(id)));
    const commentId = await deps.postComment(target, todoId, postingWeekHtml({ slots, airDate: p.airDate, mentionSgids }));
    return { posted: true, todoId, commentId };
  } catch (e) {
    return { posted: false, reason: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
}
