import { env } from '../../../config/env';
import type { SequenceStep } from '../../../models/FollowUpSequence';
import type { CompositeContext } from '../../contextGraphService';
import type {
  BrandVoice,
  GenerateMessageParams,
  GenerateMessageResult,
} from '../../aiMessageService';
import type { ValidationResult } from '../../messageValidatorService';
import type { ExplorerFactSet } from '../explorerFactGuard';
import type { GroundingResult } from '../explorerKnowledgeGrounding';
import {
  EXPLORER_DRAFT_REJECTED_STATUS,
  EXPLORER_DRAFT_STATUS,
  type DraftOutcome,
  type DraftableDecision,
  type PersistDraftInput,
} from './draftContracts';
import {
  absolutizeHref,
  absolutizeHrefs,
  bannedCopyInstruction,
  bannedCopyIssues,
  emailLinkIssues,
  isSafeToAdvertise,
  repairExclamations,
  repairSubjectLabel,
  voiceStyleIssues,
} from './draftCopyGuards';
import { exclamationFixNote } from './exclamationFixNote';
import { draftSkipReason, selectStepIndex } from './draftEligibility';
import {
  allowBrainDates,
  allowBrainLinks,
  brainPickHeld,
  chooseBrainPick,
  explorerMayaPrompt,
  renderBrainPickBlock,
  type BrainGather,
  type BrainPickRecord,
} from '../explorerBrainPick';
import { DEFAULT_BRAIN_RULES, enabledRotation, type MayaBrainRules } from '../brainRules';
import { screenMayaCopy } from '../../openHouseCountdown';
import { withHolidayGreeting } from '../../holidayGreeting';

/** OH1o: one earlier Explorer email to this person, full text (for the prompt and the repetition screen). */
export interface EarlierEmail { subject: string; body: string; date: string | null }

/** OH1o: the signals the countdown gets, for an Explorer email. Each may be '' (none on record). */
export interface ExplorerSignals { profile: string; memory: string }

/** OH1o: what goes to the Outbound approvals queue when Explorer sending is switched on. */
export interface ExplorerApprovalInput {
  scheduledEmailId: string;
  decisionId: string;
  leadId: number;
  toEmail: string;
  subject: string;
  body: string;
}

/**
 * Explorer Growth OS — render ONE decision into a draft.
 *
 * Dependencies are injected rather than imported, the same way
 * `decideForLearner` takes `policyInputFor`. It keeps this file's logic
 * testable without a database, an OpenAI key, or a Governor run — and the
 * tests that matter here are about what happens when generation fails or the
 * quality gate refuses, which are awkward to provoke through real I/O.
 */

/**
 * What the knowledge base offered for one message.
 *
 * A discriminated union rather than `GroundingResult | null`, so "the corpus could not be
 * loaded" and "the corpus loaded and offered nothing quotable" stay distinguishable on the
 * persisted row. Those have different fixes - one is a deployment problem, the other a
 * content problem - and collapsing them is the same mistake `fact_set_present` exists to
 * prevent for the fact guard.
 */
export type DraftGrounding =
  | { available: true; result: GroundingResult }
  | { available: false; reason: string };

