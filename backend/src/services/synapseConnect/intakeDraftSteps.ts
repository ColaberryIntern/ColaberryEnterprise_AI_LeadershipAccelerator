import { z } from 'zod';
import { intakeFormSchema } from '../enterpriseIntake/enterpriseIntakeService';
import { missingFields } from './intakeDraftPrefill';

/**
 * SC9.2 (R5_DESIGN_NOTE.md D5): the draft intake in four steps, each a slice of intakeFormSchema's own fields, in the
 * order /demo-pilot asks them (DemoPilotV2.tsx: the process first, then the two figures, then how we reach you).
 * Pure. Email is in no step: it is the account's proven email, prefilled at the claim (SC9.1) and never edited here.
 *
 * A step is done when none of its fields is among missingFields(answers), so the meter is the completeness rule.
 * A step saves only when its own fields pass the schema, so an empty required answer or an oversized one is a 400.
 */
export const DRAFT_STEPS = [
  { key: 'process', fields: ['service', 'department', 'startTiming', 'process'] },
  { key: 'figures', fields: ['peopleCount', 'hoursPerWeek', 'requiredReturn', 'otherDeciders'] },
  { key: 'about', fields: ['fullName', 'company', 'role', 'website'] },
  { key: 'reach', fields: ['phone', 'callConsent', 'consentContact'] },
] as const;

export type DraftStepKey = (typeof DRAFT_STEPS)[number]['key'];
export const STEP_KEYS = DRAFT_STEPS.map((s) => s.key) as [DraftStepKey, ...DraftStepKey[]];

type ShapeKey = keyof typeof intakeFormSchema.shape;

/** The schema for one step's slice: those fields only (strict, so a field from another step is refused). */
export function stepSchema(key: DraftStepKey): z.ZodType<Record<string, unknown>> {
  const step = DRAFT_STEPS.find((s) => s.key === key)!;
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of step.fields) shape[f] = intakeFormSchema.shape[f as ShapeKey] as z.ZodTypeAny;
  return z.object(shape).strict() as unknown as z.ZodType<Record<string, unknown>>;
}

export interface StepState { key: DraftStepKey; done: boolean }

/** Each step's state, the fields still missing (schema order) and whether the whole draft is complete. */
export function draftProgress(answers: Record<string, unknown>): { steps: StepState[]; missing: string[]; complete: boolean } {
  const missing = missingFields(answers);
  const gone = new Set(missing);
  return {
    steps: DRAFT_STEPS.map((s) => ({ key: s.key, done: !s.fields.some((f) => gone.has(f)) })),
    missing,
    complete: missing.length === 0,
  };
}
