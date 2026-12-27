import { env } from '../../../config/env';
import { isExplorerFeatureEnabled } from '../../../config/explorerGrowthFlags';
import { redactForLogs } from '../../../utils/piiRedaction';
import { generateMessage } from '../../aiMessageService';
import { buildCompositeContext } from '../../contextGraphService';
import { validateGeneratedMessage, validateSubjectLine } from '../../messageValidatorService';
import { loadBrainRules } from '../brainRules';
import { resolveExplorerBrandId } from '../../explorerIdentity';
import { resolveExplorerBrandVoice } from '../explorerBrandVoice';
import { enqueueExplorerDraft, loadEarlierExplorerEmails, loadExplorerSignals } from './explorerApproval';
import type { ExplorerFactSet } from '../explorerFactGuard';
import { groundDraft } from '../explorerKnowledgeGrounding';
import { loadExplorerKnowledge } from '../explorerKnowledgeLoader';
import { isInOpenHouseCountdown } from '../governor/openHouseHold';
import { type DraftOutcome, type DraftRenderResult } from './draftContracts';
import { tallyReasons } from './draftEligibility';
import { loadDecisionsLongestWaitingFirst, readDraftBudget } from '../explorerDailyBudget';
import {
  commitDraft,
  countPriorDrafted,
  loadBrainHistory,
  loadDecisionById,
  loadDecisionsForDate,
  loadRecipientEmail,
  loadSequenceSteps,
  recommitDraft,
} from './draftRepository';
import {
  planDecisionDraft,
  renderDecisionDraft,
  type DraftGrounding,
  type DraftRenderDeps,
} from './renderDecisionDraft';

/**
 * Explorer Growth OS — draft render batch. Phase 1 of
 * `docs/EXPLORER_MESSAGING_PLAN.html`.
 *
 * Reads the decisions the Governor wrote for one date and renders a draft for
 * each one that would have sent an email. Writes nothing sendable; see
 * `draftContracts.ts` for why that is structural rather than a convention.
 */

/**
 * Hard ceiling on model calls per run.
 *
 * RAISED FROM 200 TO 2000 ON 2026-12-05, on Ali's explicit decision, because the
 * old value had quietly become a throttle on the whole job rather than a guard
 * against an abnormal night.
 *
 * ## THE OLD COMMENT WAS STALE, AND THAT IS WHY THE CAP WENT UNNOTICED
 *
 * It said "there are ~153 Explorers, so a normal night is well under this".
 * That was true when it was written. Measured on production 2026-12-04:
 * `explorer_journey_decisions` holds **1,356 rows for a single decision_date**,
 * of which **997 are eligible to draft** (342 are WAIT, 17 already drafted).
 * So the cap was not sitting unused above a 153-row night; it was cutting a
 * 997-row night down to 200 and reporting the other 797 as `cap_reached`.
 *
 * It had never actually bitten, because the nightly had never run at full
 * scale: 0 of the 92 drafts that exist were written in the 07:20 UTC cron
 * window - every one came from a human in the admin UI or the operator script.
 * `draftRenderEnabled` went on 2026-12-04, so the first real run is the first
 * time the cap would have mattered.
 *
 * ## WHY TRUNCATION WAS NOT HARMLESS
 *
 * `loadDecisionsForDate` orders by `created_at ASC`, and the Governor writes
 * each night's rows in a broadly stable order, so the first 200 skew to the
 * same people. Measured overlap of who would be drafted on consecutive nights
 * was 40%, 54% and 51%, against 22% for the same comparison under `random()`
 * ordering - roughly 2x the repetition of chance. Coverage rotated, but slowly:
 * 464 of 1,014 distinct people across four nights, so reaching everyone took
 * about two weeks instead of the five nights 200-a-night would otherwise give.
 *
 * ## WHAT THE CAP IS STILL FOR, AND WHY IT IS NOT REMOVED
 *
 * It is still a cost guard, just one set above the real population instead of
 * below it. An uncapped nightly job that calls a paid API once per row is a cost
 * incident waiting for its trigger, so the ceiling stays and a truncated run
 * still reports `cap_reached` loudly.
 *
 * 2000 rather than 1000: eligible rows grew from 1,303 to 1,356 over the four
 * days to 2026-12-04, about +13 a day. A cap of 1000 would already be below the
 * 997 it is meant to cover and would bind again within days; 2000 leaves roughly
 * two months of headroom. **`cap_reached: true` in the completion log is the
 * signal to revisit this number** - it is not a condition to tolerate.
 */
