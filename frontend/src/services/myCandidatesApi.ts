import api from '../utils/api';

/**
 * The candidate list a domain owner can read AND add to: `/api/admin/agent-domain-candidates-mine`.
 *
 * ## Why this file exists at all
 *
 * Both routes behind it have been live, gated and tested on the backend since the candidate
 * schema landed, and until now NOTHING in the frontend called either of them. `builderPathApi`
 * documents the GET in a comment and never issues it; no file anywhere issued the POST. So the
 * first rung of the capability ladder, `L0-CHOOSE`, is literally "Pick one from the list", and
 * there was no screen on which a manager or a builder could put anything on that list.
 *
 * That gap surfaced from the outside rather than from a test. Three managers were asked in the
 * same week to agree their agent's first three tasks; one of them (marketing, 7 Dec 2026) replied
 * asking whether the three they had agreed should feed `L0-CHOOSE` or "be added to the candidate
 * list first". The honest answer was the second, with no way to do it in the product. This is the
 * same shape as the tool-request gap fixed on 4 Dec: a decision the design anticipates, with no
 * mechanism to land it.
 *
 * ## A proposed candidate is not a vetted one, and the schema already says so
 *
 * `source` is an enum that has carried `'manager'`, `'owner'` and `'suggested'` beside
 * `'research'` from the beginning, and every new row is written `product_state: 'unchecked'` by
 * the service regardless of what the caller sends. So a human-proposed candidate was always an
 * anticipated case, and "unchecked" is what keeps the list honest: arriving on the list asserts
 * that somebody wants it, and nothing about whether the product can do it.
 *
 * ## Why not in `agentDomainApi`
 *
 * That file is 784 lines, well past this repo's 500-line hard ceiling, so CLAUDE.md's Modular
 * Composition Rule requires splitting it before adding to it rather than adding one more surface.
 * This is its own responsibility (one endpoint pair, one list) and so it is its own module.
 */

/** Exactly `CANDIDATE_SOURCES` in `backend/src/db/ensureAgentDomainCandidateSchema.ts`. */
export const CANDIDATE_SOURCES = ['research', 'manager', 'owner', 'suggested'] as const;
export type CandidateSource = typeof CANDIDATE_SOURCES[number];

/** Exactly `CANDIDATE_PRODUCT_STATES` on the same backend module. */
export const CANDIDATE_PRODUCT_STATES = [
  'unchecked',
  'in_app',
  'partly',
  'api_only',
  'not_built',
] as const;
export type CandidateProductState = typeof CANDIDATE_PRODUCT_STATES[number];

/**
 * The server's own length bounds, mirrored from the route's zod schema so the input can stop a
 * caller before the round trip. The server still validates; this only saves a 400.
 */
export const CANDIDATE_TITLE_MIN = 3;
export const CANDIDATE_TITLE_MAX = 300;
export const CANDIDATE_NOTE_MAX = 2000;

/** One step of the ladder, as `nextStep` in `backend/src/services/agentDomain/candidateFlow.ts`. */
export interface CandidateStep {
  stage: string;
  turn: string;
  /** What the person whose turn it is does next. The backend guarantees this is never empty. */
  action: string;
  /** Why the builder cannot move, or null when they can. */
  blocked_reason: string | null;
  artifact_path: string;
}

export interface MyCandidate {
  id: string;
  domain_key: string;
  title: string;
  source: CandidateSource;
  source_note: string | null;
  product_state: CandidateProductState;
  matched_feature_key: string | null;
  proven_by_hand_at: string | null;
  screen_request_id: string | null;
  screen_request_status: string | null;
  tool_request_id: string | null;
  tool_request_status: string | null;
  step: CandidateStep;
}

export interface MyCandidatesResponse {
  caller_email: string;
  candidates: MyCandidate[];
  /** The domains the caller owns. Empty means an ownership gap, not a permissions problem. */
  scoped_to_domains: string[];
  /**
   * The server's sentence for what came back, including the empty case. Rendered verbatim: it is
   * the one thing that tells "nobody has proposed anything" apart from "this is broken".
   */
  reason: string;
}

export interface CreateCandidateResult {
  /** False when the title was already on this domain's list, which is not an error. */
  created: boolean;
  id: string;
  note: string;
}

/** Every candidate in every domain the signed-in person owns, as manager or as builder. */
export async function fetchMyCandidates(): Promise<MyCandidatesResponse> {
  const { data } = await api.get<MyCandidatesResponse>('/api/admin/agent-domain-candidates-mine');
  return data;
}

/**
 * Put one capability on a domain's candidate list.
 *
 * The server refuses a domain the caller does not own with a 404 that explains the difference
 * between "not yours" and "does not exist", and it answers 200 rather than 201 when the title was
 * already there. Both of those are information the caller should show rather than flatten into a
 * generic failure, so this returns the body unchanged.
 */
export async function createMyCandidate(input: {
  domain_key: string;
  title: string;
  source: CandidateSource;
  source_note?: string | null;
}): Promise<CreateCandidateResult> {
  const { data } = await api.post<CreateCandidateResult>(
    '/api/admin/agent-domain-candidates-mine',
    input,
  );
  return data;
}

/** The server's own words when it has them, the fallback only when the request never answered. */
export function errorMessage(e: unknown, fallback: string): string {
  const r = e as { response?: { data?: { error?: string } } };
  return r?.response?.data?.error || fallback;
}
