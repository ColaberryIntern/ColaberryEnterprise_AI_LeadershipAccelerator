import type { BlueprintInputs, SelectedOpportunity } from '../../services/aliCardApi';

/**
 * SC4.3: "Watch them work" as data (06_EXPERIENCE_SPEC.md "Watch them work sequence"). Every opportunity uses the same
 * eight-node shape: incoming item, AI employee, AI employee, your decision, AI employee, your decision, AI employee,
 * result. AI steps take about 1.5 s; a decision waits for the visitor's Approve, however long that takes.
 *
 * Timing follows the approved reference page (arrival 0.9 s, AI steps 1.5 s, result 0.5 s, 0.22 s between nodes):
 * about 8.8 s without the two taps. The plan's "about 15 s" is the reference run with a visitor reading as it goes.
 */
export type NodeKind = 'in' | 'ai' | 'hu' | 'out';
export interface RunNode { kind: NodeKind; who: string; name: string; idle: string; working: string; done: string; icon: string }

export const ARRIVE_MS = 900;
export const AI_MS = 1500;
export const RESULT_MS = 500;
export const GAP_MS = 220;
export const DURATION: Record<Exclude<NodeKind, 'hu'>, number> = { in: ARRIVE_MS, ai: AI_MS, out: RESULT_MS };
const AI_ICONS = ['ri-inbox-archive-line', 'ri-calculator-line', 'ri-file-text-line', 'ri-calendar-schedule-line'];

/** Minutes of staff time each item gives back at these inputs. */
export const minutesBack = (i: BlueprintInputs): number => Math.round(i.minutesEach * i.recovery);

export function runNodes(o: Pick<SelectedOpportunity, 'incoming' | 'ai_roles' | 'ai_verbs' | 'outputs' | 'human_gates'>, inputs: BlueprintInputs): RunNode[] {
  const ai = (n: number): RunNode => ({
    kind: 'ai', who: 'AI employee', name: o.ai_roles[n], idle: o.ai_verbs[n], working: o.ai_verbs[n], done: o.outputs[n], icon: AI_ICONS[n],
  });
  const gate = (n: number, idle: string): RunNode => ({
    kind: 'hu', who: 'Your decision', name: o.human_gates[n], idle, working: 'Waiting for you', done: 'Approved by you', icon: 'ri-user-line',
  });
  return [
    { kind: 'in', who: 'Incoming', name: o.incoming, idle: 'Waiting to be picked up', working: 'Arrived', done: 'Arrived', icon: 'ri-mail-line' },
    ai(0), ai(1),
    gate(0, 'Work pauses here until a person says yes'),
    ai(2),
    gate(1, 'Nothing leaves without a person'),
    ai(3),
    { kind: 'out', who: 'Result', name: 'Done, with your people in control', idle: 'Time back on every one', working: 'Counting the time back', done: `${minutesBack(inputs)} minutes back on this one`, icon: 'ri-flag-line' },
  ];
}

/** The status line a node shows at a given step of the run (-1 is before the first tap). */
export function nodeStatus(node: RunNode, index: number, step: number): { state: 'idle' | 'active' | 'done'; text: string } {
  if (step < 0 || index > step) return { state: 'idle', text: node.idle };
  if (index < step) return { state: 'done', text: node.done };
  return { state: 'active', text: node.working };
}

/** The line under the run once it finishes. */
export function resultLine(i: BlueprintInputs): { perWeek: number; today: number; after: number } {
  return { perWeek: i.perWeek, today: i.minutesEach, after: i.minutesEach - minutesBack(i) };
}

/** Milliseconds the run takes without the visitor's taps. */
export function unattendedMs(nodes: ReadonlyArray<RunNode>): number {
  return nodes.reduce((sum, n) => sum + (n.kind === 'hu' ? 0 : DURATION[n.kind] + GAP_MS), 0);
}
