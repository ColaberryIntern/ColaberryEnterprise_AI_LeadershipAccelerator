import { Op } from 'sequelize';
import EnterpriseIntake from '../../models/EnterpriseIntake';
import { ConnectSession, EnterpriseIntakeDraft } from '../../models/synapseConnectModels';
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

/** The four reads leadStages needs, each by lead id, so a test can hand in its own. Read only. */
export interface LeadStageReads {
  visited(leadId: number): Promise<boolean>;
  signedUp(leadId: number): Promise<boolean>;
  latestDraft(leadId: number): Promise<{ answers: Record<string, unknown> | null; promoted_intake_id: string | null } | null>;
  latestIntake(leadId: number): Promise<{ demo_started_at: Date | null } | null>;
}

const plain = <T>(r: { get(o: { plain: true }): unknown } | null): T | null => (r ? (r.get({ plain: true }) as T) : null);

/** Through the models (ConnectSession, EnterpriseIntakeDraft, EnterpriseIntake); each read is one small indexed query. */
export const modelReads: LeadStageReads = {
  visited: async (leadId) => (await ConnectSession.findOne({ where: { lead_id: leadId }, attributes: ['id'] })) !== null,
  signedUp: async (leadId) => (await ConnectSession.findOne({ where: { lead_id: leadId, signup_email: { [Op.ne]: null } }, attributes: ['id'] })) !== null,
  latestDraft: async (leadId) => plain(await EnterpriseIntakeDraft.findOne({ where: { lead_id: leadId }, order: [['created_at', 'DESC']],
    attributes: ['answers', 'promoted_intake_id'] })),
  latestIntake: async (leadId) => plain(await EnterpriseIntake.findOne({ where: { lead_id: leadId }, order: [['createdAt', 'DESC']],
    attributes: ['demo_started_at'] })),
};

/** The lead page's facts: the visit, the newest draft and the newest intake for this lead. */
export async function leadStages(leadId: number, reads: LeadStageReads = modelReads): Promise<Stage[]> {
  const [visited, signedUp, d, i] = await Promise.all([
    reads.visited(leadId), reads.signedUp(leadId), reads.latestDraft(leadId), reads.latestIntake(leadId),
  ]);
  return stagesFrom({
    openedCard: visited,
    signedUp,
    draft: d && !d.promoted_intake_id ? draftCount(d.answers || {}) : null,
    intakeSent: Boolean(i) || Boolean(d?.promoted_intake_id),
    demoStarted: Boolean(i?.demo_started_at),
  });
}
