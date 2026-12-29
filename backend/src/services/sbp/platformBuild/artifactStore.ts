/**
 * platformBuild/artifactStore - every built version of a project's Command Center and Demo. I/O.
 *
 * ## Versions are append-only
 *
 * A new upload never edits an old row. It inserts version N+1 as `active` and marks the previous
 * active row `superseded`, in ONE transaction, under the run's row lock. The partial unique index
 * `uq_platform_build_artifacts_active` means that even if two transactions raced past the lock,
 * Postgres itself would refuse the second active row. L13.2 (Design mode) adds Restore as "insert
 * a new version that copies an old one", which this shape already supports without a migration.
 *
 * ## Idempotent on the run
 *
 * The runner may retry its upload (a timeout after the server committed). The run row is locked
 * first; if it is already `uploaded`, the call returns `{ duplicate: true }` and writes nothing.
 */
import { randomUUID } from 'crypto';
import { QueryTypes, Transaction } from 'sequelize';
import { sequelize } from '../../../config/database';
import { getRun, transitionRun } from './runStore';
import { PRODUCT_DEMO_UPLOAD_PATH, type AcceptedUpload } from './uploadContract';

/** `product_demo` (STORY-950, 2026-12-11): the presentation, one self-contained HTML file. */
export type ArtifactKind = 'command_center' | 'demo' | 'product_demo' | 'walkthrough_video';

export interface ActiveArtifact {
  version: number;
  files: Record<string, string>;
  created_at: Date;
}

export class RunNotAcceptingUpload extends Error {
  readonly name = 'RunNotAcceptingUpload';

  readonly error_class = 'ContractViolation';
}

/**
 * Supersede the active version and insert the next one, inside a transaction.
 *
 * Exported because a build run is no longer the only thing that produces an artifact: a
 * walkthrough video is attached out of band (see attachWalkthroughVideo). Both callers go
 * through here rather than writing their own pair of statements, so the guarantee that matters,
 * exactly one active row per (project, kind), lives in one place and is enforced by the partial
 * unique index rather than by whoever wrote the second caller.
 *
 * `runId` and `planVersion` are nullable because an attached artifact belongs to no run, and
 * `createdBy` records which of the two made it.
 */
export async function insertVersion(
  t: Transaction,
  args: {
    projectId: string;
    kind: ArtifactKind;
    runId: string | null;
    planVersion: number | null;
    files: Record<string, string>;
    bytes: number;
    createdBy?: string;
  },
): Promise<number> {
  await sequelize.query(
    `UPDATE platform_build_artifacts SET status = 'superseded'
      WHERE project_id = :projectId AND kind = :kind AND status = 'active'`,
    { replacements: { projectId: args.projectId, kind: args.kind }, transaction: t },
  );
  const rows = await sequelize.query<{ version: number }>(
    `INSERT INTO platform_build_artifacts
       (id, project_id, kind, version, run_id, plan_version, files, bytes, status, created_by)
     SELECT :id, :projectId, :kind, COALESCE(MAX(version), 0) + 1, :runId, :planVersion,
            CAST(:files AS JSONB), :bytes, 'active', :createdBy
       FROM platform_build_artifacts WHERE project_id = :projectId AND kind = :kind
     RETURNING version`,
    {
      replacements: {
        id: randomUUID(),
        projectId: args.projectId,
        kind: args.kind,
        runId: args.runId,
        planVersion: args.planVersion,
        files: JSON.stringify(args.files),
        bytes: args.bytes,
        createdBy: args.createdBy ?? 'platform_build',
      },
      type: QueryTypes.SELECT,
      transaction: t,
    },
  );
  return rows[0].version;
}

export interface SaveResult {
  duplicate: boolean;
  commandCenterVersion: number | null;
  demoVersion: number | null;
  productDemoVersion: number | null;
}

