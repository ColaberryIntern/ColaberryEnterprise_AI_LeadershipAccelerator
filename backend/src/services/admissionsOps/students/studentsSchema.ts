/**
 * The Students screen contract (AO4.1, kit SPEC 4.3). One row per person. Academic, contract, financial and placement
 * are four SEPARATE fields, each with the system that said it and when: none is derived from another (a cancelled
 * contract with an active academic status renders exactly as both systems state it). Validated at the route boundary.
 */
import { z } from 'zod';
import { IsoTime, SystemId } from '../todaySchema';

export const StatusCell = z.object({
  value: z.string().min(1),
  detail: z.string().nullable(),
  /** The system that states it; null only when no system records this status for the person ("Not applicable"). */
  source: SystemId.nullable(),
  as_of: IsoTime.nullable(),
});
export type StatusCell = z.infer<typeof StatusCell>;

export const StudentRow = z.object({
  ref: z.string().min(1),
  name: z.string().min(1),
  program: z.string().min(1),
  cohort: z.string().nullable(),
  payment_plan: z.string().min(1),
  academic: StatusCell,
  contract: StatusCell,
  financial: StatusCell,
  placement: StatusCell,
  last_contact: z.object({ summary: z.string().min(1), at: IsoTime, source: SystemId }).nullable(),
  needs_attention: z.string().nullable(),
  priority: z.enum(['high', 'normal', 'none']),
});
export type StudentRow = z.infer<typeof StudentRow>;

export const StudentsPayload = z.object({
  /** True while the list is the invented sample; Release 3 reads it from the systems. The screen labels it. */
  sample: z.boolean(),
  generated_at: IsoTime,
  rows: z.array(StudentRow),
});
export type StudentsPayload = z.infer<typeof StudentsPayload>;

/** A saved view is a named set of filters. Every field optional; unknown fields refused. */
export const ViewFilters = z.object({
  program: z.string().max(80).optional(),
  cohort: z.string().max(80).optional(),
  academic: z.string().max(80).optional(),
  contract: z.string().max(80).optional(),
  payment_plan: z.string().max(80).optional(),
  priority: z.enum(['high', 'normal', 'none']).optional(),
  attention_only: z.boolean().optional(),
}).strict();
export type ViewFilters = z.infer<typeof ViewFilters>;
