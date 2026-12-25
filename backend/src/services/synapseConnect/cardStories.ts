import { getCaseStudySurfaceProfile, isCandidatePubliclyVisible, normalizeFacetSlug } from '../caseStudy/caseStudyFilterService';
import { projectPublicSummary } from '../caseStudy/caseStudyPublicProjection';
import { OUTSIDE_SOURCE_TYPES } from '../caseStudy/caseStudySourceKind';
import type { PublishedCaseStudyRecord } from '../caseStudy/caseStudyPublicStore';
import type { CaseStudySurfaceKey } from '../../types/caseStudy';

/**
 * The "See what we've built" stories on Ali's card (SC2.1a). Read through the same public path as
 * enterprise.colaberry.ai/stories, never a second one:
 *   1. loadSurfacePublications('enterprise'): every publication row on the Enterprise surface, hydrated through its
 *      approved snapshot pin.
 *   2. isCandidatePubliclyVisible: published, approved snapshot, not archived, this surface. The rule that keeps drafts
 *      off the internet, run in code.
 *   3. Outside case studies (source_type external_document | external_drive: documents someone else wrote about
 *      themselves) are removed even if published, because the card is Ali vouching in person and those claims are not
 *      ours.
 *   4. projectPublicSummary: the consent-resolved text, so an anonymized organization shows its descriptor and a named
 *      one without naming consent shows nothing.
 * Newest first, at most MAX_CARD_STORIES. An empty list means the panel hides its list.
 *
 * Failure: a read error propagates; the route turns it into a generic 500 and the panel keeps its "Browse all stories"
 * link. No retry (a public GET is cheap to repeat).
 */
export const STORY_SURFACE: CaseStudySurfaceKey = 'enterprise';
export const MAX_CARD_STORIES = 6;

export interface CardStory {
  slug: string;
  title: string;
  standfirst: string | null;
  organization_label: string | null;
  industry: string | null;
  url: string;
}

export interface StoryDeps {
  loadPublished?: (surface: CaseStudySurfaceKey) => Promise<PublishedCaseStudyRecord[]>;
  /** Of the given slugs, the ones whose case study came from an outside document. */
  outsideSlugs?: (slugs: string[]) => Promise<Set<string>>;
}

async function defaultLoadPublished(surface: CaseStudySurfaceKey): Promise<PublishedCaseStudyRecord[]> {
  const store = await import('../caseStudy/caseStudyPublicStore');
  return store.loadSurfacePublications(surface);
}

async function defaultOutsideSlugs(slugs: string[]): Promise<Set<string>> {
  if (slugs.length === 0) return new Set();
  const { default: CaseStudy } = await import('../../models/CaseStudy');
  const rows = await CaseStudy.findAll({
    where: { slug: slugs, source_type: [...OUTSIDE_SOURCE_TYPES] },
    attributes: ['slug'],
  });
  return new Set(rows.map((r) => String(r.slug)));
}

const time = (iso: string | null | undefined): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
};

export async function listCardStories(industry: string | null, deps: StoryDeps = {}): Promise<CardStory[]> {
  const load = deps.loadPublished ?? defaultLoadPublished;
  const outside = deps.outsideSlugs ?? defaultOutsideSlugs;
  const profile = getCaseStudySurfaceProfile(STORY_SURFACE);
  const wanted = industry ? normalizeFacetSlug(industry) : '';

  const visible = (await load(STORY_SURFACE))
    .filter((r) => isCandidatePubliclyVisible(r.candidate, STORY_SURFACE))
    .filter((r) => !wanted || r.candidate.industry === wanted);
  const excluded = await outside(visible.map((r) => r.candidate.slug));

  return visible
    .filter((r) => !excluded.has(r.candidate.slug))
    .sort((a, b) => time(b.candidate.publishedAt) - time(a.candidate.publishedAt))
    .slice(0, MAX_CARD_STORIES)
    .map((r) => {
      const s = projectPublicSummary({
        surfaceKey: STORY_SURFACE, slug: r.candidate.slug, content: r.content, publication: r.publication,
        canonicalBaseUrl: profile.publicBaseUrl ?? '',
      });
      return {
        slug: s.slug,
        title: s.title,
        standfirst: s.standfirst,
        organization_label: s.organizationLabel,
        industry: s.industry,
        url: `${profile.publicBaseUrl}${profile.detailPathPrefix}/${encodeURIComponent(s.slug)}`,
      };
    })
    .filter((s) => s.title.length > 0);
}
