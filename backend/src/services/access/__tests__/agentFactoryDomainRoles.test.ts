/**
 * AF2.3 — the five Agent Factory domain roles reach their own department and nothing else.
 *
 * ## What these roles are for
 *
 * An intern owns exactly ONE department and must be able to read AND update it. Before this, the
 * narrowest role reaching `campaigns`, `system` or `war_room` was `admin` — 13 of the 14 sections —
 * so scoping an intern to their own department could not be expressed, and the quick path was to
 * hand out Admin and call it scoped. The ticket named that trap explicitly.
 *
 * ## Why the assertions are written this way
 *
 * Each role is checked against EVERY section, not against a hand-picked few. A test that asserts
 * "marketing reaches campaigns" and stops cannot fail when marketing silently also reaches
 * `system`, which is the only failure anybody cares about. So the shape is: for every role, the
 * set of sections it reaches is compared to the set it should reach, exactly.
 *
 * `roleCanAccessSection` is the authoritative check — the same function the gate calls — rather
 * than reading `MGMT_ROLE_DEFS[role].sections` directly, which would just be re-reading the
 * fixture through a different name.
 */
import {
  ALL_SECTIONS, MGMT_ROLE_DEFS, MGMT_ROLES, roleCanAccessSection, sectionsForRole,
  type MgmtRole, type SectionKey,
} from '../mgmtRoles';
import { pathToSection } from '../../../middlewares/mgmtSectionGate';

/** The five new roles and the exact sections each is supposed to reach. Hand-written on purpose. */
const DOMAIN_ROLES: ReadonlyArray<readonly [MgmtRole, SectionKey[], string]> = [
  ['marketing', ['dashboard', 'campaigns', 'brands'], 'Sarbjit - campaigns AND brands; brands is listed so the 16 Oct section split did not quietly take it away'],
  ['platform', ['dashboard', 'system'], 'Quincy — tickets, reports, settings, events, automation'],
  ['executive', ['dashboard', 'trust', 'war_room'], 'the executive surfaces'],
  ['lead_intake', ['dashboard', 'lead_ingestion'], 'Kalkidan — intake WITHOUT the internship queue'],
  ['internship_review', ['dashboard', 'internship'], 'Tashima - the queue WITHOUT lead intake'],
  ['product_experience', ['dashboard', 'brands'], 'Mihret - the websites, and NOT the campaign tooling around them'],
];

describe('AF2.3 Agent Factory domain roles', () => {
  it.each(DOMAIN_ROLES)('%s reaches exactly its own sections and no others', (role, expected) => {
    const reached = ALL_SECTIONS.filter((s) => roleCanAccessSection(role, s));
    expect([...reached].sort()).toEqual([...expected].sort());
  });

  it.each(DOMAIN_ROLES)('%s is a strict subset of admin', (role) => {
    // Every one of these exists to be NARROWER than admin. If one ever reaches something admin
    // does not, it has stopped being a scoped role and nobody would notice from its name.
    const adminSections = new Set(sectionsForRole('admin'));
    const extra = sectionsForRole(role).filter((s) => !adminSections.has(s));
    expect(extra).toEqual([]);
  });

  it('each domain role is strictly narrower than admin, not equal to it', () => {
    for (const [role] of DOMAIN_ROLES) {
      expect(sectionsForRole(role).length).toBeLessThan(sectionsForRole('admin').length);
    }
  });
});

describe('AF2.3 the admissions split actually separates the two interns', () => {
  // The whole point of adding two roles instead of narrowing one. If these two ever overlap
  // beyond the shared landing page, Kalkidan and Tashima are back to holding each other's domain.
  it('lead_intake does NOT reach the internship queue', () => {
    // The queue carries applicant resumes, phone numbers and interview transcripts.
    expect(roleCanAccessSection('lead_intake', 'internship')).toBe(false);
  });

  it('internship_review does NOT reach lead ingestion', () => {
    expect(roleCanAccessSection('internship_review', 'lead_ingestion')).toBe(false);
  });

  it('the two overlap on dashboard and nothing else', () => {
    const a = new Set(sectionsForRole('lead_intake'));
    const shared = sectionsForRole('internship_review').filter((s) => a.has(s));
    expect(shared).toEqual(['dashboard']);
  });

  it('the pre-existing admissions role is UNCHANGED', () => {
    // Dhee holds it and runs the internship end to end. Narrowing it would have been the obvious
    // fix and would have quietly taken a working surface from someone outside this change.
    expect([...sectionsForRole('admissions')].sort())
      .toEqual(['dashboard', 'internship', 'lead_ingestion']);
  });
});

