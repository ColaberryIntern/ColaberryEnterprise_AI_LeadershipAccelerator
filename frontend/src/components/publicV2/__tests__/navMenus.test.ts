/**
 * navMenus.test.ts -- the v6 header's Proof menu and the Government column of
 * "Who it's for" are BUILT FROM DATA, never kept by hand. Ali: categories
 * "where our capabilities keep building out ... let them grow". These hold
 * that: what the feed says is what the menu shows, a new value appears without
 * code, and a failed feed still leaves a working lead link.
 */
import {
  buildProofMega,
  buildWhoMega,
  facetTitle,
  GovCatalog,
  govServicesWithCases,
  Mega,
  publishedTotal,
  SERVICES_MEGA,
} from '../navMenus';

/* Shape of /api/public/case-study-taxonomy on 2026-11-16 (counts are the live ones). */
const taxonomy = (extra: Record<string, unknown> = {}) => ({
  facets: {
    capabilities: [],
    stack: [],
    programs: [],
    builtBy: [{ slug: 'learner', count: 5 }, { slug: 'colaberry_team', count: 15 }, { slug: 'intern', count: 1 }],
    industries: [
      { slug: 'transportation', label: 'transportation', count: 2 },
      { slug: 'education', label: 'education', count: 10 },
      { slug: 'career-services-and-technical-hiring', label: 'career-services-and-technical-hiring', count: 1 },
      { slug: 'public-sector', label: 'public-sector', count: 1 },
      { slug: 'staffing', label: 'staffing', count: 1 },
      { slug: 'workforce-development', label: 'workforce-development', count: 1 },
      { slug: 'data-infrastructure-operations', label: 'data-infrastructure-operations', count: 1 },
    ],
    verificationClasses: [{ slug: 'repository_verified', count: 18 }],
    ...extra,
  },
}) as unknown as NonNullable<Parameters<typeof buildProofMega>[0]>;

const catalog: GovCatalog = {
  families: ['AI', 'Consulting', 'Data', 'Empty'],
  services: [
    { slug: 'agents', name: 'AI Agents & Managed AI Workforce', family: 'AI' },
    { slug: 'cv', name: 'Computer Vision & Industrial AI', family: 'AI' },
    { slug: 'assess', name: 'AI Opportunity & Readiness Assessment', family: 'Consulting' },
    { slug: 'geo', name: 'Geospatial & Remote Sensing Analytics', family: 'Data', caseStudies: 0 },
  ],
};

const col = (m: Mega, title: string) => m.columns.find((c) => c.title === title);
const allHrefs = (m: Mega): string[] => [m.lead.href, ...m.columns.flatMap((c) => c.links.map((l) => l.href))];

describe('facetTitle', () => {
  it('title-cases stored slugs, keeping short joining words lower-case', () => {
    expect(facetTitle('career-services-and-technical-hiring')).toBe('Career Services and Technical Hiring');
    expect(facetTitle('education')).toBe('Education');
  });
});

