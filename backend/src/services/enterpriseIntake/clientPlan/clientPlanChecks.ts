/**
 * clientPlanChecks - what a person should look at before approving a client's plan. PURE.
 *
 * A flag never blocks by itself: Ali reads it and approves anyway, or fixes the source and builds the plan again.
 * `not_publishable` is the exception: the publish gate refuses such a plan whoever approves it.
 */
import type { BuildPlan } from '../../sbp/planContract';
import type { SourceReportRow } from './clientPlanSources';

export const MIN_STORIES = 12;
export const MIN_REQUIREMENTS = 10;

export type PlanFlagCode = 'thin' | 'unreadable_source' | 'cut_source' | 'held_back' | 'open_questions' | 'research_only' | 'not_publishable';
export interface PlanFlag { code: PlanFlagCode; message: string; details: string[] }

export interface PlanCheckInput {
  plan: BuildPlan;
  blocking: string[];
  report: SourceReportRow[];
  heldBack: string[];
  openQuestions: string[];
  said: string;
  research: string;
}

const MAX_DETAILS = 20;
const clip = (s: string) => (s.length > 300 ? `${s.slice(0, 299)}…` : s);
const flag = (code: PlanFlagCode, message: string, details: string[]): PlanFlag => ({ code, message, details: details.slice(0, MAX_DETAILS).map(clip) });
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function checkClientPlan(i: PlanCheckInput): PlanFlag[] {
  const flags: PlanFlag[] = [];
  const stories = i.plan.stories.length;
  const requirements = i.plan.requirements.length;
  if (i.blocking.length) flags.push(flag('not_publishable', 'This plan has a gap that stops it from being published. Build it again.', i.blocking));
  if (stories < MIN_STORIES || requirements < MIN_REQUIREMENTS) {
    flags.push(flag('thin', `The plan is thin: ${n(stories, 'story', 'stories')} and ${n(requirements, 'requirement')}.`, []));
  }
  const unreadable = i.report.filter((r) => !r.readable);
  if (unreadable.length) flags.push(flag('unreadable_source', `${n(unreadable.length, 'file')} could not be read, so the plan was built without ${unreadable.length === 1 ? 'it' : 'them'}.`, unreadable.map((r) => r.label)));
  const cut = i.report.filter((r) => r.used < r.chars);
  if (cut.length) {
    flags.push(flag('cut_source', `${n(cut.length, 'source')} ${cut.length === 1 ? 'was' : 'were'} too long to use in full.`,
      cut.map((r) => `${r.label}: used ${r.used.toLocaleString('en-US')} of ${r.chars.toLocaleString('en-US')} characters`)));
  }
  if (i.heldBack.length) flags.push(flag('held_back', `${n(i.heldBack.length, 'interview point')} could not be matched to the client's words.`, i.heldBack));
  if (i.openQuestions.length) flags.push(flag('open_questions', `${n(i.openQuestions.length, 'question')} from the interview ${i.openQuestions.length === 1 ? 'is' : 'are'} still open.`, i.openQuestions));
  const fromResearch = researchOnly(i.plan, i.said, i.research);
  if (fromResearch.length) flags.push(flag('research_only', `${n(fromResearch.length, 'requirement')} may come from our research, not from the client.`, fromResearch));
  return flags;
}

/** Crude on purpose: enough to match "invoices" to "invoice". */
const stem = (w: string): string => w.replace(/(?:ing|ies|ed|es|s|y)$/, '');
const wordsOf = (s: string): string[] => [...new Set((s.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || []).map(stem).filter((w) => w.length >= 3))];

/**
 * Requirements that share words with the research that the client never used. A word comparison, so it is a prompt to
 * look, not proof: two or more such words, making up at least a quarter of the requirement.
 */
export function researchOnly(plan: BuildPlan, said: string, research: string): string[] {
  if (!research.trim()) return [];
  const client = new Set(wordsOf(said));
  const background = new Set(wordsOf(research));
  return plan.requirements.filter((r) => {
    const words = wordsOf(r.statement);
    const only = words.filter((w) => background.has(w) && !client.has(w));
    return only.length >= 2 && only.length / words.length >= 0.25;
  }).map((r) => `${r.id}: ${r.statement}`);
}
