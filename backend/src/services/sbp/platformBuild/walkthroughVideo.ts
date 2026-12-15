/**
 * platformBuild/walkthroughVideo - the fourth surface: a narrated walkthrough the client watches.
 *
 * PURE. No I/O, no database, no clock. Everything here is a decision about bytes.
 *
 * ## Why a fourth surface
 *
 * The first three surfaces are things a client DOES: the Command Center is how the build is run,
 * the demo is the product operating, the product demo is the presentation of what they get. All
 * three ask the client to click. The walkthrough asks nothing: it plays, it talks, and in about
 * a hundred seconds it says what the other three are. Ali, 2026-12-14, on the client page: "we
 * want them to have an open button and a movie icon watch button".
 *
 * ## Why the bytes live in the same table as the HTML
 *
 * `platform_build_artifacts.files` is a JSONB map of path to string, which is a text column, and
 * an mp4 is not text. The video is stored base64 under `walkthrough/video.mp4`, which costs about
 * a third again in storage and buys the whole of the existing machinery: one active version per
 * project enforced by a partial unique index, every older version kept rather than overwritten,
 * the same signed view link, the same 404 page when a link expires. A `bytea` column would store
 * it more tidily and would be a schema redesign to get there. The ceiling below is the brake that
 * makes the trade safe: a build that tries to store a feature film is refused, not truncated.
 *
 * `bytes` on the row records the REAL size of the video, not the base64 size, because that number
 * is reported to people and inflating it by a third would be a lie about what we are storing.
 *
 * ## What is checked before anything is stored
 *
 * A file called video.mp4 is not an mp4 because of its name. Every ISO base media file (mp4, m4v,
 * mov) carries the box type `ftyp` at offset 4, so that is checked against the DECODED bytes,
 * after confirming the base64 decodes at all. The order matters: a page that cannot decode is a
 * different fault from one that decodes into something that is not a video, and saying which is
 * the difference between a fixable report and a shrug.
 */

/**
 * The ceiling. The first real walkthrough, Kahn Mechanical on 2026-12-14, measured 3.99 MB for
 * 102 seconds at 1920x1080, so this is roughly ten of those. Chosen as a brake on a runaway
 * build, not as a target: a client walkthrough that needs 40 MB has a different problem.
 */
export const PLATFORM_BUILD_MAX_VIDEO_BYTES = 40_000_000;

/** Captions are text and tiny; a ceiling here only stops a pathological one. */
export const PLATFORM_BUILD_MAX_CAPTIONS_BYTES = 200_000;

export const WALKTHROUGH_DIR = 'walkthrough/';
export const WALKTHROUGH_VIDEO_PATH = 'walkthrough/video.mp4';
export const WALKTHROUGH_CAPTIONS_PATH = 'walkthrough/captions.vtt';

export interface WalkthroughProblem {
  path: string;
  problem: string;
}

export interface WalkthroughUpload {
  /** The decoded video. */
  video: Buffer;
  /** The real, decoded size, which is what goes on the artifact row. */
  bytes: number;
  /** WebVTT source, when the build made captions. */
  captions: string | null;
}

export type WalkthroughVerdict =
  | { ok: true; upload: WalkthroughUpload }
  | { ok: false; problems: WalkthroughProblem[] };

/**
 * Whether these decoded bytes are an ISO base media file. Checked on the decoded buffer, never on
 * the name or the base64: `ftyp` is the first box of every mp4, m4v and mov, at offset 4.
 */
export function looksLikeMp4(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  return buf.toString('latin1', 4, 8) === 'ftyp';
}

/** Strict base64: the decode must round-trip, so a near-miss is refused rather than truncated. */
export function decodeBase64Strict(raw: string): Buffer | null {
  const cleaned = raw.trim();
  if (cleaned.length === 0) return null;
  if (!/^[A-Za-z0-9+/\r\n]*={0,2}$/.test(cleaned)) return null;
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length === 0) return null;
  // Node is forgiving: it drops what it cannot read and returns a short buffer rather than
  // failing. Re-encoding and comparing is what turns that into a refusal.
  if (buf.toString('base64') !== cleaned.replace(/[\r\n]/g, '')) return null;
  return buf;
}

/**
 * Check one walkthrough before it is stored. `videoBase64` is the uploaded video; `captions` is
 * WebVTT source or null. Every problem found is reported, not just the first, so a build gets one
 * list to fix rather than a queue of attempts.
 */
export function checkWalkthroughVideo(videoBase64: string | null, captions: string | null): WalkthroughVerdict {
  const problems: WalkthroughProblem[] = [];
  if (videoBase64 === null || videoBase64.trim() === '') {
    return { ok: false, problems: [{ path: WALKTHROUGH_VIDEO_PATH, problem: 'no walkthrough video was uploaded' }] };
  }

  const buf = decodeBase64Strict(videoBase64);
  if (!buf) {
    problems.push({ path: WALKTHROUGH_VIDEO_PATH, problem: 'the walkthrough video is not valid base64' });
  } else {
    if (buf.length > PLATFORM_BUILD_MAX_VIDEO_BYTES) {
      problems.push({
        path: WALKTHROUGH_VIDEO_PATH,
        problem: `walkthrough video is ${buf.length} bytes; the limit is ${PLATFORM_BUILD_MAX_VIDEO_BYTES}`,
      });
    }
    if (!looksLikeMp4(buf)) {
      problems.push({ path: WALKTHROUGH_VIDEO_PATH, problem: 'the walkthrough video is not an mp4' });
    }
  }

  let vtt: string | null = null;
  if (captions !== null && captions.trim() !== '') {
    const bytes = Buffer.byteLength(captions, 'utf8');
    if (bytes > PLATFORM_BUILD_MAX_CAPTIONS_BYTES) {
      problems.push({
        path: WALKTHROUGH_CAPTIONS_PATH,
        problem: `captions are ${bytes} bytes; the limit is ${PLATFORM_BUILD_MAX_CAPTIONS_BYTES}`,
      });
    } else if (!/^WEBVTT/.test(captions.trimStart())) {
      problems.push({ path: WALKTHROUGH_CAPTIONS_PATH, problem: 'captions are not WebVTT (the file must start with WEBVTT)' });
    } else {
      vtt = captions;
    }
  }

  if (problems.length || !buf) return { ok: false, problems };
  return { ok: true, upload: { video: buf, bytes: buf.length, captions: vtt } };
}

/** The stored file map for one accepted walkthrough. The video is stored base64; the vtt as text. */
export function walkthroughFiles(upload: WalkthroughUpload): Record<string, string> {
  const files: Record<string, string> = { [WALKTHROUGH_VIDEO_PATH]: upload.video.toString('base64') };
  if (upload.captions) files[WALKTHROUGH_CAPTIONS_PATH] = upload.captions;
  return files;
}
