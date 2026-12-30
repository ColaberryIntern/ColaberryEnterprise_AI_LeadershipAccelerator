import { useEffect, useState } from 'react';
import { departmentLabel } from '../../services/caseStudyDepartments';
import { fetchCaseStudyTaxonomy } from '../../services/caseStudyApi';
import { BUILT_BY_LABELS } from '../../config/caseStudySurfaces';
import { readySegments } from '../../config/v2Segments';
import type { PublicCaseStudyTaxonomyResponse } from '../../services/caseStudyPublicTypes';

/**
 * The header's three wide menus (Services, Who it's for, Proof) as data, in the shape of
 * Aleem's `mega(columns, lead, quick, cap)` (kit tools/components.py). MegaMenu.tsx draws them.
 *
 * Services is fixed copy. Proof and the Government column of Who it's for are BUILT FROM LIVE
 * DATA, as Ali asked on 2026-11-16 ("categories where our capabilities keep building out ...
 * let them grow") and as Aleem's header builds them from the records:
 *   - Proof reads /api/public/case-study-taxonomy (counted from published records only).
 *   - Government reads /api/public/services?audience=gov (the catalog admins edit).
 * A new industry or builder type appears in the menu the day its first record goes live.
 *
 * Every builder accepts `null` (not loaded yet, or the request failed) and still returns a
 * usable menu: the lead panel always links to the whole section, and a column with nothing to
 * list is dropped rather than drawn empty.
 */

export interface MegaLink {
  readonly label: string;
  readonly href: string;
  /** Shown as a small badge in place of the arrow. */
  readonly count?: number;
  /** One line under the label. */
  readonly description?: string;
}

export interface MegaColumn {
  readonly icon: string;
  readonly title: string;
  readonly links: readonly MegaLink[];
}

/** The tinted panel on the left that says what the menu is and links to all of it. */
export interface MegaLead {
  readonly icon: string;
  readonly title: string;
  readonly text: string;
  readonly linkLabel: string;
  readonly href: string;
}

export interface Mega {
  readonly lead: MegaLead;
  readonly columns: readonly MegaColumn[];
  /** Show at most this many links per column, then "N more" pointing at the lead link. */
  readonly cap?: number;
}

/** The government catalog as /api/public/services returns it (the fields used here). */
export interface GovCatalog {
  readonly families: readonly string[];
  readonly services: readonly {
    readonly slug: string;
    readonly name: string;
    readonly family: string;
    /** Documented case studies. The page's grid shows only services with one. */
    readonly caseStudies?: number;
  }[];
}

/* Facet labels are stored lower-case slugs ("career-services-and-technical-hiring").
   Title-case for the menu; short joining words stay lower-case. */
