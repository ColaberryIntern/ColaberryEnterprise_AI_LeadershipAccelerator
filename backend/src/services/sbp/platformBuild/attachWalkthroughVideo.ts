/**
 * platformBuild/attachWalkthroughVideo - put a narrated walkthrough on a project. I/O.
 *
 * The three built surfaces arrive from a build run and are validated by the upload contract. The
 * walkthrough arrives differently: it is rendered from the built surfaces themselves, by the
 * toolchain in `scripts/walkthrough-video`, which needs a browser, a speech voice and ffmpeg.
 * None of those belong inside the hardened, credential-free agent runner, so until that decision
 * is made deliberately, a walkthrough is attached through this door instead of uploaded through
 * that one.
 *
 * That is not a workaround dressed up as a design. The door is governed: the same byte checks the
 * upload contract would apply run here, the same versioned table receives it, the same partial
 * unique index keeps exactly one active, and every older version is kept rather than overwritten.
 * What it does not have is an automatic trigger, and this comment is the honest record of that.
 *
 * ## Idempotent by content, not by attempt
 *
 * Attaching the same file twice must not make a second version. Running it twice is how an
 * operator checks whether the first run landed, and punishing that with a duplicate row would
 * make the safe move the expensive one. The video's sha256 is the idempotency key: identical
 * bytes with identical captions answer `unchanged` and write nothing at all.
 */
import crypto from 'crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { activeArtifact, insertVersion } from './artifactStore';
import {
  checkWalkthroughVideo, walkthroughFiles, WALKTHROUGH_VIDEO_PATH, WALKTHROUGH_CAPTIONS_PATH,
  type WalkthroughProblem,
} from './walkthroughVideo';

export type AttachResult =
  | { ok: true; outcome: 'attached'; version: number; bytes: number; sha256: string }
  | { ok: true; outcome: 'unchanged'; version: number; bytes: number; sha256: string }
  | { ok: false; problems: WalkthroughProblem[] };

export function sha256Of(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Attach one walkthrough to one project.
 *
 * `videoBase64` is the mp4, base64 encoded; `captions` is WebVTT source or null. `createdBy`
 * records who did it, which matters because this artifact has no run to point back to.
 */
export async function attachWalkthroughVideo(args: {
  projectId: string;
  videoBase64: string;
  captions: string | null;
  createdBy?: string;
}): Promise<AttachResult> {
  const verdict = checkWalkthroughVideo(args.videoBase64, args.captions);
  if (!verdict.ok) return { ok: false, problems: verdict.problems };

  const { video, bytes, captions } = verdict.upload;
  const sha256 = sha256Of(video);

  const current = await activeArtifact(args.projectId, 'walkthrough_video');
  if (current) {
    const sameVideo = current.files[WALKTHROUGH_VIDEO_PATH] === video.toString('base64');
    const sameCaptions = (current.files[WALKTHROUGH_CAPTIONS_PATH] ?? null) === captions;
    if (sameVideo && sameCaptions) {
      return { ok: true, outcome: 'unchanged', version: current.version, bytes, sha256 };
    }
  }

  const version = await sequelize.transaction(async (t) => insertVersion(t, {
    projectId: args.projectId,
    kind: 'walkthrough_video',
    runId: null,
    planVersion: null,
    files: walkthroughFiles(verdict.upload),
    bytes,
    createdBy: args.createdBy ?? 'walkthrough_attach',
  }));

  return { ok: true, outcome: 'attached', version, bytes, sha256 };
}

export interface WalkthroughState {
  version: number;
  bytes: number;
  hasCaptions: boolean;
  createdAt: string;
  createdBy: string;
}

/** What is on a project now, for an operator checking before and after. Null when there is none. */
export async function walkthroughStateFor(projectId: string): Promise<WalkthroughState | null> {
  const rows = await sequelize.query<{
    version: number; bytes: number; created_at: Date; created_by: string; files: Record<string, string>;
  }>(
    `SELECT version, bytes, created_at, created_by, files FROM platform_build_artifacts
      WHERE project_id = :projectId AND kind = 'walkthrough_video' AND status = 'active'`,
    { replacements: { projectId }, type: QueryTypes.SELECT },
  );
  const r = rows[0];
  if (!r) return null;
  return {
    version: r.version,
    bytes: r.bytes,
    hasCaptions: Boolean(r.files?.[WALKTHROUGH_CAPTIONS_PATH]),
    createdAt: new Date(r.created_at).toISOString(),
    createdBy: r.created_by,
  };
}
