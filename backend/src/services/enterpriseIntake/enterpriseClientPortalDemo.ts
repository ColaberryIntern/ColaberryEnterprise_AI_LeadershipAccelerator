/**
 * enterpriseClientPortalDemo - the client's own view of their demo (W40; Command Center admin-only since 2026-12-11,
 * except where client_sees_command_center is on for that client, 2026-12-29).
 *
 * Shown on /portal/company to the signed-in owner or manager of the business account that W38
 * linked to their intake. The org comes from the authenticated session (requireOrgManager), never
 * from a parameter, so one client can never ask for another's links.
 *
 * WORDS. `clientDemoView` speaks to us (admin): reasons, retries, "not tried again automatically".
 * The client is told only where it stands, in four states, and never why a build was refused.
 *
 * LINKS. Signed, 12 hours, minted on this read and never stored, exactly as the admin page does.
 * When one company has several intakes, the newest one is shown.
 *
 * FAILURE. Never throws: a lookup failure answers `unavailable`, the same thing a client sees when
 * a build did not finish, and is logged with its class.
 */
import EnterpriseIntake from '../../models/EnterpriseIntake';
import { clientDemoView } from './enterpriseIntakeDemo';

export interface PortalClientDemo {
  state: 'none' | 'waiting' | 'building' | 'ready' | 'unavailable';
  message: string;
  commandCenterUrl: string | null;
  demoUrl: string | null;
  /**
   * The narrated walkthrough, when this project has one (2026-12-14). The client's card shows a
   * Watch button beside Open only when this is set: a Watch button with nowhere to go is a worse
   * answer than no Watch button, which is the same rule the Command Center link follows.
   */
  videoUrl: string | null;
  linkExpiresAt: string | null;
}

const say = (state: PortalClientDemo['state'], message: string): PortalClientDemo =>
  ({ state, message, commandCenterUrl: null, demoUrl: null, videoUrl: null, linkExpiresAt: null });

// 2026-12-11 (Ali, on the client emails: "No command center talk - just demo"; then "go with your
// recommendation" for the site): the client sees ONE thing, their demo, a presentation of how the
// finished product will look and work. The Command Center link stays on the admin page, so
// commandCenterUrl is null here, and "ready" needs a demo, the same rule as the ready email.
// 2026-12-29 (Ali): one exception, per client. A client whose build is tracked in the Command Center
// sees it when client_sees_command_center is true on their intake. It is false for every other client.
export const PORTAL_WORDS = {
  waiting: 'Your demo is built after your AI interview.',
  building: 'We are building your demo now. This page will show it when it is ready.',
  ready: 'Your demo is ready: a presentation of how your finished product will look and work.',
  unavailable: 'Your demo is being prepared. We will be in touch.',
} as const;

/** One intake's demo, in client words. Throws on a lookup failure; callers decide what to show. */
export async function portalDemoFor(intake: EnterpriseIntake, now = new Date()): Promise<PortalClientDemo> {
  const v = await clientDemoView(intake, now);
  switch (v.state) {
    case 'ready':
      if (!v.demoUrl) return say('building', PORTAL_WORDS.building);
      // The client's "Open my demo" opens the product demo, the presentation of what they are
      // getting, when the build made one (2026-12-11); otherwise the operating demo, as before.
      return {
        state: 'ready',
        message: PORTAL_WORDS.ready,
        commandCenterUrl: intake.client_sees_command_center === true ? v.commandCenterUrl : null,
        demoUrl: v.productDemoUrl ?? v.demoUrl,
        videoUrl: v.walkthroughVideoUrl,
        linkExpiresAt: v.linkExpiresAt,
      };
    case 'no_interview':
      return say('waiting', PORTAL_WORDS.waiting);
    case 'waiting':
    case 'planning':
    case 'building':
      return say('building', PORTAL_WORDS.building);
    default:
      return say('unavailable', PORTAL_WORDS.unavailable);
  }
}

/** The newest intake linked to this org, or null. */
export function newestIntakeFor(orgId: string): Promise<EnterpriseIntake | null> {
  return EnterpriseIntake.findOne({ where: { org_id: orgId }, order: [['created_at', 'DESC']] });
}

export function logPortalFailure(event: string, orgId: string, err: unknown): void {
  const e = err as Error;
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'enterprise-intake', event,
    outcome: 'failure', error_class: e?.name || 'UnknownError', context: { org_id: orgId, message: String(e?.message || err).slice(0, 300) },
  }));
}

export async function clientDemoForOrg(orgId: string, now = new Date()): Promise<PortalClientDemo> {
  try {
    const intake = await newestIntakeFor(orgId);
    if (!intake) return say('none', '');
    return await portalDemoFor(intake, now);
  } catch (err) {
    logPortalFailure('enterprise_portal_demo_failed', orgId, err);
    return say('unavailable', PORTAL_WORDS.unavailable);
  }
}
