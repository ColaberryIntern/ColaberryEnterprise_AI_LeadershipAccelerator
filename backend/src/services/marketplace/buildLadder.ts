/**
 * buildLadder - Won: the build spec and the Claude Code build ladder it becomes (Marketplace Intake MK3.2,
 * CC-20261206-ab28; build spec section 9). Pure: no I/O.
 *
 *   ladderPrompt(input)    the model prompt. Input is OUR data only: the scope the person typed at Won (from the
 *                          contract, in their own words) and our matched services. Never the marketplace post or the
 *                          proposal letter: the ladder lives in Basecamp, which outlives the 24-hour rule on
 *                          marketplace text, and the letter can echo the post (Ali, 2026-12-06, option A).
 *   parseSpec(content)     the model's JSON -> a checked BuildSpec (house style applied; 1 to MAX_FEATURES features)
 *   ladderPlan(spec, ctx)  the whole ladder, rendered before anything is written: Control, Release 1, Ship
 *
 * Codes: B0.x Control, B1.x Release 1 (one per feature, padded to MIN_BUILD with a data-model and an acceptance-test
 * to-do), B2.x Ship. Every to-do is assigned, due on a working day (one per working day, in order), and carries the
 * run line and the ladder marker.
 */
import { z } from 'zod';
import { americanize, stripDashes } from './draftProposalCheck';
import { addWorkdays } from './marketplaceTicket';
import { ticketHtml, type LadderTodo } from './buildLadderRender';

export const MIN_BUILD = 3;
export const MAX_FEATURES = 8;
export const ladderMarker = (opportunityId: string): string => `Build ladder for opportunity ${opportunityId}`;

const Text = z.string().trim().min(1).max(600);
const SpecSchema = z.object({
  goal: Text,
  users: z.array(Text).min(1).max(6),
  features: z.array(z.object({ name: z.string().trim().min(1).max(80), what: Text, acceptance: z.array(Text).min(1).max(6) })).min(1).max(20),
  constraints: z.array(Text).max(10).default([]),
  acceptance: z.array(Text).min(1).max(10),
});
export type BuildSpec = z.infer<typeof SpecSchema> & { dropped: string[] };

export interface LadderInput { scope: string; services: Array<{ name: string; category: string | null; typicalWeeks: number | null }> }

export function ladderPrompt(i: LadderInput): { system: string; user: string } {
  const system = [
    'You turn a won consulting job into a short build spec for an engineering team that builds with Claude Code.',
    'Use ONLY the scope and services given. Never invent client names, numbers, dates, prices, people or results.',
    'Return JSON only: {"goal": string, "users": string[], "features": [{"name": string, "what": string, "acceptance": string[]}],',
    '"constraints": string[], "acceptance": string[]}. 1 to 8 features, each small enough to build and test in a day or two.',
    'Acceptance lines are machine-checkable. American spelling. No em dashes.',
  ].join('\n');
  const services = i.services.map((s) => `- ${s.name}${s.category ? ` (${s.category})` : ''}${s.typicalWeeks ? `, typically ${s.typicalWeeks} weeks` : ''}`).join('\n') || '- none matched';
  return { system, user: `Scope (the person's own words, from the signed contract):\n${i.scope}\n\nOur matched services:\n${services}` };
}

const tidy = (s: string) => stripDashes(americanize(s).text).text;

/** null when the content is not a usable spec (the caller reports model_failed; nothing is written). */
export function parseSpec(content: string | null | undefined): BuildSpec | null {
  let json: unknown;
  try { json = JSON.parse(String(content ?? '')); } catch { return null; } // not JSON: the caller logs model_failed
  const r = SpecSchema.safeParse(json);
  if (!r.success) return null;
  const s = r.data;
  return {
    goal: tidy(s.goal), users: s.users.map(tidy), constraints: s.constraints.map(tidy), acceptance: s.acceptance.map(tidy),
    features: s.features.slice(0, MAX_FEATURES).map((f) => ({ name: tidy(f.name), what: tidy(f.what), acceptance: f.acceptance.map(tidy) })),
    dropped: s.features.slice(MAX_FEATURES).map((f) => tidy(f.name)),
  };
}

