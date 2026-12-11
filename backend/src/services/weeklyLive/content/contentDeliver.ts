import { label } from '../brief/briefCalendar';
import { contentDueOn } from '../handoff/contentTodo';
import type { ContentPlan } from './contentPlan';
import { renderContentPlan, type ContentFacts } from './contentRender';
import { sendContentPlan, type ContentSendDeps, type SendOutcome } from './contentSend';

/**
 * One step from a built plan to the plan sitting on Piyush's to-do (WL6.2): render it, make the PDF,
 * attach both, post the comment. Thin on purpose, so the controller stays a controller and the two
 * pieces either side stay independently testable.
 *
 * Who this is for is stated on the page rather than assumed, because every plan before this one was a
 * hand-written document whose audience was only ever implied by who happened to be mentioned.
 */

const DEFAULT_AUDIENCE = 'Piyush and Sohail';

export interface DeliverRequest {
  plan: ContentPlan;
  /** The class title as it was taught. Falls back to the plan's own topic. */
  classTitle?: string;
  /** "Ep 4". Falls back to the class date, which is always true even when the numbering is not known. */
  episodeLabel?: string;
  forWhom?: string;
}

/** The words around the plan: what to call the episode, when it aired, when the pieces are due. */
export function contentFacts(r: DeliverRequest): ContentFacts {
  return {
    episodeLabel: (r.episodeLabel || '').trim() || label(r.plan.airDate, { month: 'short', day: 'numeric', year: 'numeric' }),
    classTitle: (r.classTitle || '').trim() || r.plan.classTopic,
    airLabel: label(r.plan.airDate, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
    dueLabel: label(contentDueOn(r.plan.airDate), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
    forWhom: (r.forWhom || '').trim() || DEFAULT_AUDIENCE,
  };
}

export interface DeliverResult {
  outcome: SendOutcome;
  /** The rendered document, returned so a caller can show or keep it even when nothing was posted. */
  html: string;
}

export async function deliverContentPlan(r: DeliverRequest, deps?: ContentSendDeps): Promise<DeliverResult> {
  const html = renderContentPlan(r.plan, contentFacts(r));
  const outcome = await sendContentPlan({ plan: r.plan, html }, deps);
  return { outcome, html };
}
