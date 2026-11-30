/**
 * caseStudyGovArtifactSource — the M1 (gov → case study) bridge. It maps a gov delivery project's captured build
 * screenshots (`gov_build_artifacts`: the per-story demo screens PLUS the Command Center, captured by
 * `captureStoryArtifact`) into `case_study_artifacts` CANDIDATE rows, so a Case Study built from a gov delivery
 * project carries the working-software evidence instead of nothing.
 *
 * LINK, NEVER MUTATE. `gov_build_artifacts` is owned by Proposal Studio P4 and the build-verification path. This
 * module READS it and writes a pointer row into `case_study_artifacts` — it never updates, creates or deletes a
 * `GovBuildArtifact`. Only captured rows with a stored file are bridged; a `failed` capture has no image to show.
 *
 * A CANDIDATE IS NOT A PUBLICATION. Every row lands `status: 'candidate'`, `visibility: 'private'`, no `public_url`.
 * The `preview_url` is the admin-only artifact-image route (`artifactImagePath`) — a private preview for the
 * reviewer, consistent with `visibility: 'private'`. A human promotes it later; nothing here may.
 *
 * ADDITIVE / NO SCHEMA CHANGE. `source_type: 'gov_build'` and `artifact_type: 'screenshot'` are new string VALUES in
 * already-free `VARCHAR(30)` columns (no CHECK constraint, no enum) — no DDL. The gov artifact's id is stored in
 * `source_ref`; `portfolio_artifact_id` stays NULL (so these rows sit outside the portfolio partial-unique index and
 * never collide with it).
 *
 * IDEMPOTENT, keyed on (case_study_id, source gov artifact id). Check-then-create: the existing `gov_build` rows are
 * read first and their `source_ref`s skipped, so a second run — the normal replay, since both the create path and the
 * sync path call this — adds nothing. There is deliberately NO new DB unique index (CLAUDE.md: additive only, prefer
 * no schema change): the sync path is already serialized per case study by `withCaseStudySyncLock`, and the
 * orchestrator script is single-shot, so the check-then-create guard is sufficient for the replay cases that exist.
 *
 * FAILURE-FIRST (root CLAUDE.md). (1) On failure mid-loop, earlier rows stay — safe, because a re-run skips what is
 * already linked. (2) No internal retry: single statements, not network calls. (3) Recovery is to run it again.
 * (4) Handled: a project with no gov artifacts (no-op), a repeat call (links nothing), missing ids, AND the database
 * being unavailable — the whole body is fail-soft, returning zeros and logging a warning, never throwing. The
 * screenshots are optional additive evidence, so a link failure must not flip the caller's Case Study create/sync to
 * partial; the caller's own try/catch stays as defense in depth.
 *
 * PRIVACY. These are public-page screenshots of the student's own build, not enrollment-keyed. The log carries counts,
 * the case study id and a correlation id — never a file path, a caption or an sha.
 */
// Pure helpers from the lightweight path module (NOT captureStoryArtifact, which would drag Playwright/DB into this
// module's load order). The models are lazy-imported inside the function so this module has no heavy top-level import
// and cannot crash a consumer's module-load order; it also keeps the function the only thing that touches the DB.
import { artifactImagePath, COMMAND_CENTER_STORY_ID, CONNECTED_DEMO_STORY_ID } from '../factory/proposal/captureArtifactPaths';
import { ensureTraceId } from '../../utils/requestContext';

/** The `case_study_artifacts.source_type` that marks a row as bridged from a gov build artifact. */
export const GOV_ARTIFACT_SOURCE_TYPE = 'gov_build';

/** Spec bounds every collection: one create/sync must not be an unbounded insert. */
export const MAX_LINKED_GOV_ARTIFACTS = 200;

export interface LinkGovArtifactsInput {
  caseStudyId: string;
  deliveryProjectId: string;
  correlationId?: string;
}

export interface LinkGovArtifactsResult {
  readonly created: number;
  readonly alreadyLinked: number;
  readonly scanned: number;
}

interface GovArtifactRow {
  id?: string;
  story_id?: string | null;
  commit_sha?: string | null;
  file_path?: string | null;
  caption?: string | null;
}

function plain<T>(row: unknown): T {
  const candidate = row as { get?: (opts: { plain: true }) => T };
  return typeof candidate?.get === 'function' ? candidate.get({ plain: true }) : (row as T);
}

/** A human-readable title from the story id. The Command Center gets its own name; a build story names its req id. */
function titleForStory(storyId: string): string {
  if (storyId === COMMAND_CENTER_STORY_ID) return 'Command Center';
  if (storyId === CONNECTED_DEMO_STORY_ID) return 'Connected Demo';
  const req = String(storyId ?? '').replace(/^STORY-/, '').trim();
  return req ? `Build evidence: ${req}` : 'Build evidence';
}

/** Narrow the fetched rows to those with an id and a stored image. Captured rows are read oldest first (stable set). */
function toArtifactRows(found: unknown[]): GovArtifactRow[] {
  return (found ?? [])
    .map((r) => plain<GovArtifactRow>(r))
    .filter((r) => !!r.id && !!r.file_path);
}

