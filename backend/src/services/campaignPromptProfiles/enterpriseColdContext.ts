/**
 * Live inputs for an enterprise cold email (2026-12-07, session CC-20261125-k4vd): every subject
 * already sent to this person in the series, and the case studies published on the Enterprise
 * site right now. Read at send time, so a newly published story is used without a code change.
 *
 * Failure: each read fails on its own to an empty list (logged); the email is still written,
 * just without that input. Timeouts are the database pool's.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { ENTERPRISE_COLD } from './enterpriseColdProfile';
import { chooseCaseStudies, resolveIndustry } from './enterpriseColdIndustry';
import type { CaseStudyCard, EnterpriseColdInputs } from './enterpriseColdIndustry';

export const STORY_BASE_URL = 'https://enterprise.colaberry.ai/stories/';

export const SERIES_SUBJECTS_SQL = `
SELECT se.subject FROM scheduled_emails se JOIN campaigns c ON c.id = se.campaign_id
 WHERE se.lead_id = :leadId AND se.status = 'sent' AND se.channel = 'email'
   AND c.settings->>'prompt_profile' = :profile
 ORDER BY COALESCE(se.sent_at, se.scheduled_for) ASC LIMIT 40`;

/** Subjects sent to OTHER people under this profile in the last 24 hours (2026-12-07: six
 *  people got one of three identical subjects on the first morning). Distinct, newest first. */
export const OTHERS_SUBJECTS_SQL = `
SELECT se.subject FROM scheduled_emails se JOIN campaigns c ON c.id = se.campaign_id
 WHERE se.lead_id <> :leadId AND se.status = 'sent' AND se.channel = 'email'
   AND se.sent_at > NOW() - INTERVAL '24 hours'
   AND c.settings->>'prompt_profile' = :profile
 GROUP BY se.subject ORDER BY MAX(se.sent_at) DESC LIMIT 60`;

/** Published, public, enterprise-surface stories with their approved title and summary. */
export const PUBLISHED_STORIES_SQL = `
SELECT c.slug, COALESCE(p.surface_title_override, s.content->'identity'->>'title', c.title) AS title,
       COALESCE(p.surface_summary_override, s.content->'identity'->>'summary', c.canonical_summary, '') AS summary,
       COALESCE(c.industry, '') AS industry
  FROM case_study_publications p
  JOIN case_studies c ON c.id = p.case_study_id
  LEFT JOIN case_study_snapshots s ON s.id = p.published_snapshot_id
 WHERE p.surface_key = 'enterprise' AND p.status = 'published'
   AND c.visibility = 'public' AND c.archived_at IS NULL
 ORDER BY p.featured DESC, p.featured_rank ASC NULLS LAST, p.published_at DESC NULLS LAST
 LIMIT 60`;

function warn(event: string, err: any): void {
  process.stdout.write(`${JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'enterprise-cold', event, outcome: 'failure', error_class: err?.name || 'DatabaseError', context: { message: String(err?.message || '').slice(0, 200) } })}\n`);
}

export async function loadSeriesSubjects(leadId: number): Promise<string[]> {
  try {
    const rows = await sequelize.query<{ subject: string }>(SERIES_SUBJECTS_SQL, { replacements: { leadId, profile: ENTERPRISE_COLD }, type: QueryTypes.SELECT });
    return rows.map((r) => r.subject).filter(Boolean);
  } catch (err) {
    warn('enterprise_cold_subjects_unavailable', err);
    return [];
  }
}

export async function loadOthersSubjects(leadId: number): Promise<string[]> {
  try {
    const rows = await sequelize.query<{ subject: string }>(OTHERS_SUBJECTS_SQL, { replacements: { leadId, profile: ENTERPRISE_COLD }, type: QueryTypes.SELECT });
    return rows.map((r) => r.subject).filter(Boolean);
  } catch (err) {
    warn('enterprise_cold_others_subjects_unavailable', err);
    return [];
  }
}

export async function loadPublishedStories(): Promise<CaseStudyCard[]> {
  try {
    const rows = await sequelize.query<{ slug: string; title: string; summary: string; industry: string }>(PUBLISHED_STORIES_SQL, { type: QueryTypes.SELECT });
    const seen = new Set<string>();
    return rows.filter((r) => !seen.has(r.slug) && seen.add(r.slug)).map((r) => ({ ...r, url: `${STORY_BASE_URL}${r.slug}` }));
  } catch (err) {
    warn('enterprise_cold_stories_unavailable', err);
    return [];
  }
}

/** Everything the profile adds for one email: never throws (each read degrades to empty). */
export async function loadEnterpriseColdInputs(leadId: number, industry: string, playbook: unknown): Promise<EnterpriseColdInputs> {
  const [seriesSubjects, othersSubjects, stories] = await Promise.all([loadSeriesSubjects(leadId), loadOthersSubjects(leadId), loadPublishedStories()]);
  const resolved = resolveIndustry(industry, playbook);
  return { seriesSubjects, othersSubjects, industry: resolved, caseStudies: chooseCaseStudies(stories, resolved, String(leadId)) };
}
