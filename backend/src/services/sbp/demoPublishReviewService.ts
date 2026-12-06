/**
 * demoPublishReviewService - assemble the pre-publish review for one project. READ ONLY.
 *
 * Writes nothing, publishes nothing, and adopts nothing. It answers one question for the person
 * about to make a demo link durable: what will this say in public, and how much of it is the
 * client's own wording?
 *
 * ## Where each half comes from
 *
 * The SPEC is read from `projects.demo_spec` when the demo is already stored, and otherwise from
 * the active `demo` build artifact. Both are needed: before the first publish there is no stored
 * spec (nothing has adopted it yet), and after a publish the stored one is what the public route
 * actually serves. Reading the artifact does NOT adopt it, so opening the review never changes
 * what is published.
 *
 * The CLIENT STATEMENTS come from the understanding record for this project. The join runs the
 * other way from `clientDemo.projectOf`: that looks a project up FROM an understanding, and here
 * only the project id is known. A record points at its project through `build_handoff.project_id`
 * or, on older rows, `scope.build.project_id`. Both are checked, because `flotationIntakeRoutes`
 * reads them as alternatives and a review that silently missed the older shape would report "no
 * statements" and look like a clean result.
 *
 * ## What a caller must not do with this
 *
 * `compared: false` means the comparison could not run, not that it passed. A caller that renders
 * "no overlaps" without distinguishing the two turns a missing check into a green light. The
 * contract in `publishReview.ts` carries the same warning next to the field.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import Project from '../../models/Project';
import { reviewDemoPublish, type ClientStatement, type PublishReview } from './demoSpec/publishReview';
import { DEMO_SPEC_ARTIFACT_PATH } from './platformDemoAdopt';

export class DemoPublishReviewError extends Error {
  constructor(public error_class: 'NotFoundError' | 'ForbiddenError', message: string) {
    super(message);
    this.name = error_class;
  }
}

export interface DemoPublishReviewResult extends PublishReview {
  project_id: string;
  /** Where the reviewed spec came from, so the reader knows whether it is live yet. */
  spec_source: 'stored' | 'build_artifact';
  /** True when this demo already has a durable public link. */
  published: boolean;
  /**
   * True when no understanding record could be found for this project at all, as opposed to one
   * found but carrying nothing long enough to compare. The two are different problems.
   */
  understanding_missing: boolean;
}

/** The shape the understanding record's items carry. Only the fields this module reads. */
interface UnderstandingItemRow {
  dimension?: unknown;
  value?: unknown;
  classification?: unknown;
  source_quote?: unknown;
}

/**
 * The understanding items for a project, or null when no record points at it.
 *
 * Raw SQL because the pointer lives inside JSONB and the model has no association for it. The
 * project id is bound, never interpolated.
 */
async function understandingItemsFor(projectId: string): Promise<UnderstandingItemRow[] | null> {
  const rows = await sequelize.query<{ items: unknown; title: string | null }>(
    `SELECT items, title
       FROM project_understandings
      WHERE build_handoff ->> 'project_id' = :projectId
         OR scope -> 'build' ->> 'project_id' = :projectId
      ORDER BY updated_at DESC
      LIMIT 1`,
    { replacements: { projectId }, type: QueryTypes.SELECT },
  );
  const row = rows[0];
  if (!row) return null;
  return Array.isArray(row.items) ? (row.items as UnderstandingItemRow[]) : [];
}

/**
 * Turn understanding items into statements to compare against.
 *
 * Each item can contribute TWO: the restated `value` the customer was shown, and the
 * `source_quote`, which is literally what they said. The quote matters more, so it is marked
 * `verbatim` and a reviewer can tell at a glance whether the demo echoes our paraphrase of the
 * client or the client's own sentence.
 */
export function statementsFromItems(items: UnderstandingItemRow[]): ClientStatement[] {
  const out: ClientStatement[] = [];
  for (const item of items) {
    const dimension = typeof item.dimension === 'string' && item.dimension ? item.dimension : 'statement';
    if (typeof item.value === 'string' && item.value.trim()) {
      out.push({ label: dimension, text: item.value.trim(), verbatim: false });
    }
    if (typeof item.source_quote === 'string' && item.source_quote.trim()) {
      out.push({ label: `${dimension} (their words)`, text: item.source_quote.trim(), verbatim: true });
    }
  }
  return out;
}

/** The spec a review should read, and where it was found. */
async function specFor(
  project: Project,
): Promise<{ spec: unknown; source: 'stored' | 'build_artifact' } | null> {
  const stored: unknown = project.demo_spec;
  if (stored != null) return { spec: stored, source: 'stored' };

  const { activeArtifact } = await import('./platformBuild/artifactStore');
  const artifact = await activeArtifact(project.id, 'demo');
  const raw = artifact?.files ? artifact.files[DEMO_SPEC_ARTIFACT_PATH] : undefined;
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    return { spec: JSON.parse(raw), source: 'build_artifact' };
  } catch {
    // Same judgment as `adoptPlatformConnectedDemo`: an unparseable stored spec is our bug. The
    // review refuses rather than reporting an empty one, which would read as "nothing to see."
    throw new DemoPublishReviewError(
      'NotFoundError',
      'this project has a demo artifact that is not valid JSON, so it cannot be reviewed',
    );
  }
}

/**
 * The review for one project, authorized to the caller's own enrollment.
 *
 * 404 for a project that does not exist or is archived, 403 for one that belongs to someone else:
 * the same distinction `connectedDemoShareService.authorizeProject` draws, for the same reason.
 * Duplicated as a call rather than as logic.
 */
export async function getDemoPublishReview(
  enrollmentId: string,
  projectId: string,
): Promise<DemoPublishReviewResult> {
  const { authorizeProjectForDemo } = await import('../connectedDemoShareService');
  const project = await authorizeProjectForDemo(enrollmentId, projectId).catch((err: unknown) => {
    const e = err as { error_class?: string; message?: string };
    throw new DemoPublishReviewError(
      e.error_class === 'ForbiddenError' ? 'ForbiddenError' : 'NotFoundError',
      e.message || 'that project cannot be reviewed',
    );
  });

  const found = await specFor(project);
  if (!found) {
    throw new DemoPublishReviewError(
      'NotFoundError',
      'this project has no demo yet, so there is nothing to review',
    );
  }

  const items = await understandingItemsFor(projectId);
  const statements = items === null ? [] : statementsFromItems(items);
  const review = reviewDemoPublish(found.spec, statements);

  return {
    ...review,
    project_id: projectId,
    spec_source: found.source,
    published: project.demo_share_enabled === true,
    understanding_missing: items === null,
  };
}
