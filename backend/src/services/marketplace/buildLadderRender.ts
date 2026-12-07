/**
 * buildLadderRender - one build-ladder to-do in the house shape (MK3.2, CC-20261206-ab28), ported from the
 * kit-to-ladder skill's ticketHtml (.claude/skills/kit-to-ladder/scripts/render_ladder.js) as a typed, pure module.
 * Sections: run line, What, Why, Inputs, In scope, Out of scope, Acceptance, Tests, Verify, Close-out, marker.
 * Every value is escaped: the text comes from a model reading a person's scope note.
 */
import { esc } from '../board/boardBriefHtml';

export interface LadderTodo {
  code: string; kind: 'ai' | 'human'; title: string; what: string; acceptance: string[];
  goal: string; users: string[]; constraints: string[]; dropped?: string[];
}
export interface RenderContext { listName: string }

const head = (s: string) => `<div dir="auto"><strong>${esc(s)}</strong></div>`;
const bullets = (items: string[]) => `<ul dir="auto">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
const section = (title: string, items: string[] | string) =>
  (Array.isArray(items) && !items.length ? '' : `<br>${head(title)}${Array.isArray(items) ? bullets(items) : `<div dir="auto">${esc(items)}</div>`}`);

export const runLine = (t: Pick<LadderTodo, 'code' | 'title'>, listName: string): string =>
  `In a Claude Code session in the client's repo: \`/loop-architect Execute Basecamp ticket ${t.code} "${t.title}" (Marketplace Builds, list "${listName}"). The full spec is this ticket's description.\``;

export function ticketHtml(t: LadderTodo, ctx: RenderContext, marker: string): string {
  const inputs = [`Goal: ${t.goal}`, `Users: ${t.users.join('; ')}`, ...(t.constraints.length ? [`Constraints: ${t.constraints.join('; ')}`] : [])];
  const common = [section('What', t.what), section('Why', `This is ${t.code} of the build for this won job. Goal: ${t.goal}`), section('Inputs (read these first)', inputs)];
  const foot = `<br><div dir="auto">${esc(marker)} · ${esc(t.code)}</div>`;
  if (t.kind === 'human') {
    return [`<div dir="auto">🧑 <strong>[Human] for a person</strong></div>`, ...common, section('Done when', t.acceptance), foot].join('');
  }
  return [
    `<div dir="auto">🤖 <strong>[AI] Loop Architect ticket</strong></div>`,
    `<br>${head('How to run this ticket')}`, bullets([runLine(t, ctx.listName), 'The ticket is self-contained: paste its full text after `/loop-architect` if the session has no Basecamp access.']),
    ...common,
    section('In scope', [t.what]),
    section('Out of scope', ['Anything not in this ticket', 'Talking to the client (a person does that)', ...(t.dropped?.length ? [`Features beyond this ladder's cap, for a later release: ${t.dropped.join('; ')}`] : [])]),
    section('Acceptance criteria (machine-checkable; all must pass)', t.acceptance),
    section('Tests required (happy · failure · boundary · idempotency)', ['Happy path', 'Failure path: dependency down, malformed input, auth missing', 'Boundary: empty and maximum inputs', 'Idempotency: running it twice gives the same end state']),
    section('Verification commands', ['The repo\'s type check and test commands, output pasted in the close-out comment']),
    section('Close-out', ['Grade with the loop-task-verifier subagent: PASS is 11 of 12 with no zero', 'Close with two visual PDFs through the close gate']),
    foot,
  ].join('');
}
