/**
 * enterpriseClientOverview - what an Enterprise Client sees first when they sign in (W45).
 *
 * Ali, 2026-11-29: "When an Enterprise Client has created an account, they should show the page about
 * their build instead of the training account ... by default we should have a dashboard that shows
 * them their information, the command center and demo."
 *
 * Built from the newest intake linked to the org the session manages (W38's org_id), so a client only
 * ever sees their own. It carries what THEY told us, where the work stands as client-facing steps, their
 * meeting with Ali, and the Command Center and demo in client words (W40). Never internal state: no
 * research notes, no draft options, no reasons a build was refused.
 *
 * Never throws: a failure answers `null` (the page then shows the plain company view) and is logged.
 */
import type EnterpriseIntake from '../../models/EnterpriseIntake';
import { logPortalFailure, newestIntakeFor, portalDemoFor, PortalClientDemo } from './enterpriseClientPortalDemo';

export type StepState = 'done' | 'current' | 'next';

export interface ClientStep {
  key: 'booked' | 'interview' | 'build' | 'meeting' | 'options' | 'proposal';
  label: string;
  state: StepState;
  /** ISO time the step happened or is planned for, when there is one. */
  at: string | null;
}

export interface ClientOverview {
  client: {
    company: string;
    name: string;
    role: string | null;
    process: string | null;
    people: number | null;
    hoursPerWeek: number | null;
    hoursPerYear: number | null;
    startTiming: string | null;
  };
  steps: ClientStep[];
  meeting: { start: string; link: string | null } | null;
  demo: PortalClientDemo;
}

const iso = (d: Date | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

/** Pure: the client-facing steps from one intake and its demo. Exported for tests. */
export function stepsFor(i: Pick<EnterpriseIntake,
  'createdAt' | 'interviewed_at' | 'meeting_start' | 'options_email_sent_at' | 'proposal_sent_at' | 'signed_at'>,
demo: PortalClientDemo, now: Date): ClientStep[] {
  const interviewed = Boolean(i.interviewed_at);
  const meetingAt = i.meeting_start ? new Date(i.meeting_start) : null;
  const steps: ClientStep[] = [
    { key: 'booked', label: 'Demo pilot booked', state: 'done', at: iso(i.createdAt) },
    { key: 'interview', label: 'Your 10-minute AI interview', state: interviewed ? 'done' : 'current', at: iso(i.interviewed_at) },
    { key: 'build', label: 'Your Command Center and demo', state: demo.state === 'ready' ? 'done' : interviewed ? 'current' : 'next', at: null },
    { key: 'meeting', label: 'Your meeting with Business Development / Forward Deployed Engineer', state: meetingAt ? (meetingAt.getTime() <= now.getTime() ? 'done' : 'current') : 'next', at: iso(meetingAt) },
    { key: 'options', label: 'Pilot options for your team', state: i.options_email_sent_at ? 'done' : 'next', at: iso(i.options_email_sent_at) },
    { key: 'proposal', label: i.signed_at ? 'Pilot signed' : 'Your proposal', state: i.signed_at || i.proposal_sent_at ? 'done' : 'next', at: iso(i.signed_at || i.proposal_sent_at) },
  ];
  // A step can only be current once everything before it is done; anything later waits.
  let open = false;
  return steps.map((s) => {
    if (open && s.state === 'current') return { ...s, state: 'next' as StepState };
    if (s.state !== 'done') open = true;
    return s;
  });
}

export async function clientOverviewForOrg(orgId: string, now = new Date()): Promise<ClientOverview | null> {
  try {
    const i = await newestIntakeFor(orgId);
    if (!i) return null;
    const demo = await portalDemoFor(i, now);
    const perWeek = i.hours_per_week === null || i.hours_per_week === undefined ? null : Number(i.hours_per_week);
    return {
      client: {
        company: i.company || i.full_name,
        name: i.full_name,
        role: i.role || null,
        process: i.process || null,
        people: i.people_count ?? null,
        hoursPerWeek: perWeek,
        hoursPerYear: perWeek === null ? null : Math.round(perWeek * 52),
        startTiming: i.start_timing || null,
      },
      steps: stepsFor(i, demo, now),
      meeting: i.meeting_start ? { start: new Date(i.meeting_start).toISOString(), link: i.meeting_link || null } : null,
      demo,
    };
  } catch (err) {
    logPortalFailure('enterprise_portal_overview_failed', orgId, err);
    return null;
  }
}
