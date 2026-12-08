/**
 * govWorkTabs (GV2.1, Gov Contracts process Release 2): the three gated work tabs of one gov contract.
 *
 * Design (approved by Ali 2026-12-08, "When the intern opens a work tab"): each assigned contract has three work tabs that
 * open in order. Each opens once with its instructions (a prompt for the intern's Claude Code tab) and reopens the same.
 *   1 Orient   P1-P2  opens when Ali assigns the contract      ends with the client email draft sent to Ali
 *   2 Draft    P3-P4  opens when Orient's steps verify         ends with a full draft, no open deal-breaking needs
 *   3 Package  P5-P7  opens when Draft's steps verify          ends with "Send for review" -> Sharath -> Ali
 * P8 (mark submitted) is Ali's and belongs to no tab.
 *
 * Pure: no I/O. From the contract's P-step statuses (student_tasks rows, verified_at set by a commit naming the story id)
 * and the tabs already opened (govWorkTabStore), it returns each tab's state:
 *   locked  the previous tab's steps are not all verified (or this tab's steps are not on file); `lockedReason` says why
 *   open    may be opened (or reopened); some of its steps are not verified yet
 *   done    every one of its steps is verified (it still reopens, to look back)
 * A tab already opened keeps the instructions it was opened with, so a reopen shows the same text.
 */
import { proposalReadinessTaskColumns, type ProposalStoryId } from '../sbp/proposalReadinessStories';
import type { BuildPlan } from '../sbp/planContract';

export const WORK_TAB_KEYS = ['orient', 'draft', 'package'] as const;
export type WorkTabKey = (typeof WORK_TAB_KEYS)[number];
export type WorkTabState = 'locked' | 'open' | 'done';

interface WorkTabDef {
  key: WorkTabKey;
  number: 1 | 2 | 3;
  label: string;
  range: string;
  steps: readonly ProposalStoryId[];
  loads: string;
  endsWith: string;
}

export const WORK_TABS: readonly WorkTabDef[] = [
  { key: 'orient', number: 1, label: 'Orient', range: 'P1-P2', steps: ['STORY-P1', 'STORY-P2'],
    loads: 'the scoring rubric, the deadline, the solicitation summary, the one authorized client contact, and the P1 and P2 instructions',
    endsWith: 'the client email DRAFT sent to Ali for approval (never sent to the client by you)' },
  { key: 'draft', number: 2, label: 'Draft', range: 'P3-P4', steps: ['STORY-P3', 'STORY-P4'],
    loads: 'the proposal outline, every requirement, the needs list and who each need goes to',
    endsWith: 'a full draft with no open deal-breaking needs' },
  { key: 'package', number: 3, label: 'Package', range: 'P5-P7', steps: ['STORY-P5', 'STORY-P6', 'STORY-P7'],
    loads: 'the six gates, the human QA checklist, and the package builder',
    endsWith: '"Send for review": the package goes to Sharath for the facts review, then to Ali for the gold gate' },
];

/** One P step as the tabs read it: its story id and whether a commit verified it. */
export interface StepStatus { storyId: string; title?: string; verified: boolean }

/** A tab that was opened (one row per contract and tab in gov_work_tabs). */
export interface OpenedTab { id: string; tab: WorkTabKey; openedBy: string; openedAt: string; instructions: string }

export interface WorkTabView {
  key: WorkTabKey;
  number: number;
  label: string;
  range: string;
  state: WorkTabState;
  lockedReason: string | null;
  steps: Array<{ storyId: string; title: string; verified: boolean; onFile: boolean }>;
  opened: { id: string; openedBy: string; openedAt: string; openedAtCt: string } | null;
  /** The prompt for the intern's Claude tab: the stored one once opened, else the one it would open with. Null while locked. */
  instructions: string | null;
}

export interface ContractContext { projectId: string; title: string }

export const isWorkTabKey = (v: unknown): v is WorkTabKey => typeof v === 'string' && (WORK_TAB_KEYS as readonly string[]).includes(v);

/** "Dec 8, 9:40 AM CT". Times shown to people are Central. */
export function centralTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
}

