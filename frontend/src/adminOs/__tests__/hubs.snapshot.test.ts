import { sectionForPath, UNIVERSAL_ADMIN_PATHS } from '../../components/Layout/adminNav';
import { isFullAdmin } from '../../components/Layout/fullAdminNav';
import { adminRouteVerdict } from '../../components/adminRouteVerdict';
import { visibleHubs, hubForPath, type Viewer } from '../hubs';
import identitiesFile from '../__fixtures__/accessIdentities.json';
import snapshot from '../__fixtures__/accessSnapshot.json';

/**
 * AN1.2 access parity. `accessSnapshot.json` was frozen ONCE from the base commit by
 * scripts/nav/freezeAccessSnapshot.js (never regenerated): for every identity in accessIdentities.json (which the
 * backend test accessIdentities.test.ts keeps equal to adminAllowedSections), the legacy sidebar entries it saw
 * and the route verdict for every admin path. This suite re-derives both from the code as it is now (the sidebar
 * entries through hubs.ts) and demands the same answer: nobody gains an entry or a page, nobody loses one.
 */

interface Identity { id: string; adminRole: string; mgmtRole: string | null; extras: string[]; hasPortalAccount: boolean;
  sections: string[]; isFullAdmin: boolean; isScopedRep: boolean }
interface Frozen { visible: Array<{ from: string; href: string | null }>; routes: Record<string, string> }

const identities = (identitiesFile as { identities: Identity[] }).identities;
const frozen = snapshot as unknown as { base: string; sections: Record<string, string | null>; identities: Record<string, Frozen> };
const paths = Object.keys(frozen.sections);
const viewerOf = (id: Identity): Viewer => ({
  canSection: (s) => id.sections.includes(s), isFullAdmin: id.isFullAdmin, hasPortalAccount: id.hasPortalAccount });

/** The design's 21 access profiles as (role, extras), names left out. 'legacy' is the legacy full admin. */
const DESIGN_PROFILES: ReadonlyArray<readonly [string, string]> = [
  ['owner', ''], ['admin', ''], ['legacy', ''], ['revenue', 'agents'], ['marketing', ''], ['marketing', 'agents'],
  ['lead_intake', 'agents,admissions_ops'], ['communications', 'agents'], ['community_organizer', ''], ['curriculum', ''],
  ['curriculum', 'agents'], ['gov_proposals', ''], ['internship_review', 'agents'], ['platform', 'agents,orchestration_health'],
  ['product_experience', 'agents'], ['recruiter', 'agents'], ['support', ''], ['support', 'dashboard'], ['mentor', ''],
  ['executive', ''], ['admissions', ''],
];

it('the snapshot and the identity fixture describe the same identities', () => {
  expect(Object.keys(frozen.identities)).toEqual(identities.map((i) => i.id));
  expect(frozen.base).toMatch(/^[0-9a-f]{40}$/);
});

it('contains every one of the design\'s 21 access profiles', () => {
  const ids = new Set(identities.map((i) => i.id));
  for (const [role, ex] of DESIGN_PROFILES) {
    const extras = ex ? ex.split(',').sort() : [];
    expect(ids.has(role === 'legacy' ? 'legacy:admin' : `mgmt:${role}${extras.length ? '+' + extras.join('+') : ''}`)).toBe(true);
  }
  expect(DESIGN_PROFILES).toHaveLength(21);
});

describe.each(identities.map((i) => [i.id, i] as const))('%s', (_id, id) => {
  const was = frozen.identities[id.id];

  it('sees exactly the same sidebar entries, opening the same places', () => {
    const now = visibleHubs(viewerOf(id)).flatMap((h) => h.tabs.map((t) => ({ from: t.old.from, href: t.href })));
    now.sort((a, b) => a.from.localeCompare(b.from));
    expect(now).toEqual(was.visible);
  });

  it('gets the same route verdict on every admin path', () => {
    const who = { canSection: (s: string) => id.sections.includes(s), adminRole: id.adminRole, mgmtRole: id.mgmtRole };
    expect(Object.fromEntries(paths.map((p) => [p, adminRouteVerdict(p, who)]))).toEqual(was.routes);
  });

  it('is a full admin exactly when the backend gate says so', () => {
    expect(isFullAdmin({ adminRole: id.adminRole, mgmtRole: id.mgmtRole, meLoaded: true })).toBe(id.isFullAdmin);
  });
});

describe('paths', () => {
  it('sectionForPath still answers as it did at the base commit', () => {
    expect(Object.fromEntries(paths.map((p) => [p, sectionForPath(p)]))).toEqual(frozen.sections);
  });

  it.each(paths.filter((p) => !UNIVERSAL_ADMIN_PATHS.includes(p) && p !== '/admin/not-a-page'))('%s belongs to a hub tab', (p) => {
    expect(hubForPath(p)).not.toBeNull();
  });

  it('leaves the account page and an unknown path outside every hub', () => {
    expect(hubForPath('/admin/change-password')).toBeNull();
    expect(hubForPath('/admin/not-a-page')).toBeNull();
    expect(hubForPath('/admin/leadsomething')).toBeNull();
  });

  it('puts :id detail paths in the live list or parent tab they belong to', () => {
    const at = (p: string) => { const r = hubForPath(p); return r && `${r.hub.key}/${r.tab.key}`; };
    expect(at('/admin/agents/sample-agent')).toBe('ai-workforce/agents');
    expect(at('/admin/internship/agent/sample-agent')).toBe('ai-workforce/agents');
    expect(at('/admin/internship/gov-contract/sample-contract')).toBe('gov/contracts');
    expect(at('/admin/internship')).toBe('interns/applications');
    expect(at('/admin/growth-journey/handoffs/sample-id')).toBe('marketing/growth-journey');
    expect(at('/admin/marketing/brands')).toBe('marketing/brands');
    expect(at('/admin/marketing/brand-engine')).toBe('marketing/brands');
    expect(at('/admin/orchestration-health')).toBe('system/orchestration-health');
    expect(at('/admin/lead-queue')).toBe('revenue/revenue');
  });
});

describe('full-admin tabs', () => {
  it('are hidden from every scoped identity and shown to every full admin', () => {
    for (const id of identities) {
      const labels = visibleHubs(viewerOf(id)).flatMap((h) => h.tabs.filter((t) => t.fullAdmin).map((t) => t.label));
      expect(labels).toEqual(id.isFullAdmin ? ['Outbound approvals', 'Voice Studio'] : []);
    }
  });
});