export interface DraftRenderDeps {
  /** The campaign's sequence steps, in order. Empty when it has no sequence. */
  loadSequenceSteps: (campaignId: string) => Promise<SequenceStep[]>;
  /** Decisions STRICTLY EARLIER than this one already carrying a draft. */
  countPriorDrafted: (enrollmentId: string, campaignId: string, before: string) => Promise<number>;
  loadRecipientEmail: (leadId: number) => Promise<string | null>;
  buildContext: (leadId: number, campaignId: string, stepIndex: number) => Promise<CompositeContext>;
  generate: (params: GenerateMessageParams) => Promise<GenerateMessageResult>;
  validate: (content: string, context: CompositeContext, channel: 'email') => ValidationResult;
  /**
   * Knowledge for this message: gate the corpus, rank what survives, render a prompt block.
   *
   * REQUIRED, not optional. An optional dependency defaults to doing nothing, and "written,
   * tested, no caller" is precisely the state `explorerKnowledgeSource` and
   * `explorerKnowledgeQuote` were found in - 217 curated entries and a complete quote gate
   * that no production path had ever reached. Making it required means a composition root
   * that forgets to supply it fails to compile instead of silently generating ungrounded
   * copy forever.
   */
  ground: (input: { query: string; facts?: ExplorerFactSet }) => Promise<DraftGrounding>;
  /**
   * The identity and published voice this message is written in.
   *
   * A DEPENDENCY rather than a constant so Phase 4 can point it at a real brand without
   * touching this file. Today it resolves to the historical default at rule-set version 0,
   * because there is no brand to look rules up by: `enrollments` carries no `brand_id`, and
   * Explorer's own content resolution deliberately runs `{ brand_id: null,
   * allow_unscoped: true }`. Version 0 means UNGOVERNED, not approved, and that is recorded
   * on the draft rather than left absent - an absent field reads as "nobody checked".
   */
  resolveBrandVoice: () => Promise<BrandVoice>;
  /**
   * Write the draft AND stamp the decision's `scheduled_email_id` /
   * `selected_sequence_step`, ATOMICALLY. Returns the new draft's id.
   *
   * ONE DEPENDENCY RATHER THAN TWO, DELIBERATELY. Writing the draft and
   * linking the decision as separate steps leaves a window in which a crash
   * persists a draft that no decision points at — and because the idempotency
   * guard is `decision.scheduled_email_id IS NOT NULL`, the next run would
   * happily generate a second one. Making it a single call means the type
   * itself forbids the partial commit rather than a comment asking for it.
   */
  commitDraft: (input: PersistDraftInput, decisionId: string) => Promise<string>;
  /**
   * Supersede the decision's current draft and write a new version, atomically.
   *
   * A separate dependency from `commitDraft` rather than a flag on it, because the two have
   * different safety properties: this one also writes to an EXISTING row, and the status
   * predicate that stops it touching the sender's queue lives in that UPDATE.
   */
  recommitDraft: (
    input: PersistDraftInput,
    decisionId: string,
    previousScheduledEmailId: string,
  ) => Promise<{ id: string; supersededId: string | null }>;
  /**
   * OH1j: this person's earlier brain picks on OTHER decisions, newest first, shadow drafts
   * included. Drives the 72-hour cadence, the rotation and the exclusion of items already given.
   */
  loadBrainHistory: (leadId: number, excludeDecisionId: string) => Promise<BrainPickRecord[]>;
  /** OH1j: one shelf of the shared content brain (openHouseBrain.gatherBrainPiece), read live. */
  gatherBrainPiece: BrainGather;
  /**
   * OH1j: the Open House takes precedence. Checked here as well as by the Governor's hard
   * stop, because a countdown can start between the Governor's run and this one.
   */
  inOpenHouseCountdown: (leadId: number) => Promise<boolean>;
  /** OH1o: the brain rules in force (brainRules.ts). Absent = the code defaults. */
  loadBrainRules?: () => Promise<MayaBrainRules>;
  /** OH1o: the 360 profile and the one memory, the same signals the countdown email gets. */
  loadSignals?: (leadId: number, email: string, firstName: string | null) => Promise<ExplorerSignals>;
  /** OH1o: this person's earlier Explorer emails, newest first, full bodies (shadow drafts included). */
  loadEarlierEmails?: (leadId: number, excludeDecisionId: string) => Promise<EarlierEmail[]>;
  /** OH1o: the campaign subject-line check (validateSubjectLine). */
  validateSubject?: (subject: string, context: CompositeContext) => { subject: string; issues: string[] };
  /**
   * OH1o: put a passing draft in the Outbound approvals queue. Returns null when Explorer sending is
   * off (explorer_growth_send_enabled). A queued message leaves only when a person approves it.
   */
  enqueueForApproval?: (input: ExplorerApprovalInput) => Promise<{ id: string; deduped: boolean } | null>;
}

/** How this render differs from the nightly one. */
export interface RenderOptions {
  /**
   * Regenerate over an existing draft rather than writing a first one.
   *
   * Carries the draft being replaced, so the write can supersede exactly that row rather
   * than re-reading the decision and racing another regeneration.
   */
  regenerate?: {
    previousScheduledEmailId: string;
    /**
     * What the operator asked for in this attempt, free text.
     *
     * Appended to the step's instructions rather than replacing them: a brief is a nudge
     * ("shorter, lead with the cohort date"), not a new campaign. Replacing them would let
     * one regeneration silently drop the asset digest and the knowledge block.
     */
     brief?: string;
  };
}

/**
 * OH1j: Maya never sells to an Explorer (Ali). The prompt drops the sales rules; this refuses a draft
 * that pushes a call anyway: a strategy-call / booking / alumni landing link, the advisory tool, or
 * an ask to book or schedule a call. Exported for its tests.
 */
const SALES_PUSH: Array<[RegExp, string]> = [
  [/\/ai-architect\b/i, 'strategy-call booking link'],
  [/alumni-ai-champion/i, 'alumni landing link'],
  [/advisor\.colaberry\.ai/i, 'advisory tool link'],
  [/\b(book|schedule|grab|set up)\s+(a|your|an)\s+(\w+\s+){0,2}(call|meeting)\b/i, 'asks them to book a call'],
  [/\bstrategy call\b/i, 'mentions a strategy call'],
];
export function salesPushIssues(html: string): string[] {
  const text = html || '';
  return SALES_PUSH.filter(([re]) => re.test(text)).map(([, label]) => `sales push: ${label}`);
}

/** A skip, phrased as an outcome so the batch never has to special-case it. */
function skipped(
  decision: DraftableDecision,
  reason: NonNullable<DraftOutcome['reason']>,
): DraftOutcome {
  return {
    decision_id: decision.id,
    enrollment_id: decision.enrollment_id,
    status: 'skipped',
    reason,
    scheduled_email_id: null,
    step_index: null,
    issues: [],
  };
}

/**
 * Put the resolved lesson cards in front of the generator.
 *
 * THIS IS THE WHOLE POINT OF THE DIGEST. Its brief says "Lead with the content
 * supplied in the context — usually two or three lessons — and say what each is
 * FOR in one line". Nothing has ever supplied that context, so the brief has
 * been asking the model to lead with something it was never given.
 *
 * It is appended to `ai_instructions` rather than passed as `context_notes`
 * because `buildUserPrompt` returns early when a composite context is present
 * (`aiMessageService.ts:206`) and never reads `context_notes` on that path. A
 * field that is silently ignored would look like grounding and provide none.
 *
 * Titles and summaries only — the registry holds POINTERS, never copy, and a
 * card carries no body to quote.
 */