const MINOR = new Set(['and', 'of', 'the', 'for', 'in', 'on', 'to', 'a']);
export const facetTitle = (raw: string): string =>
  raw
    .replace(/[-_]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((w, i) => (i > 0 && MINOR.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');

type Facet = { readonly slug: string; readonly label?: string; readonly count: number };
export type TaxonomyLike = {
  readonly facets: PublicCaseStudyTaxonomyResponse['facets'] & { readonly departments?: readonly Facet[] };
};

/** Every published record carries exactly one verification class, so this is the
 *  true published total. Summing industries undercounts: a record with no
 *  industry sits in no industry bucket (18 published, 17 with one, 2026-11-16). */
export const publishedTotal = (t: TaxonomyLike): number =>
  t.facets.verificationClasses.reduce((sum, v) => sum + v.count, 0);

const counted = (list: readonly Facet[] | undefined): Facet[] =>
  [...(list ?? [])].filter((f) => f.count > 0).sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));

const facetLinks = (param: string, list: readonly Facet[], label: (f: Facet) => string): MegaLink[] =>
  counted(list).map((f) => ({ label: label(f), href: `/proof?${param}=${encodeURIComponent(f.slug)}`, count: f.count }));

/** Drop columns with nothing to list: a failed feed degrades to a shorter menu, never an empty column. */
const nonEmpty = (cols: readonly MegaColumn[]): MegaColumn[] => cols.filter((c) => c.links.length > 0);

export const SERVICES_MEGA: Mega = {
  lead: {
    icon: 'i-layers',
    title: 'Build. Guide. Train.',
    text: 'Three ways to work with us. All three use Claude Code.',
    linkLabel: 'Compare the three side by side',
    href: '/services',
  },
  columns: [
    {
      icon: 'i-layers',
      title: 'Services',
      links: [
        { label: 'Build', href: '/services/build', description: 'A custom application, designed for your business.' },
        { label: 'Guide', href: '/services/guide', description: 'Your team automates your workflows. We guide every step.' },
        { label: 'Train', href: '/services/train', description: 'Turn your people into Forward Deployed Engineers.' },
      ],
    },
    {
      icon: 'i-route',
      title: 'How we work',
      links: [
        { label: 'How it works', href: '/how-it-works', description: 'Three steps, no big-bang project.' },
        { label: 'The demo pilot', href: '/demo-pilot', description: 'See AI run on one of your processes.' },
        { label: 'Company workspace', href: '/free-workspace', description: 'A working account, not a slide deck.' },
      ],
    },
  ],
};

/**
 * Proof: Aleem's columns (by industry, by who built it, more proof). A "By department"
 * column joins them only once case studies carry a department (W10), so Ali's ask to break
 * proof down by department grows in without a placeholder column of non-links.
 */
export function buildProofMega(taxonomy: TaxonomyLike | null): Mega {
  const f = taxonomy?.facets;
  const total = taxonomy ? publishedTotal(taxonomy) : 0;
  return {
    lead: {
      icon: 'i-shield',
      title: total > 0 ? `${total} published case studies` : 'Published case studies',
      text: 'Each one says what was built, who built it and how it was checked.',
      linkLabel: 'Browse all case studies',
      href: '/proof',
    },
    columns: nonEmpty([
      { icon: 'i-office', title: 'By industry', links: facetLinks('industry', f?.industries ?? [], (x) => facetTitle(x.label || x.slug)) },
      { icon: 'i-grid', title: 'By department', links: facetLinks('department', f?.departments ?? [], (x) => departmentLabel(x.slug)) },
      {
        icon: 'i-team',
        title: 'By who built it',
        links: facetLinks('built_by', f?.builtBy ?? [], (x) => BUILT_BY_LABELS[x.slug as keyof typeof BUILT_BY_LABELS] ?? facetTitle(x.slug)),
      },
      {
        icon: 'i-badge',
        title: 'More proof',
        links: [
          { label: 'Trust Before Intelligence, the book', href: '/book' },
          { label: 'How a demo pilot proves it', href: '/how-it-works' },
          { label: 'What we collect and keep', href: '/privacy' },
        ],
      },
    ]),
    cap: 8,
  };
}

/** Aleem's order for the audience pages; only segments App.tsx actually routes are listed. */
const WHO_ORDER = ['enterprise', 'higher-education', 'workforce', 'ecosystem'];

/** Services the government page's filtered grid shows: those with a documented case study.
 *  A count the API omits is treated as documented (the same rule the page applies). */
export const govServicesWithCases = (c: GovCatalog): number => c.services.filter((s) => s.caseStudies !== 0).length;

export function buildWhoMega(catalog: GovCatalog | null): Mega {
  const segments = readySegments();
  const who = WHO_ORDER.map((slug) => segments.find((s) => s.slug === slug)).filter((s): s is NonNullable<typeof s> => !!s);
  const cased = catalog ? govServicesWithCases(catalog) : undefined;
  return {
    lead: {
      icon: 'i-bank',
      title: catalog && catalog.services.length > 0 ? `${catalog.services.length} government services` : 'Government services',
      text: 'Each one registered under its NAICS codes and linked to documented work.',
      linkLabel: 'See the full catalog',
      href: '/government/',
    },
    columns: [
      { icon: 'i-office', title: 'Who it is for', links: who.map((s) => ({ label: s.name, href: `/${s.slug}` })) },
      {
        icon: 'i-bank',
        title: 'Government',
        links: [
          { label: 'Services with case studies', href: '/government/#gv-services', ...(cased ? { count: cased } : {}) },
          { label: 'Look us up by NAICS code', href: '/government/#gv-naics' },
          { label: 'How to buy from us', href: '/government/#gv-process' },
          { label: 'Send a solicitation', href: '/demo-pilot' },
        ],
      },
    ],
  };
}

const isGovCatalog = (x: unknown): x is GovCatalog =>
  !!x &&
  Array.isArray((x as GovCatalog).families) &&
  Array.isArray((x as GovCatalog).services) &&
  (x as GovCatalog).services.every((s) => typeof s?.name === 'string' && typeof s?.family === 'string');

async function fetchGovCatalog(signal: AbortSignal): Promise<GovCatalog | null> {
  const origin = process.env.REACT_APP_API_URL || '';
  const res = await fetch(`${origin}/api/public/services?audience=gov`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) return null;
  const body: unknown = await res.json();
  return isGovCatalog(body) ? body : null;
}

/**
 * Loads both feeds once, when the header mounts. Each is independent: one failing leaves the
 * other menu complete. A failure is not surfaced: the menus degrade to their lead links, which
 * is the right outcome for a navigation aid, and the pages behind them report their own errors.
 */
export function useNavMenus(): { services: Mega; who: Mega; proof: Mega } {
  const [taxonomy, setTaxonomy] = useState<TaxonomyLike | null>(null);
  const [catalog, setCatalog] = useState<GovCatalog | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchCaseStudyTaxonomy({ signal: ctrl.signal })
      .then((t) => { if (!ctrl.signal.aborted) setTaxonomy(t); })
      .catch(() => undefined);
    fetchGovCatalog(ctrl.signal)
      .then((c) => { if (!ctrl.signal.aborted && c) setCatalog(c); })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, []);

  return { services: SERVICES_MEGA, who: buildWhoMega(catalog), proof: buildProofMega(taxonomy) };
}