describe('Proof menu', () => {
  it("keeps Aleem's columns: by industry, by who built it, more proof", () => {
    expect(buildProofMega(taxonomy()).columns.map((c) => c.title)).toEqual(['By industry', 'By who built it', 'More proof']);
  });

  it('lists every published industry with its count, largest first, each landing on /proof filtered', () => {
    const industry = col(buildProofMega(taxonomy()), 'By industry')!;
    expect(industry.links.map((l) => l.label)).toEqual([
      'Education', 'Transportation', 'Career Services and Technical Hiring', 'Data Infrastructure Operations',
      'Public Sector', 'Staffing', 'Workforce Development',
    ]);
    expect(industry.links[0]).toEqual({ label: 'Education', href: '/proof?industry=education', count: 10 });
  });

  it('lists who built the records, counted, with the filter param /proof actually reads (built_by)', () => {
    const built = col(buildProofMega(taxonomy()), 'By who built it')!;
    expect(built.links).toEqual([
      { label: 'Colaberry team', href: '/proof?built_by=colaberry_team', count: 15 },
      { label: 'Learner', href: '/proof?built_by=learner', count: 5 },
      { label: 'Intern', href: '/proof?built_by=intern', count: 1 },
    ]);
  });

  it('grows on its own: a new industry in the feed appears with no code change', () => {
    const t = taxonomy();
    (t.facets.industries as unknown as unknown[]).push({ slug: 'healthcare', label: 'healthcare', count: 3 });
    expect(col(buildProofMega(t), 'By industry')!.links.map((l) => l.label)).toContain('Healthcare');
  });

  it('drops an industry whose count falls to zero, so no link filters to nothing', () => {
    const t = taxonomy();
    (t.facets.industries as unknown as { count: number }[])[0].count = 0;
    expect(col(buildProofMega(t), 'By industry')!.links.map((l) => l.label)).not.toContain('Transportation');
  });

  it('counts the TRUE published total in the lead, not the sum of industries (18, not 17)', () => {
    const t = taxonomy();
    expect(publishedTotal(t)).toBe(18);
    expect(buildProofMega(t).lead).toMatchObject({ title: '18 published case studies', href: '/proof' });
  });

  it('adds a department column only once records carry a department, with real counted links', () => {
    expect(col(buildProofMega(taxonomy()), 'By department')).toBeUndefined();
    const m = buildProofMega(taxonomy({ departments: [{ slug: 'finance', label: 'finance', count: 4 }] }));
    expect(m.columns.map((c) => c.title)).toEqual(['By industry', 'By department', 'By who built it', 'More proof']);
    expect(col(m, 'By department')!.links).toEqual([{ label: 'Finance', href: '/proof?department=finance', count: 4 }]);
  });

  it('caps a long column so the menu never needs scrolling, then says how many more', () => {
    expect(buildProofMega(taxonomy()).cap).toBe(8);
  });

  it('degrades to the lead and "More proof" when the feed failed, never an empty column', () => {
    const m = buildProofMega(null);
    expect(m.lead).toMatchObject({ title: 'Published case studies', href: '/proof' });
    expect(m.columns.map((c) => c.title)).toEqual(['More proof']);
    expect(m.columns.every((c) => c.links.length > 0)).toBe(true);
  });
});

describe('Who it is for menu', () => {
  it('lists the four audience pages in Aleem\'s order and the government sections', () => {
    const m = buildWhoMega(catalog);
    expect(col(m, 'Who it is for')!.links.map((l) => l.href)).toEqual(['/enterprise', '/higher-education', '/workforce', '/ecosystem']);
    expect(col(m, 'Government')!.links.map((l) => l.href)).toEqual([
      '/government/#gv-services', '/government/#gv-naics', '/government/#gv-process', '/demo-pilot',
    ]);
  });

  it('counts the catalog: the lead names every service, the badge only those with a case study', () => {
    const m = buildWhoMega(catalog);
    expect(m.lead).toMatchObject({ title: '4 government services', href: '/government/' });
    expect(govServicesWithCases(catalog)).toBe(3);
    expect(col(m, 'Government')!.links[0]).toMatchObject({ label: 'Services with case studies', count: 3 });
  });

  it('grows on its own: a new service changes the counts with no code change', () => {
    const grown: GovCatalog = { ...catalog, services: [...catalog.services, { slug: 'h', name: 'Clinical AI', family: 'Health' }] };
    expect(buildWhoMega(grown).lead.title).toBe('5 government services');
  });

  it('degrades to uncounted links when the catalog failed', () => {
    const m = buildWhoMega(null);
    expect(m.lead.title).toBe('Government services');
    expect(col(m, 'Government')!.links[0].count).toBeUndefined();
  });
});

describe('every menu link is a live path', () => {
  it('no menu carries a flat .html file name from the design kit', () => {
    [SERVICES_MEGA, buildProofMega(taxonomy()), buildWhoMega(catalog)].forEach((m) => {
      allHrefs(m).forEach((h) => {
        expect(h.startsWith('/')).toBe(true);
        expect(h).not.toMatch(/\.html/);
      });
    });
  });
});
