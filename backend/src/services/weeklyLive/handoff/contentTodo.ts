import { addDays, label, type PromoSlot } from '../brief/briefCalendar';
import { shortDate } from './handoffRules';

/**
 * The content work order (WL9.6): the to-do Piyush and Sohail actually work from after a Weekly Live
 * class, holding the long video, the Shorts, the quote cards and the LinkedIn post.
 *
 * ## WHY THIS EXISTS
 *
 * The same-night handoff delivered the raw material and stopped there. Ep 1 (Nov 23) and Ep 2 (Nov 30)
 * each had a content to-do, both written by hand; the Dec 7 class got none until someone noticed on
 * Dec 8 and made one. Piyush's words were that he did not have it and needed it in a to-do. A comment
 * on the video to-do is not a work order: it carries no assignee and no due date, so nothing tracks it.
 *
 * ## WHY THE POSTING WEEK IS NOT IN THE DESCRIPTION
 *
 * It cannot be. The promotion week belongs to the NEXT class, and at handoff time that class has no
 * chosen topic and no brief: the Dec 7 handoff ran at 20:42 Central on Dec 7, and the Dec 14 brief was
 * not approved until 18:38 on Dec 8. So the week is added later, by `postingWeekHtml`, when the brief
 * is approved and the slots exist. Writing a placeholder week at handoff time would be inventing a
 * schedule for a class nobody had picked yet.
 *
 * Idempotency: the to-do is matched on this exact title before anything is created, the same rule the
 * video to-do uses, so a repeated sweep adopts the existing one. `postingWeekHtml` is posted behind a
 * marker check by the caller for the same reason.
 */

/** Seven days after class, matching the Ep 2 to-do (Nov 30 class, due Dec 7). */
export function contentDueOn(sessionDate: string): string {
  return addDays(sessionDate, 7);
}

/** The one content to-do per class, matched by this exact title before anything is created. */
export function contentTodoTitle(sessionDate: string): string {
  return `Weekly Live content ${shortDate(sessionDate)}: long video, Shorts, quote cards and LinkedIn post`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mention = (sgid: string) => `<bc-attachment sgid="${esc(sgid)}" content-type="application/vnd.basecamp.mention"></bc-attachment>`;

/** The rules every piece carries. Kept here so the wording cannot drift between episodes. */
export const CONTENT_RULES: readonly string[] = [
  'Never advertise the class as costing nothing. The house wording is "$0 to start" or "No card needed" and nothing else, in the video, the caption, the thumbnail and the on-screen type alike. The recording may contain other wording, so cut it. Texas Workforce Commission rule 807.172(d).',
  'No Anthropic or Claude logos, and nothing that suggests a partnership.',
  'No statistics on graphics, including run costs and vote counts.',
  'No attendee faces, names, voices or chat messages. The transcript is internal only.',
  'Every piece ends with "Weekly Live, Mondays 6:30 PM Central" and the link.',
];

/**
 * The description written when the to-do is created. Everything in here is knowable the night of the
 * class: what the episode was, where its video and transcript are, what to make, and the rules.
 */
export function contentDescription(p: { classTitle: string; sessionDate: string; videoTodoTitle: string }): string {
  const when = shortDate(p.sessionDate);
  return [
    `<div><strong>What this is:</strong> the content for Weekly Live ${esc(when)}, "${esc(p.classTitle)}". The class video and the speaker labeled Zoom transcript are posted as a comment on "${esc(p.videoTodoTitle)}". Start from there.</div>`,
    '<div><strong>Pieces</strong> (post each one here for Ali to approve): one long YouTube video of about 10 minutes, Shorts, three quote cards and one LinkedIn post.</div>',
    '<div><strong>Propose the cut list here first</strong> and let Ali approve it before you cut. There is no separate plan document for this episode.</div>',
    '<div><strong>Next week\'s posting schedule is added to this to-do as a comment</strong> once Ali approves the event brief, which is usually the day after class. It names the one date that is yours before the rest: the parody Short.</div>',
    '<div><strong>Rules for every piece:</strong></div>',
    `<ul>${CONTENT_RULES.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`,
    '<div><strong>Sohail:</strong> post the approved pieces on the posting days.</div>',
    '<div><strong>Done when:</strong> all pieces are approved here and posted.</div>',
  ].join('');
}

/** The marker the caller checks before posting the week, so a second approve never posts it twice. */
export const POSTING_WEEK_MARKER = 'Posting week for the next class';

/**
 * The comment added when the brief is approved: the dated promotion week, straight from the brief's own
 * slots rather than retyped, plus the one date that belongs to Piyush.
 *
 * `slots` carries a `who` per row and every promotion row is written against Jackie, so the table says
 * so plainly instead of leaving Sohail to assume a slot is his.
 */
export function postingWeekHtml(p: { slots: readonly PromoSlot[]; airDate: string; mentionSgids: string[] }): string {
  const rows = p.slots
    .map((s) => `<tr><td><strong>${esc(s.when)}</strong></td><td>${esc(s.who)}</td><td>${esc(s.task)}</td></tr>`)
    .join('');
  const shortLine = p.slots.find((s) => /parody Short/i.test(s.task));
  const pieces = [
    `<div>${p.mentionSgids.map(mention).join(' ')} <strong>${esc(POSTING_WEEK_MARKER)}</strong>, ${esc(label(p.airDate))}, from the brief Ali just approved.</div>`,
    `<table><tr><th>When</th><th>Who</th><th>What goes out</th></tr>${rows}</table>`,
  ];
  if (shortLine) {
    pieces.push(
      `<div><strong>Piyush, the date that is yours is ${esc(shortLine.when)}:</strong> the parody Short. If it is not ready that day falls back to the other post, so it is not a blocker, but the Short is the better one.</div>`,
    );
  }
  pieces.push(
    '<div><strong>Sohail:</strong> every promotion slot above is written against Jackie in the brief. If you are posting any of them instead, agree the split with her first so a slot does not go out twice or not at all.</div>',
    '<div>The post copy for each day, the thumbnail concepts and the export sizes are on Jackie\'s to-do for that class, so they are not repeated here.</div>',
  );
  return pieces.join('');
}
