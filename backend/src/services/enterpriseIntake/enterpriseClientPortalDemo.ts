/**
 * enterpriseClientPortalDemo - the client's own view of their Command Center and demo (W40).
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
  linkExpiresAt: string | null;
}

const say = (state: PortalClientDemo['state'], message: string): PortalClientDemo =>
  ({ state, message, commandCenterUrl: null, demoUrl: null, linkExpiresAt: null });

export const PORTAL_WORDS = {
  waiting: 'Your Command Center and demo are built after your AI interview.',
  building: 'We are building your Command Center and demo now. This page will show them when they are ready.',
  ready: 'Your Command Center and demo are ready.',
  unavailable: 'Your Command Center and demo are being prepared. We will be in touch.',
} as const;

export async function clientDemoForOrg(orgId: string, now = new Date()): Promise<PortalClientDemo> {
  try {
    const intake = await EnterpriseIntake.findOne({ where: { org_id: orgId }, order: [['created_at', 'DESC']] });
    if (!intake) return say('none', '');
    const v = await clientDemoView(intake, now);
    switch (v.state) {
      case 'ready':
        return { state: 'ready', message: PORTAL_WORDS.ready, commandCenterUrl: v.commandCenterUrl, demoUrl: v.demoUrl, linkExpiresAt: v.linkExpiresAt };
      case 'no_interview':
        return say('waiting', PORTAL_WORDS.waiting);
      case 'waiting':
      case 'planning':
      case 'building':
        return say('building', PORTAL_WORDS.building);
      default:
        return say('unavailable', PORTAL_WORDS.unavailable);
    }
  } catch (err) {
    const e = err as Error;
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'error', service: 'enterprise-intake', event: 'enterprise_portal_demo_failed',
      outcome: 'failure', error_class: e?.name || 'UnknownError', context: { org_id: orgId, message: String(e?.message || err).slice(0, 300) },
    }));
    return say('unavailable', PORTAL_WORDS.unavailable);
  }
}