export function describeContentAssets(
  assets: ReadonlyArray<Record<string, any>>,
  baseUrl: string,
): string {
  if (!assets?.length) return '';
  const lines = assets
    .map((a) => {
      const title = a?.title ?? a?.name;
      if (!title) return null;
      const summary = a?.summary ?? a?.description ?? '';
      // SCREENED HERE, BECAUSE THIS IS THE DOOR THE BANNED WORD CAME THROUGH.
      //
      // The 2026-10-31 live render put "Welcome to Your Free AI Preview" into 10 of 12
      // bodies. The quote gate in `explorerKnowledgeGrounding` already screens corpus
      // entries against the same rules, but it does not watch this line, so an asset title
      // reached the model unchecked. 5 of 468 active assets are excluded by this, about 1%.
      //
      // EXCLUDED RATHER THAN REWRITTEN: most affected titles are real titles of real
      // third-party content, and editing them would falsify a citation to pass a lint.
      if (!isSafeToAdvertise({ title: String(title), summary: String(summary) })) return null;
      // Absolutised because an email has no page to be relative to. The registry stores
      // `/portal/runtime/<id>` (`syncTimelineCards.ts:192`) and the model reproduced that
      // path verbatim into 5 of 12 bodies. `messageValidatorService`'s URL check is
      // `https?://`-anchored, so it could not see them.
      //
      // An unresolvable URL is DROPPED rather than guessed at. The model still has the
      // ALLOWED URLs block for a legitimate link, and the post-generation link guard below
      // refuses anything it invents.
      const rawUrl = a?.url ?? a?.portal_url ?? '';
      const url = rawUrl ? absolutizeHref(String(rawUrl), baseUrl) ?? '' : '';
      return `- ${title}${summary ? `: ${summary}` : ''}${url ? ` (${url})` : ''}`;
    })
    .filter(Boolean);
  if (!lines.length) return '';
  return [
    '',
    'CONTENT SUPPLIED FOR THIS MESSAGE (reference these and nothing else;',
    'do not invent a lesson, a module, or a title that is not listed here):',
    ...lines,
  ].join('\n');
}

/** Everything needed to render, or the reason there is nothing to render. */
export type DraftPlan =
  | {
      ok: true;
      leadId: number;
      campaignId: string;
      stepIndex: number;
      step: SequenceStep;
      toEmail: string;
      totalSteps: number;
      /** OH1j: earlier brain picks on other decisions, newest first. */
      brainHistory: BrainPickRecord[];
      /** OH1o: the brain rules this draft was planned under. */
      rules: MayaBrainRules;
    }
  | { ok: false; reason: NonNullable<DraftOutcome['reason']> };

/** The read-only half of the deps — enough to plan, not enough to spend money. */
export type DraftPlanDeps = Pick<
  DraftRenderDeps,
  'loadSequenceSteps' | 'countPriorDrafted' | 'loadRecipientEmail' | 'loadBrainHistory' | 'inOpenHouseCountdown' | 'loadBrainRules'
>;

/** The rules in force; a loader that throws is the code defaults (today's behavior). */
async function rulesFrom(deps: Pick<DraftRenderDeps, 'loadBrainRules'>): Promise<MayaBrainRules> {
  if (!deps.loadBrainRules) return DEFAULT_BRAIN_RULES;
  try { return await deps.loadBrainRules(); } catch { return DEFAULT_BRAIN_RULES; }
}

/**
 * Resolve everything a draft needs, WITHOUT generating anything.
 *
 * Split out so `--dry-run` can report the real distribution — which learners
 * would get a draft and precisely which wall the rest hit — at the cost of a
 * few cheap reads and no model calls. A dry run that reported "would draft
 * 106" and was then followed by a real run that drafted 44 because most
 * learners have no email on file would be worse than no dry run at all.
 */
export async function planDecisionDraft(
  decision: DraftableDecision,
  deps: DraftPlanDeps,
): Promise<DraftPlan> {
  const preReason = draftSkipReason(decision);
  if (preReason) return { ok: false, reason: preReason };

  // Narrowed by draftSkipReason above; asserted so the types follow.
  const leadId = decision.lead_id as number;
  const campaignId = decision.selected_campaign_id as string;

  // OH1j: the Open House first, then one brain pick per 72 hours (shadow picks included).
  // Both unreadable answers hold the draft: an unknown is not permission to write again.
  const countdownLive = await deps.inOpenHouseCountdown(leadId).catch(() => true);
  if (countdownLive) return { ok: false, reason: 'open_house_countdown' };
  let brainHistory: BrainPickRecord[];
  try {
    brainHistory = await deps.loadBrainHistory(leadId, decision.id);
  } catch {
    return { ok: false, reason: 'brain_cadence' };
  }
  const rules = await rulesFrom(deps);
  if (brainPickHeld(decision.decision_date, brainHistory, rules.brainPickMinHours).held) return { ok: false, reason: 'brain_cadence' };

  const steps = await deps.loadSequenceSteps(campaignId);
  const stepIndex = selectStepIndex(
    await deps.countPriorDrafted(decision.enrollment_id, campaignId, decision.decision_date),
    steps.length,
  );
  if (stepIndex === null) return { ok: false, reason: 'no_sequence_steps' };

  const toEmail = await deps.loadRecipientEmail(leadId);
  if (!toEmail) return { ok: false, reason: 'no_recipient_email' };

  return {
    ok: true,
    leadId,
    campaignId,
    stepIndex,
    step: steps[stepIndex],
    toEmail,
    totalSteps: steps.length,
    brainHistory,
    rules,
  };
}

