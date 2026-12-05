/**
 * What an Enterprise Client signed up for (Ali, 2026-12-04, Q1 A): the /demo-pilot form answer, unless an admin has
 * changed it on the client page. Everything that shapes the client portal asks this module, never `service` directly.
 *
 *   build  we build it for them (Command Center, demo, the build-for-you project)
 *   guide  their people build and we lead the work, through the SYNAPSE program (Q2 B: the portal shows their
 *          builders and builds; client employees do not get SYNAPSE access in this build)
 *   train  training only
 *
 * A form answer of not_sure (or nothing) is treated as build, the full portal, until someone decides.
 * Failure modes: an unknown intake is a typed refusal (404); a database error propagates to the route's handler.
 */
// The model is loaded on first use, not at import: the pure rules below are imported by modules (and tests) that never
// touch the database.
const intakes = async () => (await import('../../models/EnterpriseIntake')).default;

export const ENGAGEMENTS = ['build', 'guide', 'train'] as const;
export type Engagement = (typeof ENGAGEMENTS)[number];

export const ENGAGEMENT_LABEL: Record<Engagement, string> = { build: 'Build', guide: 'Guide', train: 'Train' };

/** One line for the client, saying what they signed up for. Plain words, no internal terms or prices. */
export const ENGAGEMENT_PROMISE: Record<Engagement, string> = {
  build: 'Colaberry builds your AI solution with you: your Command Center, a working demo, then the pilot.',
  guide: 'Your own people build your AI solutions, with Colaberry leading the work through our SYNAPSE build program.',
  train: 'AI training for your team: seats, who is learning, and how they are doing.',
};

/** Client portal screens per engagement (Q3 A). The server refuses any screen outside the list. */
export const SCREENS_BY_ENGAGEMENT: Record<Engagement, readonly string[]> = {
  build: ['home', 'project', 'meetings', 'files', 'questions', 'proposal', 'issues', 'billing', 'team', 'training'],
  guide: ['home', 'builds', 'meetings', 'files', 'questions', 'proposal', 'issues', 'billing', 'team', 'training'],
  train: ['home', 'meetings', 'proposal', 'issues', 'billing', 'team', 'training'],
};

export const isEngagement = (v: unknown): v is Engagement => typeof v === 'string' && (ENGAGEMENTS as readonly string[]).includes(v);

/** The effective type: the admin's choice, else the form answer, else build. */
export function engagementFrom(override: string | null | undefined, service: string | null | undefined): Engagement {
  if (isEngagement(override)) return override;
  const s = String(service || '').trim().toLowerCase();
  return isEngagement(s) ? s : 'build';
}

export const engagementOf = (i: { engagement_override?: string | null; service?: string | null }): Engagement =>
  engagementFrom(i.engagement_override, i.service);

/** The company's engagement, from its newest intake. Null when the company has no intake (not an Enterprise Client). */
export async function engagementForOrg(orgId: string): Promise<Engagement | null> {
  const intake = await (await intakes()).findOne({ where: { org_id: orgId }, order: [['created_at', 'DESC']] });
  return intake ? engagementOf(intake) : null;
}

/** Screens for a company. A company with no intake keeps the full portal (it predates this rule). */
export async function screensForOrg(orgId: string): Promise<readonly string[]> {
  return SCREENS_BY_ENGAGEMENT[(await engagementForOrg(orgId)) || 'build'];
}

export class EngagementRefused extends Error {
  readonly name = 'EngagementRefused';
  constructor(message: string, readonly status: number) { super(message); }
}

/** Set (or clear, with null) the admin's choice. Same value twice changes nothing. */
export async function setEngagement(intakeId: string, value: Engagement | null): Promise<{ engagement: Engagement; override: Engagement | null }> {
  const intake = await (await intakes()).findByPk(intakeId);
  if (!intake) throw new EngagementRefused('Enterprise client not found', 404);
  if ((intake.engagement_override || null) !== value) await intake.update({ engagement_override: value });
  return { engagement: engagementOf(intake), override: (intake.engagement_override as Engagement | null) || null };
}