describe('AF2.3 no existing role was widened', () => {
  /** The seven roles as they stood before AF2.3, transcribed from the definitions at the time. */
  const BEFORE: Record<string, SectionKey[]> = {
    owner: [...ALL_SECTIONS],
    admin: ALL_SECTIONS.filter((s) => s !== 'inbox_content'),
    // Gained 'orchestration_health' on 2026-11-24, and this is NOT a widening. Three read
    // endpoints (the health report, the latest snapshot, the monitoring agent list) were split
    // OUT of 'program' into their own key so the platform domain could reach them without
    // being handed curriculum's whole department. Adding the key here keeps curriculum's
    // EFFECTIVE reach byte-for-byte identical to what it was the day before; omitting it would
    // have silently taken the Health tab away from Swati Raman and Ruth Kumera. The test below
    // this table asserts that equivalence directly, rather than trusting this comment.
    curriculum: ['dashboard', 'program', 'orchestration_health'],
    revenue: ['dashboard', 'revenue', 'leads'],
    admissions: ['dashboard', 'lead_ingestion', 'internship'],
    support: ['students'],
    // Widened on purpose by CH1.1 (Communications Hub, Ali 2026-11-20): the organizer's job is that page.
    // It gained only the new key; nothing that existed when AF2.3 was written was added to it.
    //
    // Gained 'comms_hub_registrants' on 2026-12-01 (AF12.29), and like curriculum's
    // 'orchestration_health' above this is NOT a widening. The registrant list and its CSV were
    // split OUT of 'comms_hub' so that `communications` — the role AF12.27 created for Megan
    // Dimiyo-Mbenoun — could have the Hub without member contact details. Adding the key here
    // keeps Jackie Chalk's EFFECTIVE reach byte-for-byte identical; omitting it would have
    // silently taken the registrant list away from the one person whose job it is. The test
    // below asserts that equivalence directly rather than trusting this comment.
    community_organizer: ['dashboard', 'comms_hub', 'comms_hub_registrants'],
    mentor: ['dashboard', 'career_review'],
  };

  it.each(Object.keys(BEFORE))('%s grants exactly what it granted before', (role) => {
    // AF2.3's fourth acceptance criterion, asserted rather than left to `git diff` to prove.
    expect([...sectionsForRole(role)].sort()).toEqual([...BEFORE[role]].sort());
  });

  it('the 2026-11-24 orchestration-health split cost curriculum nothing', () => {
    // The claim in the table above, asserted at the gate rather than at the role definition.
    // A role's section list is only half the story: what matters is whether the identity still
    // reaches the PATHS it reached before. These three moved out of 'program' that day, so if
    // the compensating grant were ever dropped from the curriculum definition, this goes red
    // and names the surface Swati and Ruth just lost.
    const MOVED_PATHS = [
      '/api/admin/orchestration/health-report',
      '/api/admin/orchestration/health-snapshots/latest',
      '/api/admin/orchestration/monitoring/agents',
    ];
    for (const p of MOVED_PATHS) {
      const section = pathToSection(p);
      expect(section).toBe('orchestration_health');
      expect(roleCanAccessSection('curriculum', section as SectionKey)).toBe(true);
    }
    // And the department it was carved out of is untouched for them.
    expect(roleCanAccessSection('curriculum', 'program')).toBe(true);
  });

  it('the 2026-12-01 registrant split cost the community organizer nothing', () => {
    // Same shape as the orchestration-health test above, and for the same reason: a role's section
    // list is half the story, and what matters is whether the identity still reaches the surface.
    // Jackie reached the registrant list through 'comms_hub' before the split and must still reach
    // it through the new key. If the compensating grant were ever dropped from her definition this
    // goes red and names what she just lost.
    expect(roleCanAccessSection('community_organizer', 'comms_hub_registrants')).toBe(true);
    expect(roleCanAccessSection('community_organizer', 'comms_hub')).toBe(true);

    // And the role the split EXISTS for keeps the Hub and loses exactly the registrants. This is
    // the whole change, so it is asserted here as well as in the route's own test.
    expect(roleCanAccessSection('communications', 'comms_hub')).toBe(true);
    expect(roleCanAccessSection('communications', 'comms_hub_registrants')).toBe(false);
  });

  it('owner still sees everything and admin still lacks exactly inbox_content', () => {
    expect(sectionsForRole('owner').length).toBe(ALL_SECTIONS.length);
    const missing = ALL_SECTIONS.filter((s) => !roleCanAccessSection('admin', s));
    expect(missing).toEqual(['inbox_content']);
  });
});

describe('AF2.3 the role table stays coherent', () => {
  it('every declared role has a definition, a label and at least one section', () => {
    for (const role of MGMT_ROLES) {
      const def = MGMT_ROLE_DEFS[role];
      expect(def).toBeDefined();
      expect(def.role).toBe(role);
      expect(def.label.length).toBeGreaterThan(0);
      // A role with no sections is deny-everything, which is indistinguishable from a broken
      // account for whoever holds it.
      expect(def.sections.length).toBeGreaterThan(0);
    }
  });

  it('no definition references a section key that does not exist', () => {
    const known = new Set<string>(ALL_SECTIONS);
    for (const role of MGMT_ROLES) {
      const unknown = MGMT_ROLE_DEFS[role].sections.filter((s) => !known.has(s));
      expect(unknown).toEqual([]);
    }
  });

  it('every role name fits the VARCHAR(20) column it is stored in', () => {
    // `internship_review` is 17 and `community_organizer` is 19. A 21-character role would be
    // accepted by TypeScript, pass the CHECK constraint, and be truncated on write.
    for (const role of MGMT_ROLES) expect(role.length).toBeLessThanOrEqual(20);
  });

  it('unknown roles still get nothing', () => {
    expect(sectionsForRole('marketing_manager')).toEqual([]);
    expect(sectionsForRole(undefined)).toEqual([]);
    expect(roleCanAccessSection('Marketing', 'campaigns')).toBe(false); // case matters
  });
});