export async function saveRunArtifacts(runId: string, upload: AcceptedUpload, costUsd: number | null): Promise<SaveResult> {
  return sequelize.transaction(async (t) => {
    const run = await getRun(runId, t, true);
    if (!run) throw new RunNotAcceptingUpload('run not found');
    if (run.status === 'uploaded') return { duplicate: true, commandCenterVersion: null, demoVersion: null, productDemoVersion: null };
    if (run.status !== 'building' && run.status !== 'dispatched') {
      throw new RunNotAcceptingUpload(`run is ${run.status}, not building`);
    }
    const commandCenterVersion = await insertVersion(t, {
      projectId: run.project_id, kind: 'command_center', runId, planVersion: run.plan_version,
      files: upload.commandCenter, bytes: upload.commandCenterBytes,
    });
    const demoVersion = upload.demoSpec === null ? null : await insertVersion(t, {
      projectId: run.project_id, kind: 'demo', runId, planVersion: run.plan_version,
      files: { 'demo/demo-spec.json': JSON.stringify(upload.demoSpec) }, bytes: upload.demoBytes,
    });
    const productDemoVersion = upload.productDemo === null ? null : await insertVersion(t, {
      projectId: run.project_id, kind: 'product_demo', runId, planVersion: run.plan_version,
      files: { [PRODUCT_DEMO_UPLOAD_PATH]: upload.productDemo }, bytes: upload.productDemoBytes,
    });
    /*
     * Problems come in two kinds now, and saying which is which is the whole point of this line.
     *
     * A spec that fails the contract is not stored. A spec that passes but writes a chart key at
     * the wrong type IS stored, with its findings recorded: it renders, minus one picture. This
     * used to report both as "demo not stored", which would have been false for the second, and
     * the error class is kept for the real refusal so a quality nit does not make a finished
     * build read as a failed one.
     */
    const stored = upload.demoSpec !== null;
    const demoDetail = upload.demoProblems.length
      ? `${stored ? 'demo stored with problems' : 'demo not stored'}: ${upload.demoProblems.map((p) => p.problem).join('; ')}`
      : null;
    // A refused product demo is reported beside the demo's problems, never as a failed run.
    const productDetail = upload.productDemoProblems.length
      ? `product demo not stored: ${upload.productDemoProblems.map((p) => p.problem).join('; ')}`
      : null;
    const detail = [demoDetail, productDetail].filter(Boolean).join(' | ') || null;
    await transitionRun(runId, ['building', 'dispatched'], 'uploaded', {
      costUsd, errorDetail: detail, errorClass: demoDetail && !stored ? 'DemoSpecInvalid' : null,
    }, t);
    return { duplicate: false, commandCenterVersion, demoVersion, productDemoVersion };
  });
}

export async function activeArtifact(projectId: string, kind: ArtifactKind): Promise<ActiveArtifact | null> {
  const rows = await sequelize.query<ActiveArtifact>(
    `SELECT version, files, created_at FROM platform_build_artifacts
      WHERE project_id = :projectId AND kind = :kind AND status = 'active'`,
    { replacements: { projectId, kind }, type: QueryTypes.SELECT },
  );
  return rows[0] ?? null;
}

/** Which plan version each live page was built from. Null = the page was attached by hand, or predates the record. */
export async function activePagePlanVersions(projectId: string): Promise<Array<{ kind: ArtifactKind; plan_version: number | null; built_at: Date }>> {
  return sequelize.query(
    `SELECT kind, plan_version, created_at AS built_at FROM platform_build_artifacts
      WHERE project_id = :projectId AND status = 'active' ORDER BY kind`,
    { replacements: { projectId }, type: QueryTypes.SELECT },
  );
}

export interface ArtifactSummary {
  command_center: { version: number; built_at: Date } | null;
  demo: { version: number; built_at: Date } | null;
  product_demo: { version: number; built_at: Date } | null;
  /** The narrated walkthrough (2026-12-14). Present only when a build or an attach made one. */
  walkthrough_video: { version: number; built_at: Date } | null;
}

/** Versions only, never the files: the portal's project read calls this on every load. */
export async function activeArtifactSummary(projectId: string): Promise<ArtifactSummary> {
  const rows = await sequelize.query<{ kind: ArtifactKind; version: number; created_at: Date }>(
    `SELECT kind, version, created_at FROM platform_build_artifacts
      WHERE project_id = :projectId AND status = 'active'`,
    { replacements: { projectId }, type: QueryTypes.SELECT },
  );
  const pick = (k: ArtifactKind) => {
    const r = rows.find((x) => x.kind === k);
    return r ? { version: r.version, built_at: r.created_at } : null;
  };
  return {
    command_center: pick('command_center'),
    demo: pick('demo'),
    product_demo: pick('product_demo'),
    walkthrough_video: pick('walkthrough_video'),
  };
}