function stepTitles(title: string): Map<string, { title: string; build: string }> {
  // Only project_name is read by proposalReadinessTaskColumns; the rest of a BuildPlan is irrelevant here.
  const cols = proposalReadinessTaskColumns({ project_name: title } as unknown as BuildPlan);
  return new Map(cols.map((c) => [c.story_id, { title: c.title, build: c.build }]));
}

/** Pure: the prompt one work tab opens with. Grounded in the P-step build text in proposalReadinessStories.ts. */
export function workTabInstructions(def: WorkTabDef, ctx: ContractContext, steps: readonly StepStatus[]): string {
  const specs = stepTitles(ctx.title);
  const next = WORK_TABS.find((t) => t.number === def.number + 1);
  const lines = [
    `Gov contract work tab ${def.number} of 3: ${def.label} (${def.range}) for "${ctx.title}" (delivery project ${ctx.projectId}).`,
    `Load first: ${def.loads}. They are on the contract's Brief in SYNAPSE and in my Enterprise project; read them before doing anything.`,
    '',
    'The steps, in order:',
  ];
  for (const id of def.steps) {
    const s = specs.get(id);
    const st = steps.find((x) => x.storyId === id);
    lines.push(`- ${id}: ${s?.title ?? id}${st?.verified ? ' (already verified)' : ''}`, `  ${s?.build ?? ''}`.trimEnd());
  }
  lines.push(
    '',
    'Done means: for each step, a commit whose message names its story id (for example STORY-P1) and .colaberry/progress.json updated, then push or Sync so Enterprise verifies it.',
    next ? `When every step above verifies, the ${next.label} tab opens on the contract card in SYNAPSE.` : 'This is the last work tab. P8 (mark submitted) is Ali\'s: never mark it.',
    `This tab ends with ${def.endsWith}.`,
    'Rules: drafts only; nothing goes to a client, a portal or Sharath without its recorded approval; never invent a fact, a price, a date or a reference; every claim cites its source.',
    'If I need something from Ali or Sharath, help me file it as a need from the Tab Board (Enterprise tab), not by email.',
  );
  return lines.join('\n');
}

/** Pure: the three tabs of one contract. `steps`: the contract's P-step statuses (any order, extra rows ignored). */
export function computeWorkTabs(ctx: ContractContext, steps: readonly StepStatus[], opened: readonly OpenedTab[]): WorkTabView[] {
  const byId = new Map(steps.map((s) => [s.storyId, s]));
  const specs = stepTitles(ctx.title);
  const out: WorkTabView[] = [];
  let prev: { label: string; done: boolean; firstOpen: string | null } | null = null;
  for (const def of WORK_TABS) {
    const tabSteps = def.steps.map((id) => {
      const s = byId.get(id);
      return { storyId: id, title: s?.title || specs.get(id)?.title || id, verified: !!s?.verified, onFile: !!s };
    });
    const missing = tabSteps.filter((s) => !s.onFile);
    let lockedReason: string | null = null;
    if (prev && !prev.done) {
      lockedReason = `Opens when ${prev.label}'s steps verify${prev.firstOpen ? `: ${prev.firstOpen} is not verified yet` : ''}.`;
    } else if (missing.length) {
      lockedReason = `This contract's ${missing.map((m) => m.storyId.replace('STORY-', '')).join(', ')} ${missing.length > 1 ? 'steps are' : 'step is'} not on file yet. Ask Ali to rebuild the contract's project.`;
    }
    // Cumulative: a tab is done only when it is not locked, so steps verified out of order never open a later tab early.
    const done: boolean = !lockedReason && tabSteps.every((s) => s.verified);
    const rec = opened.find((o) => o.tab === def.key) ?? null;
    const state: WorkTabState = lockedReason ? 'locked' : done ? 'done' : 'open';
    out.push({
      key: def.key, number: def.number, label: def.label, range: def.range, state, lockedReason, steps: tabSteps,
      opened: rec ? { id: rec.id, openedBy: rec.openedBy, openedAt: rec.openedAt, openedAtCt: centralTime(rec.openedAt) } : null,
      instructions: rec ? rec.instructions : state === 'locked' ? null : workTabInstructions(def, ctx, steps),
    });
    const firstOpen = tabSteps.find((s) => !s.verified);
    prev = { label: def.label, done, firstOpen: firstOpen ? firstOpen.storyId.replace('STORY-', '') : null };
  }
  return out;
}