export const DEFAULT_MAX_GENERATIONS = 2000;

export interface DraftRenderOptions {
  /** `YYYY-MM-DD`. Defaults to today in UTC, matching `decision_date`. */
  decisionDate?: string;
  /**
   * Resolve eligibility and report, generating nothing and writing nothing.
   * Costs a few reads and zero model calls.
   */
  dryRun?: boolean;
  maxGenerations?: number;
  /** Cap on decisions READ, for a narrow test run. */
  limit?: number;
  /**
   * Longest-waiting person first, skipping anyone who wrote to us (explorerDailyBudget.ts). Set by
   * the nightly cron while auto-approval is on, together with a `maxGenerations` sized to the cap.
   */
  longestWaitingFirst?: boolean;
}

/** Today in UTC as `YYYY-MM-DD`, the format `decision_date` stores. */
function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * The live grounding adapter - the ONE place the two knowledge modules meet.
 *
 * Composition happens here rather than inside either module so both stay pure and
 * directly testable: `explorerKnowledgeLoader` does the I/O, `groundDraft` does the gating,
 * ranking and rendering, and neither imports the other.
 *
 * There is no separate batch-level preload. The loader's own TTL cache already means a
 * batch of 142 decisions performs ONE fetch, and a second caching layer here would be a
 * second thing to keep in step with it.
 *
 * A failed load returns `available: false` carrying the reason, never throws: the caller
 * degrades that message to ungrounded copy rather than losing the draft.
 */
async function groundForDraft(input: {
  query: string;
  facts?: ExplorerFactSet;
}): Promise<DraftGrounding> {
  const loaded = await loadExplorerKnowledge();
  if (!loaded.loaded) {
    return { available: false, reason: `${loaded.reason}: ${loaded.detail}` };
  }
  return {
    available: true,
    result: groundDraft({ base: loaded.base, query: input.query, facts: input.facts }),
  };
}

/** The production dependencies. Exported (OH1o) so the Brain tab's sample renders through exactly these. */
export function liveDeps(): DraftRenderDeps {
  return {
    loadSequenceSteps,
    countPriorDrafted,
    loadRecipientEmail,
    buildContext: buildCompositeContext,
    generate: generateMessage,
    validate: validateGeneratedMessage,
    ground: groundForDraft,
    // THE PHASE 4 SEAM, CLOSED 2026-12-02 (Ali: "Maya is Colaberry training so she should be
    // in that brand"). This used to return `DEFAULT_BRAND_VOICE`, which names "Colaberry
    // Enterprise AI Division" - a different brand from the one Explorer's whole population
    // belongs to - so every draft recorded the wrong brand on its row.
    //
    // The seam's own premise, that Explorer had no brand to resolve by, stopped being true
    // when `explorerIdentity` landed; `loadBrainRules` two lines below already uses it.
    // `resolveExplorerBrandVoice` reads the brand's published voice through `getCurrentRules`,
    // which is exactly what this note specified, and degrades to the historical default when
    // the brand cannot be resolved. Nothing is published yet, so the prompt is unchanged today
    // and the fix is to the record; see that module's header.
    resolveBrandVoice: resolveExplorerBrandVoice,
    commitDraft,
    recommitDraft,
    // OH1j: the same brain the Open House emails use, one piece per person per 72 hours.
    loadBrainHistory,
    gatherBrainPiece: async (piece, seed, person) => {
      const { gatherBrainPiece } = await import('../../openHouseBrain');
      return gatherBrainPiece(piece, seed, person);
    },
    inOpenHouseCountdown: (leadId) => isInOpenHouseCountdown(leadId),
    // OH1o: the brain rules (Brain tab), the countdown's signals, the earlier emails in full, the
    // campaign subject check, and the approval queue (only while explorer_growth_send_enabled is on).
    // Explorer's whole population is Colaberry Training's, so that brand's own
    // rules are the ones that govern what Maya says here. A brand with no rules
    // of its own falls back to the global set, and an unresolvable brand reads
    // the global set too - which is exactly what this line did before, so the
    // failure mode is today's behaviour rather than a new one.
    loadBrainRules: async () => (await loadBrainRules(await resolveExplorerBrandId())).rules,
    loadSignals: loadExplorerSignals,
    loadEarlierEmails: loadEarlierExplorerEmails,
    validateSubject: (subject, context) => {
      const r = validateSubjectLine(subject, context);
      return { subject: r.subject, issues: r.issues };
    },
    enqueueForApproval: (input) => enqueueExplorerDraft(input),
  };
}

