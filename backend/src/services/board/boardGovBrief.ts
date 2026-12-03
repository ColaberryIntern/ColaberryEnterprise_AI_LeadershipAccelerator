/**
 * The Brief for a gov contract on the Tab Board: a live proposal dashboard (CC-20261201-4x3a, T006, 2026-12-02).
 *
 * Ali: "click on the brief button to see exactly where that contract is in the process, who it's waiting on, what's the
 * next steps, how much time is left". So the Brief answers, in this order: stage, waiting on, next steps, days left (and
 * priority at 5 days or fewer), open needs, readiness, stories, ticket.
 *
 * Everything is DERIVED from what the platform already keeps (govContractsFor, collectProjectNeeds through the viewer
 * filter, the proposal readiness meter on the student project view, the solution-build stories, board_tickets). Read only.
 *
 * Visibility: a member (intern, Sharath) gets the needs the portal already shows them (no pricing, no approvals). Who it is
 * waiting on is worked out from the FULL list, so a member still learns "Ali or Kes" when an approval is open, without
 * seeing what the approval is.
 *
 * Failure: each source is read on its own; a failing one is logged (`board_gov_brief_source_failed`, which source) and its
 * section is null, so the Brief still shows everything else. No retry: the board's next open is the retry.
 */
import type { GovContractLine } from './boardGovService';
import type { BoardIdentity } from './boardIdentity';

export const PRIORITY_DAYS = 5;

/** The fields the waiting-on rule reads (isPricingNeed reads the key and the ask). */
export interface NeedLike { kind: string; key: string; ask?: string }

export interface BriefNeed { key: string; ask: string; kind: string; blocking: string }
export interface BriefStories { total: number; verified: number; turn: string | null }
export interface BriefReadiness { pct: number; passing: number; total: number }

export interface GovBrief {
  projectId: string;
  title: string;
  agency: string | null;
  stage: string;
  stageLabel: string;
  closeDate: string | null;
  daysLeft: number | null;
  priority: boolean;
  interns: string[];
  waitingOn: string;
  nextSteps: string[];
  needs: BriefNeed[] | null;
  readiness: BriefReadiness | null;
  stories: BriefStories | null;
  ticketUrl: string | null;
  /** Approvers and the gov team only: the bid decision (score, the case for and against, all the details). Never sent to an intern. */
  decision?: import('./boardDecisionBrief').DecisionBrief;
  /** 2026-12-03, the gov team only: still deciding whether to bid (boardGovDecision), and the rubric its tab wrote. */
  deciding?: boolean;
  rubric?: import('./bidRubric').StoredRubric | null;
}

const STAGE_LABEL: Record<string, string> = {
  qualifying: 'Qualifying: deciding whether to bid',
  ready_to_assign: 'Ready to assign: waiting for interns',
  in_build: 'In build: the proposal is being written',
  passed: 'Passed: not bidding',
};

/** Pure. Priority: 5 days or fewer to the close date (overdue included). Unknown date: never priority. */
export function isPriority(daysLeft: number | null): boolean {
  return daysLeft != null && daysLeft <= PRIORITY_DAYS;
}

/** Pure. An approval or pricing need is Ali's or Kes's to answer; anything else is the project team's. */
export function isApproverNeed(n: NeedLike, isPricing: (n: NeedLike) => boolean): boolean {
  return n.kind === 'approval' || isPricing(n);
}

/** Pure. Who the contract waits on, from the FULL list of open needs (null when that list could not be read). */
export function waitingOnFrom(allNeeds: Array<NeedLike> | null, isPricing: (n: NeedLike) => boolean): string {
  if (allNeeds == null) return 'Unknown: the open needs could not be read just now';
  if (allNeeds.some((n) => isApproverNeed(n, isPricing))) return 'Ali or Kes';
  if (allNeeds.length) return 'the project team';
  return 'nobody';
}

/** Pure. The next steps: the visible open needs in order, a hidden approval as one line, then the story whose turn it is. */
export function nextStepsFrom(visible: BriefNeed[] | null, hiddenApproverNeeds: number, stories: BriefStories | null, readiness: BriefReadiness | null): string[] {
  const steps: string[] = [];
  for (const n of visible ?? []) steps.push(`Answer: ${n.ask}`);
  if (hiddenApproverNeeds > 0) steps.push(`Waiting on Ali or Kes for ${hiddenApproverNeeds} decision${hiddenApproverNeeds === 1 ? '' : 's'}`);
  if (stories?.turn) steps.push(`Build: ${stories.turn}`);
  if (!steps.length && visible && stories && stories.total > 0 && stories.verified === stories.total) {
    steps.push(readiness && readiness.total > 0 && readiness.passing === readiness.total
      ? 'Submit the proposal to Ali for final sign-off'
      : 'Bring every proposal document to passing, then submit to Ali for final sign-off');
  }
  return steps.slice(0, 8);
}

