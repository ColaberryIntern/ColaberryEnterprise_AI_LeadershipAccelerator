/**
 * govLiveEvents (GV3.3): the live call sites' side of govBasecampRunner.emitGovEvent. Three emitters, each one line at its
 * call site and each NEVER throwing (a Basecamp problem must not fail an answer, a draft or a tab read):
 *
 *   emitNeedsCount(projectId, 'needs_answered')   resolveProjectNeed.ts, after an answer is recorded. Every answer path goes
 *                                                 through it: the board, the portal, the admin studio, the dossier and Sharath's
 *                                                 section (answerSectionNeed -> ingestCollectionAnswers -> resolveProjectNeed),
 *                                                 so one answer is one event, whichever screen it came from.
 *   emitNeedsCount(projectId, 'needs_open')       govProposalGaps.reconcilePlaceholderGaps, when it opens a new need.
 *   emitPhaseEnds(projectId, title, tabs)         the work-tab reads (boardGovWorkTabRoutes), for each tab whose steps all
 *                                                 verified (govWorkTabs state 'done').
 *
 * The count is the gov lead's projection (govSharathSectionData.leadNeeds: no pricing, no approvals), the same list the
 * to-do asks them to answer. Idempotency is the runner's: the needs to-do is state-driven (same count, no writes) and each
 * phase comment carries its marker (posted once per contract and phase). phase_end also keeps an in-process memo so a tab
 * read does not re-ask Basecamp for a phase already handed over; after a restart the runner's marker answers 'already'.
 * Gate: only a project with a gov Basecamp ticket (ticketStore 'gov') emits; any other project (a non-gov delivery project, or
 * a gov contract not yet assigned) is skipped silently, so the runner never logs NoTicket for it.
 * Failure: every error is logged with its class and swallowed here, by design (the caller's work already succeeded). Each
 * call site also .catches the dynamic import itself (logged with its error_class), so nothing escapes as an unhandled rejection.
 */
import type { WorkTabKey } from '../board/govWorkTabs';

export interface GovLiveDeps {
  emit(event: unknown): Promise<{ outcome: string }>;
  /** True when the project has a gov contract ticket in Basecamp (the only projects the events are for). */
  hasTicket(projectId: string): Promise<boolean>;
  title(projectId: string): Promise<string | null>;
  openNeeds(projectId: string): Promise<number>;
}

export function defaultGovLiveDeps(): GovLiveDeps {
  return {
    emit: async (event) => (await import('./govBasecampRunner')).emitGovEvent(event),
    hasTicket: async (projectId) => Boolean(await (await import('../board/ticketStore')).getTicket('gov', projectId)),
    title: async (projectId) => {
      const { default: DeliveryProject } = await import('../../models/DeliveryProject');
      const p = await DeliveryProject.findByPk(projectId, { attributes: ['id', 'name'] });
      return p ? String(p.name) : null;
    },
    openNeeds: async (projectId) => (await (await import('./govSharathSectionData')).leadNeeds(projectId)).length,
  };
}

function logFailure(event: string, projectId: string, err: unknown): void {
  const errorClass = (err as { constructor?: { name?: string } })?.constructor?.name || 'UnknownError';
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'gov-basecamp', event,
    outcome: 'failure', error_class: errorClass, context: { project_id: projectId, message: (err as Error)?.message } }));
}

/** The gov lead's needs to-do, retitled to the current open count. Never throws. */
export async function emitNeedsCount(projectId: string, type: 'needs_open' | 'needs_answered', deps: GovLiveDeps = defaultGovLiveDeps()): Promise<void> {
  try {
    if (!(await deps.hasTicket(projectId))) return; // not a ticketed gov contract: nothing to update, nothing to log
    const title = await deps.title(projectId);
    if (!title) return;
    const count = await deps.openNeeds(projectId);
    await deps.emit(type === 'needs_open'
      ? { type, projectId, contractTitle: title, count }
      : { type, projectId, contractTitle: title, remaining: count });
  } catch (err) { logFailure(`gov_${type}_emit_failed`, projectId, err); }
}

const handedOver = new Set<string>();
const PHASE_TAKEAWAY: Readonly<Record<WorkTabKey, string>> = {
  orient: 'Orient is done: every Orient step verified from a commit, and the Draft tab is open.',
  draft: 'Draft is done: every Draft step verified from a commit, and the Package tab is open.',
  package: 'Package is done: every Package step verified from a commit; next is Send for review.',
};

/** One phase_end per tab whose steps all verified. Returns how many events it handed to the runner. Never throws. */
export async function emitPhaseEnds(projectId: string, contractTitle: string, tabs: ReadonlyArray<{ key: WorkTabKey; state: string }>,
  deps: Pick<GovLiveDeps, 'emit' | 'hasTicket'> = defaultGovLiveDeps()): Promise<number> {
  let n = 0;
  if (!tabs.some((t) => t.state === 'done' && !handedOver.has(`${projectId}:${t.key}`))) return 0;
  try {
    if (!(await deps.hasTicket(projectId))) return 0; // no gov ticket yet: skip quietly, a later read retries
  } catch (err) { logFailure('gov_phase_end_emit_failed', projectId, err); return 0; }
  for (const t of tabs) {
    const memo = `${projectId}:${t.key}`;
    if (t.state !== 'done' || handedOver.has(memo)) continue;
    handedOver.add(memo);
    try {
      const r = await deps.emit({ type: 'phase_end', projectId, contractTitle, phase: t.key, takeaway: PHASE_TAKEAWAY[t.key] });
      n += 1;
      // A failed post (or no ticket yet) is retried on a later read, not remembered as handed over.
      if (r.outcome !== 'posted' && r.outcome !== 'already' && r.outcome !== 'in_flight') handedOver.delete(memo);
    } catch (err) { handedOver.delete(memo); logFailure('gov_phase_end_emit_failed', projectId, err); }
  }
  return n;
}

/** Tests only. */
export function resetGovLiveEventsForTests(): void { handedOver.clear(); }