function emptyResult(attempted = 0): DraftRenderResult {
  return {
    attempted,
    drafted: 0,
    rejected: 0,
    skipped: 0,
    failed: 0,
    by_reason: {},
    outcomes: [],
  };
}

function summarize(attempted: number, outcomes: DraftOutcome[]): DraftRenderResult {
  return {
    attempted,
    drafted: outcomes.filter((o) => o.status === 'drafted').length,
    rejected: outcomes.filter((o) => o.status === 'rejected').length,
    skipped: outcomes.filter((o) => o.status === 'skipped').length,
    failed: outcomes.filter((o) => o.status === 'failed').length,
    by_reason: tallyReasons(outcomes.map((o) => o.reason)),
    outcomes,
  };
}

/**
 * Render drafts for one date.
 *
 * ONE DECISION'S FAILURE NEVER ABORTS THE BATCH, the same contract
 * `runGovernorBatch` holds itself to. A model timeout on learner 12 must not
 * cost the other 140 their drafts, so every failure becomes a reported
 * outcome.
 */
export async function runDraftRenderBatch(
  options: DraftRenderOptions = {},
): Promise<DraftRenderResult> {
  const decisionDate = options.decisionDate ?? todayUtc();
  const maxGenerations = options.maxGenerations ?? DEFAULT_MAX_GENERATIONS;
  const decisions = options.longestWaitingFirst
    ? await loadDecisionsLongestWaitingFirst(decisionDate, options.limit)
    : await loadDecisionsForDate(decisionDate, options.limit);
  if (!decisions.length) return emptyResult();

  const deps = liveDeps();
  const outcomes: DraftOutcome[] = [];
  let generations = 0;

  for (const decision of decisions) {
    try {
      if (options.dryRun) {
        const plan = await planDecisionDraft(decision, deps);
        outcomes.push({
          decision_id: decision.id,
          enrollment_id: decision.enrollment_id,
          // A dry run reports what WOULD happen. `drafted` here means
          // "eligible and resolvable", and no row was written for it.
          status: plan.ok ? 'drafted' : 'skipped',
          reason: plan.ok ? null : plan.reason,
          scheduled_email_id: null,
          step_index: plan.ok ? plan.stepIndex : null,
          issues: [],
        });
        continue;
      }

      if (generations >= maxGenerations) {
        outcomes.push({
          decision_id: decision.id,
          enrollment_id: decision.enrollment_id,
          status: 'skipped',
          reason: 'cap_reached',
          scheduled_email_id: null,
          step_index: null,
          issues: [],
        });
        continue;
      }

      const outcome = await renderDecisionDraft(decision, deps);
      // Counted only when a model call actually happened. A skip is free, and
      // charging the cap for it would let a table full of WAIT rows exhaust
      // the budget before reaching a single draftable decision.
      if (outcome.status === 'drafted' || outcome.status === 'rejected') generations += 1;
      outcomes.push(outcome);
    } catch (err: any) {
      outcomes.push({
        decision_id: decision.id,
        enrollment_id: decision.enrollment_id,
        status: 'failed',
        reason: null,
        scheduled_email_id: null,
        step_index: null,
        issues: [err?.name || 'DraftRenderError', err?.message ?? 'unknown'].filter(Boolean),
      });
    }
  }

  const result = summarize(decisions.length, outcomes);

  console.log(
    redactForLogs(
      JSON.stringify({
        event: 'explorer.draft_render.completed',
        service: 'explorer-growth',
        level: 'info',
        outcome: result.failed > 0 ? 'partial' : 'success',
        decision_date: decisionDate,
        dry_run: options.dryRun === true,
        attempted: result.attempted,
        drafted: result.drafted,
        rejected: result.rejected,
        skipped: result.skipped,
        failed: result.failed,
        by_reason: result.by_reason,
        generations,
        cap: maxGenerations,
        cap_reached: generations >= maxGenerations,
      }),
    ),
  );

  return result;
}