/**
 * Generate, check, persist, link.
 *
 * Returns rather than throws for every expected condition. A batch of 150 must
 * not lose 149 drafts because one learner has no lead row.
 */
export async function renderDecisionDraft(
  decision: DraftableDecision,
  deps: DraftRenderDeps,
  options: RenderOptions = {},
): Promise<DraftOutcome> {
  const regenerate = options.regenerate;

  // THE IDEMPOTENCY GUARD IS BYPASSED DELIBERATELY, AND NARROWLY. `draftSkipReason` returns
  // `already_drafted` as soon as a decision carries a `scheduled_email_id`, which is exactly
  // right for the nightly batch: without it, every run would re-draft every decision and
  // spend model budget doing it. A regeneration is the opposite case - an operator asking
  // for this one decision to be drafted again - so the planner is asked the question it was
  // built for, "what would this decision draft if it had none", with the pointer that trips
  // the guard removed. Nothing else about the decision is altered, so the step index still
  // comes from `countPriorDrafted` and a regeneration cannot wander onto a different step.
  const planFrom = regenerate ? { ...decision, scheduled_email_id: null } : decision;

  const plan = await planDecisionDraft(planFrom, deps);
  if (!plan.ok) return skipped(decision, plan.reason);
  const { leadId, campaignId, stepIndex, step, toEmail, totalSteps, brainHistory, rules } = plan;

  // OH1j: the one piece of the shared brain this email is written around. Never throws: a
  // shelf that fails is passed over, and no shelf at all means no piece (never an invented one).
  // OH1o: the rotation, the week-ahead email and the cadence come from the brain rules.
  const brainPick = await chooseBrainPick(decision, brainHistory, deps.gatherBrainPiece, {
    email: toEmail,
    leadId,
    enrollmentId: decision.enrollment_id,
  }, { rotation: enabledRotation(rules), weekAhead: rules.weekAhead, minHours: rules.brainPickMinHours });
  const brainBlock = renderBrainPickBlock(brainPick);

  // OH1o: the signals the countdown email gets - the 360 profile, the one memory, and the earlier
  // emails in full. Each fails on its own to '' / [] and the draft is still written (and judged).
  const earlier: EarlierEmail[] = deps.loadEarlierEmails
    ? await deps.loadEarlierEmails(leadId, decision.id).catch(() => [])
    : [];

  const briefLine = regenerate?.brief?.trim()
    ? `\n\nTHIS IS A REVISION. The reviewer asked for: ${regenerate.brief.trim()}`
    : '';

  // `publicAppUrl`, NOT `frontendUrl`. `frontendUrl` defaults to `http://localhost:3000`,
  // and `messageValidatorService`'s ALLOWED_DOMAINS is
  // ['enterprise.colaberry.ai', 'advisor.colaberry.ai'] — so an unset FRONTEND_URL would
  // turn every absolutised link into an `Unknown URL found` issue and fail the draft.
  // `publicAppUrl` already defaults to the production host.
  const baseUrl = env.publicAppUrl;

  const instructions = `${step.ai_instructions ?? ''}${describeContentAssets(
    decision.selected_content_assets ?? [],
    baseUrl,
  )}${briefLine}`;

  let generated: GenerateMessageResult;
  let context: CompositeContext;
  let grounding: DraftGrounding = { available: false, reason: 'not_attempted' };
  let brandVoice: BrandVoice | undefined;
  // What the model was actually told. Persisted as-sent, so a reviewer reading the draft
  // beside its citations sees the same facts the generator saw.
  let groundedInstructions = instructions;
  let signals: ExplorerSignals = { profile: '', memory: '' };
  try {
    context = await deps.buildContext(leadId, campaignId, stepIndex);
    brandVoice = await deps.resolveBrandVoice();
    if (deps.loadSignals) {
      const firstName = (context.lead?.firstName || String(context.lead?.name || '').trim().split(/\s+/)[0] || '').trim() || null;
      signals = await deps.loadSignals(leadId, toEmail, firstName && !firstName.includes('@') ? firstName : null)
        .catch(() => ({ profile: '', memory: '' }));
    }
    // OH1o: facts about the person come ONLY from the 360 profile (WHO THEY ARE). The lead record's
    // title, industry and company are CRM guesses - the Nov 18 sample turned them into "your data
    // analytics background" for people who never said so - so they are not handed to the model.
    context = { ...context, lead: { ...context.lead, title: '', industry: '', company: '' } as any };
    // OH1o: the validator's repetition check reads previousMessages; give it the full earlier bodies.
    if (earlier.length) {
      context = {
        ...context,
        previousMessages: earlier.map((e) => ({ channel: 'email', subject: e.subject, bodyPreview: e.body, sentAt: e.date ?? '' })) as any,
      };
    }

    // Its own try/catch: a knowledge-base outage must degrade this message to ungrounded
    // copy, which the fact guard still judges, rather than being reported as
    // `generation_failed` - a reason that would send someone to look at the model.
    try {
      grounding = await deps.ground({
        // The step's goal plus the instructions, which already carry the asset digest.
        // That is what the message is ABOUT, and so what the corpus should be searched on.
        query: [step.step_goal ?? '', instructions].filter((s) => s !== '').join(' '),
        facts: context.explorer,
      });
    } catch (err: any) {
      grounding = {
        available: false,
        reason: [err?.name, err?.message].filter(Boolean).join(': ') || 'grounding_failed',
      };
    }

    if (grounding.available && grounding.result.block !== '') {
      // Appended to `ai_instructions` for the same reason `describeContentAssets` is:
      // `buildUserPrompt` returns early when a composite context is present and never
      // reads `context_notes`, so a field that looks like grounding would supply none.
      groundedInstructions = `${instructions}\n\n${grounding.result.block}`;
    }

    // OH1j: the brain piece, after the knowledge block and before the copy rule (which stays
    // last). Not part of `instructions`, so the corpus is searched on what the step is about,
    // not on a builder's name. Omitted entirely when there is no piece.
    if (brainBlock !== '') {
      groundedInstructions = `${groundedInstructions}\n\n${brainBlock}`;
    }

    // OH1o: who they are, what has been said, and what Maya already wrote them - the same signals the
    // countdown email is written from. Facts about the person come ONLY from WHO THEY ARE.
    // Added whenever the signals are wired (production always is; liveDeps), even when both are empty,
    // so the model is told not to guess about the person.
    if (deps.loadSignals || earlier.length) {
      groundedInstructions = `${groundedInstructions}\n\n${explorerSignalBlock(signals, earlier)}`;
    }

    // LAST, AND DELIBERATELY NOT PART OF `instructions`.
    //
    // `instructions` is what the grounding query above is built from — the step goal plus
    // the asset digest, which is what the message is ABOUT. A compliance rule is not a
    // topic, and folding it into that string would have the corpus searched for the banned
    // word and its approved alternatives, skewing which facts come back. So it is appended
    // after grounding has already run.
    //
    // Appended to `groundedInstructions` rather than kept separate because that field is
    // persisted as `ai_instructions` and documented above as "what the model was actually
    // told". A rule the model was given but the record omits would break that invariant and
    // leave a reviewer unable to tell an instructed draft from an uninstructed one.
    groundedInstructions = `${groundedInstructions}\n\n${bannedCopyInstruction()}`;

    generated = await deps.generate({
      channel: 'email',
      ai_instructions: groundedInstructions,
      lead: {
        name: context.lead.name,
        company: context.lead.company,
        title: context.lead.title,
        industry: context.lead.industry,
        email: context.lead.email,
      },
      campaignContext: {
        type: context.campaign.type,
        name: context.campaign.name,
        step_goal: step.step_goal ?? context.campaign.stepGoal,
        step_number: stepIndex + 1,
        total_steps: totalSteps,
        // OH1j: written as Maya (never sells, never the banned word, never a price).
        // OH1o: the voice is the Brain tab's; the hard rules after it are code and cannot be edited.
        system_prompt: explorerMayaPrompt(rules.explorerVoice),
      },
      tone: step.ai_tone,
      brandVoice,
      compositeContext: context,
      // OH1j: Maya's rules replace the general sales rules (no CTA, no booking link, no cohort line).
      persona: 'maya_explorer',
      allowed_links: brainPick.allowedLinks,
    });
  } catch (err: any) {
    return {
      decision_id: decision.id,
      enrollment_id: decision.enrollment_id,
      status: 'failed',
      reason: 'generation_failed',
      scheduled_email_id: null,
      step_index: stepIndex,
      issues: [err?.name || 'GenerationError', err?.message ?? 'unknown'].filter(Boolean),
    };
  }

  // RE-VALIDATED HERE, AND THIS IS NOT REDUNDANT. `generateMessage` already
  // calls `validateGeneratedMessage` internally when a composite context is
  // present (`aiMessageService.ts:338`), but it keeps ONLY `validation.content`
  // — the auto-fixed text — and discards `valid` and `issues`. So a genuine
  // refusal, such as an ungrounded cohort date that the Explorer fact guard
  // cannot auto-fix, comes back looking like clean copy.
  //
  // That internal call does the fixing. This one reads the verdict. Trusting
  // the first would persist laundered copy as though it had passed, which is
  // precisely the kind of guard-that-cannot-fire this subsystem has shipped
  // three of already.
  const verdict = deps.validate(generated.body, context, 'email');

  // THE BACKSTOP THE FIRST REAL RENDER PROVED WAS MISSING.
  //
  // `validateGeneratedMessage` checks ungrounded dates, prices and seat counts, hallucinated
  // booking links and absolute URLs against ALLOWED_DOMAINS. It has no banned-word concept at
  // all, and its URL pattern is `https?://`-anchored, so a root-relative href is invisible to
  // it. On 2026-10-31 that combination let 12 of 12 drafts advertise a banned word and 5 of
  // 12 carry a link no email client can follow, with `rejected: 0` reported for the batch.
  //
  // Screening the assets above stops the known source. This reads the FINAL text, so a word
  // introduced by any other input — a seeded instruction, a corpus entry, the model itself —
  // still cannot reach a person. Two layers, because the asset filter is a door and this is
  // the wall.
  const linkFixed = absolutizeHrefs(verdict.content, baseUrl);
  // OH1o: THE SAME SCREEN THE CAMPAIGN AND COUNTDOWN EMAILS PASS (screenMayaCopy), with the idiom
  // rewrite first (the Nov 18 sample had "feel ..." with the banned word twice: the shared matcher
  // exempts that idiom, the countdown rewrites it - Explorer now does what the countdown does), the
  // brain rules' never-say phrases, and repetition against this person's earlier emails (body,
  // subject and opening). Then the Explorer-only guards on top.
  // The colon-label repair runs FIRST, before any screen, and that order is the whole safety
  // property. 108 of 1,005 drafts on 2026-12-05 were refused for a colon-separated label whose
  // left side was a category marker and whose right side was the real subject; stripping a
  // label from the CLOSED list in `SUBJECT_LABELS` recovers 81 of them. Putting it here means
  // the subject every check below reads is the repaired one, so a strip that happened to
  // produce a false progress claim, a banned word or a repeat of an earlier subject is refused
  // on that ground instead of being laundered past the guards by the repair. An unrecognised
  // label is returned untouched and `voiceStyleIssues` refuses it exactly as before.
  const subjectFixed = repairSubjectLabel(generated.subject || step.subject || '');
  const subjectChecked = deps.validateSubject
    ? deps.validateSubject(subjectFixed.subject, context)
    : { subject: subjectFixed.subject, issues: [] as string[] };
  const screen = screenMayaCopy({
    subject: subjectChecked.subject,
    body: linkFixed.html,
    allowedLinks: brainPick.allowedLinks,
    allowedPrefixes: [`${baseUrl.replace(/\/+$/, '')}/`],
    earlier: earlier.map((e) => ({ subject: e.subject, body: e.body })),
    extraNeverSay: rules.neverSay,
    soften: true,
  });
  // The published brand voice forbids exclamation marks, and the model keeps writing them (65 of
  // 72 drafts). Repaired, not refused: refusing would reject nine drafts in ten. Runs AFTER the
  // screen so the compliant text is what every check below reads and what gets persisted.
  const styleFixed = repairExclamations(screen.body);
  // Ali, 2026-12-24: "include a Merry Xmas for the holidays or any other holiday". Added here,
  // before storage, so the reviewed bytes are the sent bytes. The draft sends on its decision day.
  const body = withHolidayGreeting(styleFixed.html, decision.decision_date);
  const copyIssues = [
    ...screen.problems,
    ...bannedCopyIssues(body),
    ...emailLinkIssues(body, baseUrl),
    // The voice's other objective rule, now the BACKSTOP behind the repair above rather than
    // the whole rule. Reads `screen.subject`, which is the repaired subject, so a recognised
    // label is already gone and what reaches here is an unknown label, a second colon, or a
    // remainder too short to stand alone. Those stay refused: a person decides.
    ...voiceStyleIssues(screen.subject),
    // OH1j: Maya never sells to an Explorer. The prompt says so; this is the wall behind it.
    ...salesPushIssues(body),
  ];
  // OH1j: the piece's own links (a builder's case study, a fact's public source) are not on
  // the validator's two-host list; exactly those, and nothing else, are let through.
  // OH1o: and a date the piece itself supplied (the live event's date) is a resolved fact.
  const verdictIssues = allowBrainDates(allowBrainLinks(verdict.issues, brainPick.allowedLinks), brainPick.block);
  const verdictValid = verdict.valid || (verdict.issues.length > 0 && verdictIssues.length === 0);
  //
  // THE SUBJECT VERDICT, WHICH THIS FUNCTION ASKED FOR AND THEN THREW AWAY (fixed 2026-12-06).
  //
  // `deps.validateSubject` has been called since this renderer was written, and its REWRITTEN
  // SUBJECT was used while its `issues` were never read: `subjectChecked` appeared at exactly
  // two lines, the one that created it and the one that took `.subject` off it. So every
  // subject-only refusal was computed, discarded, and the draft stored `issues: []`.
  //
  // What that cost, measured in production on 2026-12-06: 115 of 1,009 drafts composed since
  // the progress guard shipped carried a second-person subject, and NOT ONE of the 209 rejected
  // drafts in that window was refused on its subject. Every refusal came from the body. The
  // message Ali read - subject "Your next lesson is MCP server" - is caught by the guard when
  // the guard is asked, and was queued for a human to approve because nothing asked it.
  //
  // `messageValidatorService`'s own header says a screen covering the body alone "is not a
  // screen, it is somewhere for the claim to move". That was true of the validator and false of
  // this caller, which is the gap a comment cannot close.
  //
  // THE SAME ALLOW FILTER RUNS HERE, deliberately. A date the brain piece supplied is a resolved
  // fact in a subject line exactly as it is in a body, and a subject carrying the live event's
  // own date must not be refused for it. Dropping the filter here would refuse copy the body
  // path permits, which is a different defect wearing the same clothes.
  const subjectIssues = allowBrainDates(
    allowBrainLinks(subjectChecked.issues, brainPick.allowedLinks),
    brainPick.block,
  );
  const issues = [...verdictIssues, ...subjectIssues, ...copyIssues];
  // THE OTHER HALF OF A LOG LINE THAT HAS ALREADY MISLED A READER (2026-12-02).
  //
  // `messageValidatorService` warns `[Validator] N issue(s) found: ...` with its RAW list, before
  // this filter runs. When the shelf legitimately permits one - a builder's case study link, the
  // live event's own date - the row then records `issues: []`, correctly. Reading only the log, a
  // reviewer sees a complaint and a clean row and concludes the gate laundered it. That conclusion
  // was drawn, written up and filed as a defect before the row's `allowed_links` disproved it.
  //
  // So the allow decision is stated too, naming WHICH issue was permitted and on whose authority.
  // A log that records only refusals cannot be read as a record of what the gate decided.
  const allowedByBrain = verdict.issues.filter((i) => !verdictIssues.includes(i));
  if (allowedByBrain.length > 0) {
    console.log(
      `[ExplorerDraft] ${allowedByBrain.length} validator issue(s) ALLOWED by the ` +
        `${brainPick.piece} shelf (${brainPick.allowedLinks.length} allowed link(s)): ` +
        `${allowedByBrain.join(' | ')}`,
    );
  }
  // A relative link is REPAIRED, not refused: there is exactly one correct absolute form and
  // guessing is not involved. A banned word is refused, because the compliant rewrite is a
  // judgment about meaning that no function should make silently.
  const autoFixed = [
    ...verdict.autoFixed,
    ...(linkFixed.rewritten > 0
      ? [`absolutised ${linkFixed.rewritten} relative link(s) against ${baseUrl}`]
      : []),
    // Recorded, never silent. A repair nobody can see is indistinguishable from the model having
    // complied, and the whole reason this guard exists is that the difference turned out to matter.
    ...(styleFixed.repaired > 0
      ? [exclamationFixNote(styleFixed.repaired)]
      : []),
    // The subject the model actually wrote is recorded, not just the fact of a repair. A
    // reviewer reading the queue sees the final subject; without the original there is no way
    // to tell a label strip from a model that simply complied, and no way to audit whether the
    // closed list is stripping the right thing.
    ...(subjectFixed.repaired
      ? [`stripped a subject label: "${generated.subject || step.subject || ''}" -> "${subjectFixed.subject}" (brand voice v1)`]
      : []),
  ];
  // A subject issue refuses the draft exactly as a body issue does. There is no correct
  // rewrite of a claim about a person whose real position nothing resolved, and dropping the
  // phrase would leave a subject that no longer matches its body, so this fails closed and a
  // person decides. `messageValidatorService`'s subject check already refuses to auto-fix it
  // for that reason; this is the caller finally honouring that refusal.
  const valid = verdictValid && subjectIssues.length === 0 && copyIssues.length === 0;

  const status = valid ? EXPLORER_DRAFT_STATUS : EXPLORER_DRAFT_REJECTED_STATUS;
  const persistInput: PersistDraftInput = (
    {
      lead_id: leadId,
      campaign_id: campaignId,
      step_index: stepIndex,
      // The seeded subject is real copy and is the fallback when the model
      // returns none — `explorerSequenceDefinitions.ts` writes a genuine
      // subject on all 24 steps even though every body_template is empty.
      // The last-resort subject names THIS brand, not the Enterprise one. Explorer's population
      // is Colaberry Training, and `brandVoice.name` is that brand's own name off the same
      // lookup; the literal stays as the fallback's fallback for an unresolvable brand. This is
      // the defect `explorerBrandVoice`'s header already names: a hardcoded display name is how
      // Explorer copy came to call its population "Colaberry Enterprise AI Division".
      subject: screen.subject || step.subject || brandVoice?.name || 'Colaberry Enterprise AI',
      body,
      to_email: toEmail,
      ai_instructions: groundedInstructions,
      status,
      metadata: {
        explorer_decision_id: decision.id,
        explorer_enrollment_id: decision.enrollment_id,
        explorer_decision_date: decision.decision_date,
        explorer_step_index: stepIndex,
        quality_gate: {
          valid,
          issues,
          auto_fixed: autoFixed,
          // Recorded separately from `issues` so a reviewer can tell WHICH gate refused.
          // Collapsing them would make a legal-copy refusal indistinguishable from an
          // ungrounded date, and those have different owners and different fixes.
          copy_issues: copyIssues,
          // Recorded separately for the same reason `copy_issues` is: a reviewer reading a
          // refused row has to be able to tell that the SUBJECT was what failed, because the
          // body may be faultless and the fix is a different one. It is also the only way to
          // audit, from stored rows alone, that these are no longer being discarded.
          subject_issues: subjectIssues,
          links_absolutised: linkFixed.rewritten,
          // Absent means this was not treated as an Explorer send and the
          // fact guard did not apply. Empty means it WAS and nothing may be
          // quoted, which is the strictest state, not the most permissive.
          fact_set_present: context.explorer !== undefined,
        },
        // Every fact the copy was allowed to use, and what the gate refused. `available:
        // false` means the corpus never loaded; `available: true` with no citations means
        // it loaded and offered nothing quotable, which is a content problem to fix at the
        // source rather than a gate to loosen.
        knowledge: grounding.available
          ? {
              available: true,
              cited: grounding.result.citations,
              quotable_count: grounding.result.quotableCount,
              refusals: grounding.result.refusalCounts,
              copy_rules_applied: grounding.result.copyRulesApplied,
            }
          : { available: false, reason: grounding.reason },
        // Which identity the copy was written as, and which published rule set backed its
        // voice. `published: false` is a STATED NEGATIVE: version 0 is "nobody has written
        // a voice down", and leaving the field out would be indistinguishable from a
        // renderer that never looked.
        brand_voice: brandVoice
          ? {
              name: brandVoice.name,
              rules_version: brandVoice.rulesVersion,
              published: brandVoice.rulesVersion > 0,
            }
          : null,
        // Present only on a regeneration: which draft this replaced, and what the reviewer
        // asked for. Stored so the history answers "why is version 3 different" without
        // anyone having to remember, and so a brief that produced worse copy is auditable.
        revision: regenerate
          ? { of: regenerate.previousScheduledEmailId, brief: regenerate.brief?.trim() || null }
          : null,
        // OH1j: which shelf this email was built from, read back by the cadence, the rotation
        // and the item exclusion (loadBrainHistory, governor/brainCadence). `empty` = no
        // shelf had anything verified, so the email was written without a piece.
        brain_pick: {
          piece: brainPick.piece,
          item_id: brainPick.itemId,
          empty: brainPick.empty,
          allowed_links: brainPick.allowedLinks,
        },
        // OH1o (Ali, D): what the brain passed, stored at creation so the sample and the Outbound
        // approvals screen show exactly what this draft was written from and how it was judged.
        brain_snapshot: brainSnapshot({ signals, brainPick, earlier, issues, overlap: screen.overlap, rules }),
        sender_persona: 'maya',
        model: generated.model,
        tokens_used: generated.tokens_used,
      },
    }
  );

  // Two writers, chosen by what this render IS rather than by a flag inside one of them:
  // the first draft inserts, a regeneration also supersedes, and the status predicate that
  // keeps the supersede away from the sender's queue lives in that second writer.
  const written = regenerate
    ? await deps.recommitDraft(persistInput, decision.id, regenerate.previousScheduledEmailId)
    : { id: await deps.commitDraft(persistInput, decision.id), supersededId: null };

  // OH1o: a draft that passed every screen goes to the Outbound approvals queue when Explorer sending
  // is on. It is NOT sent here: it leaves only when a person approves that exact message, and every
  // guard is checked again at that moment (explorerSendGuards). A queue failure never loses the draft.
  let approvalId: string | null = null;
  if (valid && deps.enqueueForApproval) {
    try {
      const q = await deps.enqueueForApproval({
        scheduledEmailId: written.id, decisionId: decision.id, leadId, toEmail,
        subject: persistInput.subject, body,
      });
      approvalId = q?.id ?? null;
    } catch (err: any) {
      console.warn(`[ExplorerDraft] approval queue failed for decision ${decision.id}: ${err?.name || 'Error'}`);
    }
  }

  return {
    decision_id: decision.id,
    enrollment_id: decision.enrollment_id,
    status: valid ? 'drafted' : 'rejected',
    reason: null,
    scheduled_email_id: written.id,
    step_index: stepIndex,
    issues,
    superseded_scheduled_email_id: written.supersededId,
    ...(approvalId ? { outbound_approval_id: approvalId } : {}),
  };
}

