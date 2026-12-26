import { Op } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../../config/database';
import { ConnectSession } from '../../models/synapseConnectModels';
import { analyzeAnswer, type AnalysisOutcome } from './expressAnalyzer';
import { EXPRESS_RESULT, type ExpressAnalyzer, type ExpressResult } from './expressContract';
import { DEFAULT_HOURLY_RATE, GENERAL_ID, industryById, opportunityByKey } from './expressLibrary';
import { defaultAnnual, MAX_ANSWER_CHARS, matchAnswer, rankOpportunities, type RankedPick } from './expressMatcher';
import { cardRange, computeReturn, RETURN_INPUTS, type ReturnFigures, type ReturnInputs } from './returnModel';

/**
 * The visitor's answer and selection on a Connect session (SC3.5, kit 06_EXPERIENCE_SPEC.md "Ranking rule" and
 * "Range on a card"). Stores choices on connect_sessions only: no name, email, phone or IP is written here; identity
 * arrives only when the visitor shares it through the exchange.
 *
 * answerSession: the same answer again returns the stored three (no second model call), so a reload or a double tap
 * cannot change what the visitor saw. A new answer is analyzed again while the session has model calls left
 * (MODEL_CALLS_PER_SESSION, claimed atomically in the database so two taps cannot both take the last one); after that
 * the deterministic matcher answers. The analyzer itself falls back to the matcher on timeout, errors and the daily cap.
 *
 * selectOpportunity: one of the session's three library opportunities, with the four inputs (or the library's starting
 * numbers), returns the figures from returnModel. A custom problem has no library numbers, so it is not selectable
 * here; its blueprint arrives with SC4 (assumption, logged).
 *
 * Failure modes: an unknown or malformed session id is "no_session" (404 at the route); stored JSON that no longer
 * parses is treated as "no answer yet" rather than trusted; store errors propagate to the route (500, error class logged).
 */

export const MODEL_CALLS_PER_SESSION = 3;
export const TAG_LABELS = { mentioned: 'You mentioned this', common: 'Common in your industry' } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const OPPORTUNITY_CARD = z.object({
  rank: z.number().int().min(1).max(3),
  key: z.string().nullable(),
  title: z.string().min(1),
  blurb: z.string().nullable(),
  tag: z.enum(['mentioned', 'common']),
  tag_label: z.string(),
  quote: z.string().nullable(),
  range: z.object({ low: z.number().nonnegative(), high: z.number().nonnegative() }).strict().nullable(),
  unit: z.string().nullable(),
}).strict();
export type OpportunityCard = z.infer<typeof OPPORTUNITY_CARD>;
const CARDS = z.array(OPPORTUNITY_CARD).length(3);

export interface PublicProfile { industry_id: string; industry_name: string | null; size: string | null; place: string | null }

export interface AnswerState {
  id: string;
  answer_text: string | null;
  profile: unknown;
  opportunities: unknown;
  model_calls: number;
}

export interface AnswerStore {
  find(id: string): Promise<AnswerState | null>;
  saveAnswer(id: string, v: { answer_text: string; profile: ExpressResult; opportunities: OpportunityCard[]; analyzer: ExpressAnalyzer }): Promise<void>;
  saveSelection(id: string, v: { selected_key: string; inputs: ReturnInputs }): Promise<void>;
  /** Atomically take one model call; false when the session has none left. */
  claimModelCall(id: string): Promise<boolean>;
}

export interface AnswerDeps {
  store: AnswerStore;
  analyze: (answer: string, correlationId: string) => Promise<AnalysisOutcome>;
}

export const sequelizeAnswerStore: AnswerStore = {
  async find(id) {
    const m = await ConnectSession.findByPk(id, { attributes: ['id', 'answer_text', 'profile', 'opportunities', 'model_calls'] });
    return m ? { id: m.id, answer_text: m.answer_text, profile: m.profile, opportunities: m.opportunities, model_calls: m.model_calls } : null;
  },
  async saveAnswer(id, v) {
    await ConnectSession.update({ answer_text: v.answer_text, profile: v.profile, opportunities: v.opportunities, analyzer: v.analyzer }, { where: { id } });
  },
  async saveSelection(id, v) {
    await ConnectSession.update({ selected_key: v.selected_key, inputs: v.inputs }, { where: { id } });
  },
  async claimModelCall(id) {
    const [count] = await ConnectSession.update(
      { model_calls: sequelize.literal('model_calls + 1') },
      { where: { id, model_calls: { [Op.lt]: MODEL_CALLS_PER_SESSION } } },
    );
    return count === 1;
  },
};

const defaults: AnswerDeps = { store: sequelizeAnswerStore, analyze: (answer, cid) => analyzeAnswer(answer, cid) };

const normId = (id: string): string | null => (UUID.test(id) ? id.toLowerCase() : null);

