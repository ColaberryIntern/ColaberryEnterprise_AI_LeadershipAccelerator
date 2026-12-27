import { z } from 'zod';

/**
 * Outbound shapes for the board's View request responses (TB1.5, CC-20261130-u0st). Checked at the route boundary by
 * sendValidated (development: fail loud; production: log and continue), per the Contract Enforcement Layer.
 */
const Turn = z.enum(['approver', 'requester', 'platform', 'nobody']);

/** Who wrote last on a request's thread (CC-20261201-4x3a): the requester, or the team (Ali, Kes). */
export const LastMessageOut = z.object({ by: z.enum(['requester', 'team']), at: z.string() }).strict();

export const AgentTrackOut = z.object({
  kind: z.enum(['tool', 'change']),
  id: z.string(),
  title: z.string(),
  domainKey: z.string(),
  /** The requester's name (the single-request tracker only; the caller is that person or an approver). */
  requestedBy: z.string().optional(),
  status: z.string(),
  requestedAt: z.string().nullable(),
  whereItStands: z.string(),
  turn: Turn,
  decisions: z.array(z.object({ verb: z.string(), reason: z.string().nullable(), missing_field: z.string().nullable(),
    assigned_tool_name: z.string().nullable(), decided_at: z.string() }).strict()),
  messages: z.array(z.object({ author: z.string(), body: z.string(), at: z.string() }).strict()),
  buildEvents: z.array(z.object({ event: z.string(), occurred_at: z.string(), note: z.string().nullable() }).strict()),
  // CC-20261201-4x3a. Optional so a response built before these existed still validates.
  description: z.string().nullable().optional(),
  toolRequest: z.object({ toolName: z.string(), purpose: z.string(), taskUnblocked: z.string(), manualToday: z.string(),
    actsOnOutput: z.string(), judgedThreshold: z.string(), triedInProduct: z.string(), missingFromProduct: z.string(),
    neededBy: z.string() }).strict().nullable().optional(),
  lastMessage: LastMessageOut.nullable().optional(),
  // 2026-12-02: the request's Basecamp ticket, once opened (board_tickets).
  ticketUrl: z.string().nullable().optional(),
  ticketCommentAt: z.string().nullable().optional(),
}).strict();

export const GovTrackOut = z.object({
  kind: z.literal('gov_need'),
  key: z.string(),
  status: z.enum(['open', 'answered']),
  title: z.string().optional(),
  why: z.string().optional(),
  blocking: z.string().optional(),
  turn: Turn,
  whereItStands: z.string(),
}).strict();

/** 2026-12-02 (CC-20261201-4x3a): the bid decision half of a Brief (services/board/boardDecisionBrief). Approvers only. */
export const DecisionOut = z.object({
  verdict: z.enum(['pursue', 'pass', 'inconclusive']).nullable(),
  bidScore: z.object({ score: z.number().nullable(), band: z.enum(['go', 'look', 'pass']).nullable(), bandLabel: z.string(), confidence: z.number(),
    parts: z.array(z.object({ label: z.string(), value: z.number().nullable(), weight: z.number(), detail: z.string() }).strict()) }).strict(),
  headline: z.string(), reason: z.string().nullable(), quote: z.string().nullable(),
  coveragePct: z.number().nullable(), fitScore: z.number().nullable(), estimatedValue: z.number().nullable(), valueNote: z.string(), category: z.string().nullable(),
  whatTheyWant: z.string().nullable(), whatWedBuild: z.string().nullable(),
  counts: z.object({ have: z.number(), partial: z.number(), new: z.number() }).strict(),
  capabilities: z.array(z.object({ name: z.string(), assessment: z.enum(['have', 'partial', 'new']), why: z.string() }).strict()),
  risks: z.array(z.string()), questions: z.array(z.object({ question: z.string(), about: z.string() }).strict()),
  requirementsCount: z.number().nullable(), hasVetting: z.boolean(), nextSteps: z.array(z.string()),
  openUrl: z.string().nullable(), sourceUrl: z.string().nullable(),
}).strict();