/**
 * Bridge a gov delivery project's captured build artifacts into Case Study artifact CANDIDATES. Safe to call for any
 * project: one with no gov artifacts links nothing.
 *
 * THE ID TRANSLATION. The caller passes the Case Study's `project_id`, which is the STUDENT project id (the monitored
 * solution build) — but `gov_build_artifacts.delivery_project_id` is keyed on the DELIVERY project id. So this first
 * tries the given id AS the delivery id (the historical contract, and still correct when a caller already holds the
 * delivery id); if that finds nothing, it resolves the delivery id through the `solution_build` ContractTrack whose
 * `solution_student_project_id` is the given id, and reads the artifacts by that. The resolved delivery id is also
 * what the admin image route (`artifactImagePath`) is keyed on, so `preview_url` points at a row that route can serve.
 * ContractTrack is lazy-imported, keeping this module cheap to import inside case-study create/sync.
 */
export async function linkGovBuildArtifacts(input: LinkGovArtifactsInput): Promise<LinkGovArtifactsResult> {
  const correlationId = ensureTraceId(input.correlationId);
  if (!input.caseStudyId || !input.deliveryProjectId) {
    return { created: 0, alreadyLinked: 0, scanned: 0 };
  }

  // FAIL-SOFT BY CONTRACT. The screenshots are OPTIONAL, additive evidence. If the gov-artifact or case-study
  // artifact tables cannot be read or written, this returns zeros and logs — it never throws. That matters because
  // the create and sync callers treat a thrown source as a failed/partial result, and failing to attach optional
  // screenshots must not flip the whole Case Study create/sync to partial. A real linking failure is a logged
  // warning, recoverable by re-running (idempotent), not a sync-level error.
  try {
    const { default: GovBuildArtifactModel } = await import('../../models/GovBuildArtifact');
    const { default: CaseStudyArtifactModel } = await import('../../models/CaseStudyArtifact');

    // Step 1: try the given id as the delivery id. Step 2: if nothing, resolve student -> delivery and retry.
    let deliveryProjectId = input.deliveryProjectId;
    let rows = toArtifactRows(await GovBuildArtifactModel.findAll({
      where: { delivery_project_id: deliveryProjectId, status: 'captured' },
      limit: MAX_LINKED_GOV_ARTIFACTS,
      order: [['captured_at', 'ASC']],
    }));
    if (rows.length === 0) {
      const { default: ContractTrack } = await import('../../models/ContractTrack');
      const track = await ContractTrack.findOne({
        where: { solution_student_project_id: input.deliveryProjectId, track_type: 'solution_build' },
      });
      const resolved = track ? plain<{ delivery_project_id?: string | null }>(track).delivery_project_id : null;
      if (resolved && resolved !== deliveryProjectId) {
        deliveryProjectId = resolved;
        rows = toArtifactRows(await GovBuildArtifactModel.findAll({
          where: { delivery_project_id: deliveryProjectId, status: 'captured' },
          limit: MAX_LINKED_GOV_ARTIFACTS,
          order: [['captured_at', 'ASC']],
        }));
      }
    }

    const existing = await CaseStudyArtifactModel.findAll({
      where: { case_study_id: input.caseStudyId, source_type: GOV_ARTIFACT_SOURCE_TYPE },
    });
    const seen = new Set<string>();
    for (const row of existing ?? []) {
      const ref = plain<{ source_ref?: string | null }>(row).source_ref;
      if (ref) seen.add(ref);
    }

    let created = 0;
    let alreadyLinked = 0;
    for (const row of rows) {
      const ref = String(row.id);
      if (seen.has(ref)) { alreadyLinked += 1; continue; }
      seen.add(ref);
      const storyId = String(row.story_id ?? '');
      // eslint-disable-next-line no-await-in-loop -- one insert per artifact; sequential keeps the count honest.
      await CaseStudyArtifactModel.create({
        case_study_id: input.caseStudyId,
        artifact_type: 'screenshot',
        title: titleForStory(storyId),
        description: row.caption ?? null,
        source_type: GOV_ARTIFACT_SOURCE_TYPE,
        source_ref: ref,
        source_commit_sha: row.commit_sha ?? null,
        portfolio_artifact_id: null,
        // Admin-only preview of the captured PNG; no public URL — a human promotes it later. Keyed on the RESOLVED
        // delivery id, which is what the admin image route checks against `gov_build_artifacts.delivery_project_id`.
        public_url: null,
        preview_url: artifactImagePath(deliveryProjectId, ref),
        visibility: 'private',
        status: 'candidate',
      });
      created += 1;
    }

    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'info',
      service: 'case-study-gov-artifact-source',
      event: 'case_study_gov_artifact_source.link',
      correlation_id: correlationId,
      outcome: created > 0 ? 'success' : 'unchanged',
      case_study_id: input.caseStudyId,
      scanned: rows.length,
      created,
      already_linked: alreadyLinked,
    }));

    return { created, alreadyLinked, scanned: rows.length };
  } catch (err) {
    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      service: 'case-study-gov-artifact-source',
      event: 'case_study_gov_artifact_source.link',
      correlation_id: correlationId,
      outcome: 'failure',
      error_class: (err as Error)?.name || 'Error',
      case_study_id: input.caseStudyId,
    }));
    return { created: 0, alreadyLinked: 0, scanned: 0 };
  }
}