/**
 * Flag-gated entry point for the cron.
 *
 * Read through `isExplorerFeatureEnabled` so BOTH the master flag and
 * `draftRender` must be on — a direct sub-flag read would let this activate
 * while the master switch is off, and that is the one thing a dark launch is
 * for. The operator script calls `runDraftRenderBatch` directly instead, since
 * a human running it deliberately is its own authorisation.
 */
export async function runScheduledDraftRender(
  options: DraftRenderOptions = {},
): Promise<DraftRenderResult | { skipped: true }> {
  if (!isExplorerFeatureEnabled('draftRender', env.explorerGrowth)) {
    return { skipped: true };
  }
  // Generation matches sends while auto-approval is on (explorerDailyBudget.ts).
  const budget = await readDraftBudget();
  if (budget === null) return runDraftRenderBatch(options);
  return runDraftRenderBatch({ ...options, maxGenerations: Math.min(budget, options.maxGenerations ?? DEFAULT_MAX_GENERATIONS), longestWaitingFirst: true });
}

/** Why a regeneration did not happen. Distinct causes, because the answers differ. */
export type RegenerateRefusal =
  /** The master switch or `draftRender` is off. */
  | 'feature_disabled'
  /** No such decision - deleted between the page loading and the click. */
  | 'decision_not_found'
  /** The decision has never been drafted, so there is nothing to replace. */
  | 'never_drafted';

export type RegenerateResult =
  | { ok: true; outcome: DraftOutcome }
  | { ok: false; refusal: RegenerateRefusal };

/**
 * Re-render ONE decision's draft, keeping the previous version.
 *
 * Flag-gated like the cron, and through the same sanctioned read, so this cannot activate
 * while the master switch is off. ONE generation, not a batch: the cost of a mis-click is
 * a single model call, which is why this needs no `maxGenerations` cap of its own.
 *
 * A decision that has NEVER been drafted is refused rather than quietly drafted for the
 * first time. The nightly render is the right path for that, and writing a first draft
 * through the code path whose whole job is to replace one would mean `recommitDraft`
 * superseding nothing and reporting it - a success that looks like a failure.
 */
export async function regenerateDraftForDecision(
  decisionId: string,
  brief?: string,
): Promise<RegenerateResult> {
  const flags = env.explorerGrowth;
  if (!flags || !isExplorerFeatureEnabled('draftRender', flags)) {
    return { ok: false, refusal: 'feature_disabled' };
  }

  const decision = await loadDecisionById(decisionId);
  if (!decision) return { ok: false, refusal: 'decision_not_found' };
  if (!decision.scheduled_email_id) return { ok: false, refusal: 'never_drafted' };

  const outcome = await renderDecisionDraft(decision, liveDeps(), {
    regenerate: {
      previousScheduledEmailId: decision.scheduled_email_id,
      ...(brief ? { brief } : {}),
    },
  });

  console.log(
    JSON.stringify({
      level: 'info',
      service: 'explorer-draft-render',
      event: 'draft_regenerated',
      outcome: outcome.status === 'drafted' || outcome.status === 'rejected' ? 'success' : 'failure',
      decision_id: decisionId,
      draft_status: outcome.status,
      // Whether a brief was given, never the brief itself: it is operator free text and
      // this line goes to stdout.
      had_brief: Boolean(brief),
      superseded: Boolean(outcome.superseded_scheduled_email_id),
    }),
  );

  return { ok: true, outcome };
}