export interface LadderContext { opportunityId: string; jobLabel: string; listName: string; wonDay: string; assigneeIds: number[] }
export interface LadderGroup { name: string; todos: Array<LadderTodo & { content: string; dueOn: string; html: string }> }

/** The whole ladder (groups in order, to-dos in order), every to-do rendered. Pure and deterministic. */
export function ladderPlan(spec: BuildSpec, ctx: LadderContext): LadderGroup[] {
  const shared = { goal: spec.goal, users: spec.users, constraints: spec.constraints };
  const features = [...spec.features];
  if (features.length < MIN_BUILD) features.unshift({ name: 'Data model and seed fixtures', what: 'Create the data model, migrations and obviously fake seed fixtures every later to-do builds on.', acceptance: ['Migrations run up and down cleanly', 'Seed fixtures load twice without duplicates'] });
  while (features.length < MIN_BUILD) features.push({ name: 'End-to-end acceptance tests', what: 'Automate the overall acceptance criteria as end-to-end tests.', acceptance: spec.acceptance });
  const control: LadderTodo[] = [
    { code: 'B0.1', kind: 'ai', title: 'Stage the build: repo, branch and run directory', what: `Create the client's own repository and a workstream branch, and stage this ladder's spec in a run directory. Goal: ${spec.goal}`, acceptance: ['The repo and branch exist', 'The run directory holds this spec'], ...shared, dropped: spec.dropped },
    { code: 'B0.2', kind: 'ai', title: 'Execution contract and plan, independently audited', what: 'Write the execution contract and the plan for Release 1, and have them graded by the plan auditor.', acceptance: ['Plan audit PASS at 18 of 20 or better'], ...shared },
  ];
  const release: LadderTodo[] = features.map((f, n) => ({ code: `B1.${n + 1}`, kind: 'ai', title: f.name, what: f.what, acceptance: f.acceptance, ...shared }));
  const ship: LadderTodo[] = [
    { code: 'B2.1', kind: 'ai', title: 'Quality gate', what: 'Run the full quality gate on the release branch: type check, unit and integration tests, lint.', acceptance: ['Every gate passes', ...spec.acceptance], ...shared },
    { code: 'B2.2', kind: 'ai', title: 'Open the pull request', what: 'Open ONE pull request for Release 1 with the break list and test evidence. A person merges it.', acceptance: ['The PR links every to-do in this ladder'], ...shared },
    { code: 'B2.3', kind: 'ai', title: 'Deploy and verify in production', what: 'Deploy with the documented mechanism and have the live release checked by the production verifier.', acceptance: ['Production verifier PASS'], ...shared },
    { code: 'B2.4', kind: 'human', title: 'Client sign-off, then Mark delivered in SYNAPSE', what: 'Show the client the result. After their sign-off, press Mark delivered in SYNAPSE.', acceptance: ['Status is delivered'], ...shared },
  ];
  let day = addWorkdays(ctx.wonDay, 1);
  const render = (t: LadderTodo) => {
    const dueOn = day; day = addWorkdays(day, 1);
    const tag = t.kind === 'ai' ? '🤖 [AI]' : '🧑 [Human]';
    return { ...t, dueOn, content: `${t.code} ${tag} ${t.title}`.slice(0, 200), html: ticketHtml(t, ctx, ladderMarker(ctx.opportunityId)) };
  };
  return [
    { name: `Build · Control (${ctx.jobLabel})`, todos: control.map(render) },
    { name: `Build · Release 1 (${ctx.jobLabel})`, todos: release.map(render) },
    { name: `Build · Ship (${ctx.jobLabel})`, todos: ship.map(render) },
  ];
}