export function toCard(pick: RankedPick): OpportunityCard {
  if (pick.kind === 'custom') {
    return { rank: pick.rank, key: null, title: pick.text, blurb: null, tag: 'mentioned', tag_label: TAG_LABELS.mentioned, quote: null, range: null, unit: null };
  }
  const o = pick.opportunity;
  const tag = pick.raised ? 'mentioned' : 'common';
  return {
    rank: pick.rank, key: o.key, title: o.title, blurb: o.blurb, tag, tag_label: TAG_LABELS[tag], quote: pick.quote,
    range: cardRange(defaultAnnual(o)), unit: o.unit,
  };
}

export function publicProfile(r: ExpressResult): PublicProfile {
  const name = r.industry_id === GENERAL_ID ? null : industryById(r.industry_id)?.name ?? null;
  return { industry_id: r.industry_id, industry_name: name, size: r.size, place: r.place };
}

export type AnswerResult =
  | { status: 'no_session' }
  | { status: 'ok'; replay: boolean; analyzer: ExpressAnalyzer | null; sessionCapped: boolean; profile: PublicProfile; opportunities: OpportunityCard[] };

export async function answerSession(sessionId: string, rawAnswer: string, correlationId: string, deps: AnswerDeps = defaults): Promise<AnswerResult> {
  const id = normId(sessionId);
  const session = id ? await deps.store.find(id) : null;
  if (!id || !session) return { status: 'no_session' };
  const answer = rawAnswer.trim().slice(0, MAX_ANSWER_CHARS);

  if (session.answer_text === answer) {
    const profile = EXPRESS_RESULT.safeParse(session.profile);
    const cards = CARDS.safeParse(session.opportunities);
    if (profile.success && cards.success) {
      return { status: 'ok', replay: true, analyzer: null, sessionCapped: false, profile: publicProfile(profile.data), opportunities: cards.data };
    }
  }

  const claimed = await deps.store.claimModelCall(id);
  const outcome: AnalysisOutcome = claimed
    ? await deps.analyze(answer, correlationId)
    : { result: matchAnswer(answer), analyzer: 'matcher', reason: null };
  const opportunities = rankOpportunities(outcome.result).map(toCard);
  await deps.store.saveAnswer(id, { answer_text: answer, profile: outcome.result, opportunities, analyzer: outcome.analyzer });
  return { status: 'ok', replay: false, analyzer: outcome.analyzer, sessionCapped: !claimed, profile: publicProfile(outcome.result), opportunities };
}

export const SELECT_BODY = z.object({
  key: z.string().trim().min(1).max(120),
  inputs: RETURN_INPUTS.optional(),
}).strict();
export type SelectBody = z.infer<typeof SELECT_BODY>;

export interface SelectedOpportunity {
  key: string;
  title: string;
  unit: string;
  blurb: string;
  incoming: string;
  ai_roles: string[];
  ai_verbs: string[];
  outputs: string[];
  human_gates: string[];
  inputs: ReturnInputs;
  figures: ReturnFigures;
}

export type SelectResult =
  | { status: 'no_session' }
  | { status: 'no_answer' }
  | { status: 'not_offered' }
  | { status: 'ok'; selected: SelectedOpportunity };

export async function selectOpportunity(sessionId: string, body: SelectBody, deps: AnswerDeps = defaults): Promise<SelectResult> {
  const id = normId(sessionId);
  const session = id ? await deps.store.find(id) : null;
  if (!id || !session) return { status: 'no_session' };
  const cards = CARDS.safeParse(session.opportunities);
  if (!cards.success) return { status: 'no_answer' };
  const offered = cards.data.some((c) => c.key !== null && c.key === body.key);
  const selected = offered ? selectedFor(body.key, body.inputs) : null;
  if (!selected) return { status: 'not_offered' };
  await deps.store.saveSelection(id, { selected_key: selected.key, inputs: selected.inputs });
  return { status: 'ok', selected };
}

/**
 * A library opportunity's blueprint for the four inputs (the library's starting numbers when left out), with figures
 * from returnModel. Shared by select and the saved blueprint link (SC4.4), so both show the same page. null for a key
 * that is not in the library.
 */
export function selectedFor(key: string, given?: ReturnInputs): SelectedOpportunity | null {
  const o = opportunityByKey(key);
  if (!o) return null;
  const inputs: ReturnInputs = given ?? { perWeek: o.perWeek, minutesEach: o.minutesEach, hourlyRate: DEFAULT_HOURLY_RATE, recovery: o.recovery };
  return {
    key: o.key, title: o.title, unit: o.unit, blurb: o.blurb, incoming: o.incoming,
    ai_roles: [...o.aiRoles], ai_verbs: [...o.aiVerbs], outputs: [...o.outputs], human_gates: [...o.humanGates], inputs, figures: computeReturn(inputs),
  };
}