export interface BriefSources {
  line: GovContractLine;
  allNeeds: Array<NeedLike> | null;
  visibleNeeds: BriefNeed[] | null;
  isPricing: (n: NeedLike) => boolean;
  readiness: BriefReadiness | null;
  stories: BriefStories | null;
  ticketUrl: string | null;
}

/** Pure. The Brief from its sources. */
export function buildGovBrief(s: BriefSources): GovBrief {
  const { line } = s;
  const visibleKeys = new Set((s.visibleNeeds ?? []).map((n) => n.key));
  const hidden = (s.allNeeds ?? []).filter((n) => isApproverNeed(n, s.isPricing) && !visibleKeys.has(n.key)).length;
  return {
    projectId: line.deliveryProjectId ?? '', title: line.title, agency: line.agency, stage: line.stage,
    stageLabel: STAGE_LABEL[line.stage] ?? line.stage, closeDate: line.closeDate, daysLeft: line.daysLeft,
    priority: isPriority(line.daysLeft), interns: line.interns.map((i) => i.name),
    waitingOn: waitingOnFrom(s.allNeeds, s.isPricing),
    nextSteps: nextStepsFrom(s.visibleNeeds, hidden, s.stories, s.readiness),
    needs: s.visibleNeeds, readiness: s.readiness, stories: s.stories, ticketUrl: s.ticketUrl,
  };
}

/** Pure. Stories in a count, and the one whose turn it is. */
export function storySummary(stories: Array<{ title: string; verified: boolean; isTurn: boolean }>): BriefStories {
  return { total: stories.length, verified: stories.filter((x) => x.verified).length, turn: stories.find((x) => x.isTurn)?.title ?? null };
}

async function orNull<T>(source: string, projectId: string, read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_gov_brief_source_failed',
      error_class: (err as Error)?.name ?? 'UnknownError', context: { source, project: projectId } }));
    return null;
  }
}

/** Loads the Brief for one contract the caller may see (membership already checked by the route). Null: not a live contract. */
export async function loadGovBrief(who: BoardIdentity, projectId: string): Promise<GovBrief | null> {
  const { govContractsFor } = await import('./boardGovService');
  const line = (await govContractsFor(who)).contracts.find((c) => c.deliveryProjectId === projectId);
  if (!line) return null;
  const { needsFor, storyProjectsFor } = await import('./boardGovWork');
  const { isPricingNeed } = await import('../factory/proposal/aggregateNeeds');
  const isPricing = (n: NeedLike) => isPricingNeed(n as never);
  const allNeeds = await orNull('needs_all', projectId, async () => (await needsFor({ isApprover: true }, projectId)).needs as NeedLike[]);
  const visibleNeeds = await orNull('needs_visible', projectId, async () => ((await needsFor(who, projectId)).needs as unknown as Array<Record<string, unknown>>)
    .map((n) => ({ key: String(n.key), ask: String(n.ask ?? ''), kind: String(n.kind ?? ''), blocking: String(n.blocking ?? '') })));
  const readiness = await orNull('readiness', projectId, async () => {
    const { getStudentGovProjectView } = await import('../factory/govProjectProjection');
    const view = await getStudentGovProjectView(projectId, false, null, true);
    const r = (view as { proposalReadiness?: BriefReadiness } | null)?.proposalReadiness;
    return r ? { pct: r.pct, passing: r.passing, total: r.total } : null;
  });
  const stories = await orNull('stories', projectId, async () => {
    const sp = (await storyProjectsFor([projectId])).get(projectId);
    if (!sp) return null;
    const { loadStories } = await import('./boardStories');
    return storySummary((await loadStories([sp])).get(sp) ?? []);
  });
  const ticketUrl = await orNull('ticket', projectId, async () => {
    const { getTicket } = await import('./ticketStore');
    return (await getTicket('gov', projectId))?.url ?? null;
  });
  const brief = buildGovBrief({ line, allNeeds, visibleNeeds, isPricing, readiness, stories, ticketUrl });
  if (who.isApprover || who.govTeam) {
    const { buildDecisionBrief, loadVettingView } = await import('./boardDecisionBrief');
    const { qualifyUrl } = await import('../factory/opportunities/govPursuitEmail');
    const openUrl = line.key.startsWith('gws:') ? qualifyUrl(line.key.slice(4), line.title, line.agency) : null;
    brief.decision = buildDecisionBrief({ view: await loadVettingView(line.key), daysLeft: line.daysLeft, openUrl });
    const { decidedSet, isDeciding } = await import('./boardGovDecision');
    const { loadRubric, contractRubricKey } = await import('./bidRubric');
    const decided = await decidedSet([projectId]);
    brief.deciding = decided ? isDeciding(line.stage, decided.get(projectId)) : line.stage === 'qualifying';
    brief.rubric = await loadRubric(contractRubricKey(projectId));
  }
  return brief;
}
