import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { draftProgress } from './intakeDraftSteps';

/**
 * SC9.3 (R5_DESIGN_NOTE.md D6): where a card contact stands, read from the visit, the draft and the intake:
 * opened the card, signed up, intake n of N (or sent), demo started. One pure function shared by the lead page
 * (admin card-taps read) and the client site (the draft read), so both say the same thing.
 */
export const STAGE_KEYS = ['card', 'signup', 'intake', 'demo'] as const;
export interface Stage { key: (typeof STAGE_KEYS)[number]; label: string; done: boolean }
export interface StageFacts {
  openedCard: boolean;
  signedUp: boolean;
  /** Steps done in the draft, when there is one that is not yet sent. */
  draft: { done: number; total: number } | null;
  intakeSent: boolean;
  demoStarted: boolean;
}

export function stagesFrom(f: StageFacts): Stage[] {
  const intakeLabel = f.intakeSent ? 'Intake sent' : f.draft ? `Intake ${f.draft.done} of ${f.draft.total}` : 'Intake not started';
  return [
    { key: 'card', label: 'Opened the card', done: f.openedCard },
    { key: 'signup', label: 'Signed up', done: f.signedUp },
    { key: 'intake', label: intakeLabel, done: f.intakeSent },
    { key: 'demo', label: f.demoStarted ? 'Demo started' : 'Demo not started', done: f.demoStarted },
  ];
}

/** Steps done in a draft's answers, by the completeness rule (the same meter the client site shows). */
export function draftCount(answers: Record<string, unknown>): { done: number; total: number } {
  const p = draftProgress(answers);
  return { done: p.steps.filter((s) => s.done).length, total: p.steps.length };
}

type Rows<T> = T[];
const one = <T>(r: unknown): T | undefined => (Array.isArray(r) ? (r as Rows<T>)[0] : undefined);

/**
 * The lead page's facts. Raw SQL on purpose: three small aggregate reads over three tables keyed by lead_id, typed at
 * the call site. Read only.
 */
export async function leadStages(leadId: number): Promise<Stage[]> {
  const [visit, draft, intake] = await Promise.all([
    sequelize.query(`SELECT COUNT(*)::int AS visits, BOOL_OR(signup_email IS NOT NULL) AS signed_up FROM connect_sessions WHERE lead_id = :leadId`,
      { replacements: { leadId }, type: QueryTypes.SELECT }),
    sequelize.query(`SELECT answers, promoted_intake_id FROM enterprise_intake_drafts WHERE lead_id = :leadId ORDER BY created_at DESC LIMIT 1`,
      { replacements: { leadId }, type: QueryTypes.SELECT }),
    sequelize.query(`SELECT demo_started_at FROM enterprise_intakes WHERE lead_id = :leadId ORDER BY created_at DESC LIMIT 1`,
      { replacements: { leadId }, type: QueryTypes.SELECT }),
  ]);
  const v = one<{ visits: number; signed_up: boolean | null }>(visit);
  const d = one<{ answers: Record<string, unknown>; promoted_intake_id: string | null }>(draft);
  const i = one<{ demo_started_at: Date | null }>(intake);
  return stagesFrom({
    openedCard: (v?.visits ?? 0) > 0,
    signedUp: v?.signed_up === true,
    draft: d && !d.promoted_intake_id ? draftCount(d.answers || {}) : null,
    intakeSent: Boolean(i) || Boolean(d?.promoted_intake_id),
    demoStarted: Boolean(i?.demo_started_at),
  });
}