/** OH1o: the prompt sections the countdown email is written from, for an Explorer email. */
export function explorerSignalBlock(signals: ExplorerSignals, earlier: readonly EarlierEmail[]): string {
  const lines: string[] = [];
  lines.push('WHO THEY ARE (the only facts you may use about this person; never assume a background, role or industry)');
  lines.push(signals.profile.trim() || '- Nothing on record beyond their first name. Do not guess anything about them.');
  if (signals.memory.trim()) {
    lines.push('', 'THE CONVERSATION SO FAR (every channel, both directions; stay consistent and never repeat yourself)', signals.memory.trim());
  }
  if (earlier.length) {
    lines.push('', 'EARLIER EMAILS YOU ALREADY SENT THEM (newest first; open differently, use a different subject, say something new)');
    for (const e of earlier.slice(0, 4)) {
      const text = e.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 900);
      lines.push(`- ${e.date ? `${e.date}: ` : ''}"${e.subject}" - ${text}`);
    }
  }
  return lines.join('\n');
}

/** OH1o: the snapshot stored on the draft (metadata.brain_snapshot). Bounded so a row never balloons. */
export function brainSnapshot(input: {
  signals: ExplorerSignals; brainPick: { piece: string; itemId: string | null; block: string; allowedLinks: string[]; empty: boolean };
  earlier: readonly EarlierEmail[]; issues: readonly string[]; overlap: number; rules: MayaBrainRules;
}): Record<string, unknown> {
  return {
    profile: input.signals.profile.slice(0, 4000),
    memory_excerpt: input.signals.memory.slice(0, 1500),
    piece: {
      shelf: input.brainPick.piece, item_id: input.brainPick.itemId, empty: input.brainPick.empty,
      block: input.brainPick.block.slice(0, 3000), allowed_links: input.brainPick.allowedLinks,
    },
    earlier_emails: input.earlier.slice(0, 4).map((e) => ({ subject: e.subject, date: e.date })),
    screen: { passed: input.issues.length === 0, issues: [...input.issues], overlap_pct: Math.round(input.overlap * 100) },
    rules: { rotation: enabledRotation(input.rules), min_hours: input.rules.brainPickMinHours, never_say: input.rules.neverSay.length },
  };
}
