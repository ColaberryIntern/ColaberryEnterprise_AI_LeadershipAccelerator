import { z } from 'zod';

/**
 * Outbound shapes for the board's View request responses (TB1.5, CC-20261130-u0st). Checked at the route boundary by
 * sendValidated (development: fail loud; production: log and continue), per the Contract Enforcement Layer.
 */
const Turn = z.enum(['approver', 'requester', 'platform', 'nobody']);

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
