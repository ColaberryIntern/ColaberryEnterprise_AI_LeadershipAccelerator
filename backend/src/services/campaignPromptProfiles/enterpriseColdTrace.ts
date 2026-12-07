/**
 * Enterprise cold: what each email was given, and what happens after a hold (2026-12-07,
 * session CC-20261125-k4vd).
 *
 * 1. Trace. Ali: "how do I know Industry and Case Study things have been added? ... how can I
 *    know for sure?" Every enterprise cold email records, on its scheduled_emails row
 *    (metadata.enterprise_cold), the lead's industry as stored, which playbook entry it matched,
 *    the case studies offered (slug, same industry or not) and how many earlier subjects it saw.
 *    So "which industry and story did this person get" is a query, not a guess.
 *
 * 2. Continue after a hold. A draft that fails the screen twice is cancelled (never sent).
 *    Before this, the next step was only ever scheduled after a SENT email, so one held email
 *    silently ended the chapter for that person (and the exit sweep then moved them on early).
 *    Now the held step is skipped and the next one is scheduled the usual gap later.
 *
 * Failure: a failed continue is logged (JSON, error_class) and leaves the person where the old
 * behavior did (the chapter ends; the hourly sweep finishes them). It never throws.
 */
import type { CompositeContext } from '../contextGraphService';

export interface ColdTrace {
  lead_industry: string;
  industry_key: string;
  industry_matched: boolean;
  case_studies: Array<{ slug: string; industry: string; same_industry: boolean }>;
  subjects_seen: number;
}

/** What the industry and case-study code gave this email; null when the inputs were not loaded. */
export function coldInputsTrace(ctx: Pick<CompositeContext, 'lead' | 'campaign'> | undefined | null): ColdTrace | null {
  const cold = ctx?.campaign?.enterpriseCold;
  if (!cold) return null;
  return {
    lead_industry: ctx?.lead?.industry || '',
    industry_key: cold.industry.key,
    industry_matched: cold.industry.matched,
    case_studies: cold.caseStudies.map((c) => ({ slug: c.slug, industry: c.industry, same_industry: c.sameIndustry })),
    subjects_seen: cold.seriesSubjects.length,
  };
}

export interface HoldDeps {
  cancel: (action: any, reason: 'enterprise_cold_copy_held', detail: Record<string, unknown>) => Promise<unknown>;
  scheduleNext: (action: any) => Promise<{ step_index: number; scheduled_for: Date } | null>;
  log?: (line: string) => void;
}

/** Cancel the held email, then schedule the step after it. Returns the next step, if any. */
export async function holdAndContinue(action: any, problems: string[], deps: HoldDeps): Promise<{ step_index: number; scheduled_for: Date } | null> {
  const log = deps.log ?? ((l: string) => process.stdout.write(`${l}\n`));
  await deps.cancel(action, 'enterprise_cold_copy_held', { problems });
  try {
    const next = await deps.scheduleNext(action);
    log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'enterprise-cold', event: 'held_step_skipped', outcome: 'success', context: { action_id: action.id, lead_id: action.lead_id, held_step: action.step_index, next_step: next?.step_index ?? null } }));
    return next;
  } catch (err: any) {
    log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'enterprise-cold', event: 'held_step_continue_failed', outcome: 'failure', error_class: err?.name || 'DatabaseError', context: { action_id: action.id, lead_id: action.lead_id, message: String(err?.message || '').slice(0, 200) } }));
    return null;
  }
}
