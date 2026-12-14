/**
 * attachWalkthroughVideo - put a rendered walkthrough on one project, from the command line.
 *
 * One responsibility: read an mp4 (and optionally its .vtt) off disk, hand them to the governed
 * attach path, and report what the database now holds. It renders nothing and deletes nothing.
 *
 *   node dist/scripts/attachWalkthroughVideo.js \
 *     --project <uuid> --video <path.mp4> [--captions <path.vtt>] [--by <who>] [--apply]
 *
 * Without `--apply` it reads, validates and prints the verdict, writing nothing. That is the
 * default because this replaces what a client sees, and because the dry run answers the only
 * question worth asking first: would these bytes be accepted at all.
 *
 * Re-running with the same file is safe and is the intended way to check: identical bytes answer
 * `unchanged` and write no second version.
 */
import fs from 'fs';
import path from 'path';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 || i === process.argv.length - 1 ? null : process.argv[i + 1];
}

function fail(message: string): never {
  console.error(`FAILED: ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const projectId = arg('project');
  const videoPath = arg('video');
  const captionsPath = arg('captions');
  const by = arg('by') ?? 'walkthrough_attach';
  const apply = process.argv.includes('--apply');

  if (!projectId || !UUID.test(projectId)) fail('--project must be a project UUID');
  if (!videoPath) fail('--video is required');
  if (!fs.existsSync(videoPath)) fail(`no such file: ${videoPath}`);
  if (captionsPath && !fs.existsSync(captionsPath)) fail(`no such file: ${captionsPath}`);

  const video = fs.readFileSync(videoPath);
  const captions = captionsPath ? fs.readFileSync(captionsPath, 'utf8') : null;

  const { attachWalkthroughVideo, walkthroughStateFor, sha256Of } = await import(
    '../services/sbp/platformBuild/attachWalkthroughVideo'
  );

  const before = await walkthroughStateFor(projectId as string);
  console.log(`project:  ${projectId}`);
  console.log(`video:    ${path.basename(videoPath)}  ${video.length} bytes  sha256 ${sha256Of(video).slice(0, 16)}`);
  console.log(`captions: ${captionsPath ? `${path.basename(captionsPath)}  ${Buffer.byteLength(captions ?? '', 'utf8')} bytes` : '(none)'}`);
  console.log(`before:   ${before ? `v${before.version}, ${before.bytes} bytes, captions ${before.hasCaptions ? 'yes' : 'no'}, by ${before.createdBy}` : '(no walkthrough)'}`);

  if (!apply) {
    // Validate without writing, by running the same checks the attach runs first.
    const { checkWalkthroughVideo } = await import('../services/sbp/platformBuild/walkthroughVideo');
    const verdict = checkWalkthroughVideo(video.toString('base64'), captions);
    if (!verdict.ok) {
      for (const p of verdict.problems) console.log(`  REFUSED  ${p.path}: ${p.problem}`);
      fail('the video would be refused; nothing was written');
    }
    console.log('DRY RUN: the video is valid and would be attached. Re-run with --apply.');
    return;
  }

  const result = await attachWalkthroughVideo({
    projectId: projectId as string,
    videoBase64: video.toString('base64'),
    captions,
    createdBy: by,
  });

  if (!result.ok) {
    for (const p of result.problems) console.log(`  REFUSED  ${p.path}: ${p.problem}`);
    fail('the video was refused; nothing was written');
  }

  const after = await walkthroughStateFor(projectId as string);
  console.log(`outcome:  ${result.outcome.toUpperCase()}  v${result.version}`);
  console.log(`after:    ${after ? `v${after.version}, ${after.bytes} bytes, captions ${after.hasCaptions ? 'yes' : 'no'}, by ${after.createdBy}` : '(none)'}`);
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => fail((err as Error)?.message ?? String(err)));
