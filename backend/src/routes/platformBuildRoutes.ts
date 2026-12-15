/**
 * platformBuildRoutes - the build runner's three calls, and the student's view of the result.
 *
 * RUNNER (GitHub OIDC, see runnerIdentity.ts; no session, no secret):
 *   GET  /api/platform-build/runs/:runId/bundle     claim the run, receive the workspace + briefs
 *   POST /api/platform-build/runs/:runId/artifacts  hand back the Command Center and demo spec
 *   POST /api/platform-build/runs/:runId/failure    report that the build could not finish
 *
 * VIEW (signed link, see viewToken.ts; minted by the authenticated portal project read):
 *   GET  /api/platform-view/:token/*                the hosted Command Center, Demo and walkthrough
 *
 * Under `/api/` deliberately: nginx already routes it, so no edge change ships with this.
 * Command Center paths are limited to .html/.css/.js/.json/.md for the same reason (see
 * uploadContract.ts); the walkthrough adds two fixed paths of its own, .mp4 and .vtt.
 */
import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { verifyRunnerToken, RunnerIdentityError } from '../services/sbp/platformBuild/runnerIdentity';
import { getRun, transitionRun } from '../services/sbp/platformBuild/runStore';
import { checkUpload, PRODUCT_DEMO_UPLOAD_PATH } from '../services/sbp/platformBuild/uploadContract';
import { saveRunArtifacts, activeArtifact, activeArtifactSummary, RunNotAcceptingUpload } from '../services/sbp/platformBuild/artifactStore';
import { runnerBundle, liveProjectFile } from '../services/sbp/platformBuild/bundle';
import { verifyViewToken } from '../services/sbp/platformBuild/viewToken';
import {
  resolveServePath, contentTypeFor, viewHeaders, injectShim, injectDemoLink, STORAGE_SHIM_JS, SHIM_PATH,
} from '../services/sbp/platformBuild/serveMap';
import {
  WALKTHROUGH_VIDEO_PATH, WALKTHROUGH_CAPTIONS_PATH,
} from '../services/sbp/platformBuild/walkthroughVideo';
import { walkthroughPlayerHtml } from '../services/sbp/platformBuild/walkthroughPlayer';

const router = Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function log(event: string, outcome: 'success' | 'failure' | 'partial', context: Record<string, unknown>, errorClass?: string): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level: outcome === 'failure' ? 'error' : 'info',
    service: 'sbp-platform-build',
    event,
    outcome,
    ...(errorClass ? { error_class: errorClass } : {}),
    context,
  });
  if (outcome === 'failure') console.error(line); else console.log(line);
}

/** Verify the runner, then load the run named in the path. Answers the request itself on failure. */
async function runnerRun(req: Request, res: Response) {
  const runId = String(req.params.runId || '');
  if (!UUID.test(runId)) { res.status(400).json({ error: 'bad run id' }); return null; }
  const header = String(req.headers.authorization || '');
  try {
    await verifyRunnerToken(header.startsWith('Bearer ') ? header.slice(7) : '', {
      repository: env.platformBuildRepo,
      workflowFile: env.platformBuildWorkflow,
    });
  } catch (err) {
    const cls = err instanceof RunnerIdentityError ? err.error_class : 'AuthError';
    log('platform_build_runner_refused', 'failure', { runId, reason: (err as Error).message }, cls);
    res.status(401).json({ error: 'not the platform build workflow' });
    return null;
  }
  const run = await getRun(runId);
  if (!run) { res.status(404).json({ error: 'run not found' }); return null; }
  return run;
}

router.get('/api/platform-build/runs/:runId/bundle', async (req: Request, res: Response) => {
  try {
    const run = await runnerRun(req, res);
    if (!run) return;
    if (run.status === 'uploaded') { res.status(409).json({ error: 'run already uploaded' }); return; }
    if (run.status !== 'dispatched' && run.status !== 'building') {
      res.status(409).json({ error: `run is ${run.status}` });
      return;
    }
    await transitionRun(run.id, ['dispatched'], 'building');
    const bundle = await runnerBundle(run.project_id, run.correlation_id);
    if (!bundle) {
      await transitionRun(run.id, ['building'], 'failed', { errorClass: 'ContractViolation', errorDetail: 'project has no published plan' });
      res.status(409).json({ error: 'project has no published plan' });
      return;
    }
    log('platform_build_bundle_served', 'success', { runId: run.id, projectId: run.project_id, files: Object.keys(bundle.files).length });
    res.json(bundle);
  } catch (err) {
    log('platform_build_bundle_failed', 'failure', { message: (err as Error).message }, (err as Error).name);
    res.status(503).json({ error: 'bundle unavailable' });
  }
});

router.post('/api/platform-build/runs/:runId/artifacts', async (req: Request, res: Response) => {
  try {
    const run = await runnerRun(req, res);
    if (!run) return;
    const verdict = checkUpload(req.body);
    if (!verdict.ok) {
      log('platform_build_upload_refused', 'failure', { runId: run.id, problems: verdict.problems.slice(0, 20) }, 'ValidationError');
      res.status(422).json({ error: 'upload refused', problems: verdict.problems });
      return;
    }
    const cost = typeof (req.body as { cost_usd?: unknown }).cost_usd === 'number' ? (req.body as { cost_usd: number }).cost_usd : null;
    const saved = await saveRunArtifacts(run.id, verdict.accepted, cost);
    log('platform_build_uploaded', 'success', {
      runId: run.id, projectId: run.project_id, duplicate: saved.duplicate,
      commandCenterVersion: saved.commandCenterVersion, demoVersion: saved.demoVersion,
      demoProblems: verdict.accepted.demoProblems.length,
      productDemoVersion: saved.productDemoVersion, productDemoProblems: verdict.accepted.productDemoProblems.length,
    });
    res.json({
      ok: true, ...saved,
      demo_problems: verdict.accepted.demoProblems,
      product_demo_problems: verdict.accepted.productDemoProblems,
    });
  } catch (err) {
    if (err instanceof RunNotAcceptingUpload) { res.status(409).json({ error: err.message }); return; }
    log('platform_build_upload_failed', 'failure', { message: (err as Error).message }, (err as Error).name);
    res.status(503).json({ error: 'upload unavailable' });
  }
});

const FailureSchema = z.object({
  error_class: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
  detail: z.string().max(1000).optional(),
  cost_usd: z.number().nonnegative().max(1000).optional(),
}).strict();

router.post('/api/platform-build/runs/:runId/failure', async (req: Request, res: Response) => {
  try {
    const run = await runnerRun(req, res);
    if (!run) return;
    const parsed = FailureSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'body must be { error_class, detail?, cost_usd? }' }); return; }
    const moved = await transitionRun(run.id, ['dispatched', 'building'], 'failed', {
      errorClass: parsed.data.error_class, errorDetail: parsed.data.detail ?? null, costUsd: parsed.data.cost_usd ?? null,
    });
    log('platform_build_runner_failed', 'failure', { runId: run.id, projectId: run.project_id, moved }, parsed.data.error_class);
    res.json({ ok: true, moved });
  } catch (err) {
    log('platform_build_failure_report_failed', 'failure', { message: (err as Error).message }, (err as Error).name);
    res.status(503).json({ error: 'unavailable' });
  }
});

// ---- the view ---------------------------------------------------------------

const NOT_READY_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Not ready yet</title>'
  + '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;'
  + 'background:#f5f7fb;color:#13294b}main{max-width:34rem;padding:2rem}</style></head><body><main>'
  + '<h1>This page is not ready yet.</h1><p>The platform is still building it, or the link has expired. '
  + 'Go back to your project in the portal and open the link again.</p></main></body></html>';

function send(res: Response, status: number, body: string, type: string, headers: Record<string, string>): void {
  res.status(status);
  for (const [k, v] of Object.entries(headers)) res.set(k, v);
  res.set('Content-Type', type);
  res.send(body);
}

/**
 * Bytes, not text, and ranged. Two things would be wrong with sending a video through `send`:
 * it would re-encode the buffer as UTF-8 and hand the browser a corrupt file that still arrives
 * with a 200, and it would refuse byte ranges.
 *
 * Ranges are not a nicety here. Safari, on a Mac and on every iPhone and iPad, issues
 * `Range: bytes=0-1` first and will not play a video from a server that answers 200 to it. Since
 * the client who opens this is as likely to be on a phone as at a desk, a video route without
 * range support is a video route that does not work for half the people it is for.
 *
 * The whole artifact is already in memory by the time this is called, so a range is a slice. The
 * cost of that is honest and bounded by the upload ceiling, not by the request.
 */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    // "bytes=-500": the LAST 500 bytes, not the first.
    const len = Number(m[2]);
    if (len === 0) return 'unsatisfiable';
    start = Math.max(0, size - len);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

/**
 * Exported for its tests. `parseRange` alone says what a header means; this says what we
 * answer, and the status code is the part a player actually reacts to - Safari on Mac and
 * iOS opens with `Range: bytes=0-1` and will not play a video from a server that replies 200.
 */
export function sendVideo(req: Request, res: Response, body: Buffer, type: string, headers: Record<string, string>): void {
  for (const [k, v] of Object.entries(headers)) res.set(k, v);
  res.set('Content-Type', type);
  res.set('Accept-Ranges', 'bytes');
  const range = parseRange(req.headers.range, body.length);
  if (range === 'unsatisfiable') {
    res.status(416);
    res.set('Content-Range', `bytes */${body.length}`);
    res.end();
    return;
  }
  if (range) {
    const slice = body.subarray(range.start, range.end + 1);
    res.status(206);
    res.set('Content-Range', `bytes ${range.start}-${range.end}/${body.length}`);
    res.set('Content-Length', String(slice.length));
    res.end(slice);
    return;
  }
  res.status(200);
  res.set('Content-Length', String(body.length));
  res.end(body);
}

/**
 * The company or project name for the walkthrough player's heading, from the plan the Command
 * Center already reads (cached by `liveProjectFile`, so this costs nothing per view). A failure
 * costs the heading, never the video: a player titled "Your project" still plays.
 */
async function projectTitle(projectId: string): Promise<string> {
  try {
    const raw = await liveProjectFile(projectId, '.colaberry/plan.json');
    const name = raw ? (JSON.parse(raw) as { project_name?: unknown }).project_name : null;
    return typeof name === 'string' && name.trim() ? name.trim() : 'Your project';
  } catch {
    return 'Your project';
  }
}

/** The summary, or null when it cannot be read. Used where a missing link beats a 500. */
async function artifactSummaryOrNull(projectId: string): Promise<Awaited<ReturnType<typeof activeArtifactSummary>> | null> {
  try {
    return await activeArtifactSummary(projectId);
  } catch (err) {
    log('platform_view_summary_lookup_failed', 'partial', { projectId, message: (err as Error).message }, (err as Error).name);
    return null;
  }
}

/** Whether to offer the demo link. A failed lookup costs the link, never the Command Center. */
async function hasDemo(projectId: string): Promise<boolean> {
  try {
    return Boolean((await activeArtifactSummary(projectId)).demo);
  } catch (err) {
    log('platform_view_demo_lookup_failed', 'partial', { projectId, message: (err as Error).message }, (err as Error).name);
    return false;
  }
}

async function serveView(req: Request, res: Response, token: string, rest: string): Promise<void> {
  const projectId = verifyViewToken(token, env.jwtSecret);
  const target = projectId ? resolveServePath(rest) : null;
  if (!projectId || !target) {
    send(res, 404, NOT_READY_HTML, 'text/html; charset=utf-8', viewHeaders({ html: true }));
    return;
  }
  try {
    switch (target.kind) {
      case 'redirect':
        res.redirect(302, `${req.path}/`);
        return;
      case 'shim':
        send(res, 200, STORAGE_SHIM_JS, contentTypeFor(SHIM_PATH), viewHeaders({ html: false }));
        return;
      case 'live': {
        const body = await liveProjectFile(projectId, target.path);
        if (body === null) break;
        send(res, 200, body, contentTypeFor(target.path), viewHeaders({ html: false }));
        return;
      }
      case 'demo_spec': {
        const demo = await activeArtifact(projectId, 'demo');
        const body = demo?.files['demo/demo-spec.json'];
        if (!body) break;
        send(res, 200, body, contentTypeFor('demo/demo-spec.json'), viewHeaders({ html: false }));
        return;
      }
      case 'demo_engine': {
        const demo = await activeArtifact(projectId, 'demo');
        if (!demo) break;
        const { demoKitFiles } = await import('../services/sbp/demoKit');
        const { DEMO_KIT_ENGINE_PATH } = await import('../services/sbp/connectedDemoStory');
        const { withScriptNonce } = await import('../services/sbp/demoRender');
        const engine = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH)?.content;
        if (!engine) break;
        const nonce = crypto.randomBytes(16).toString('base64');
        const html = withScriptNonce(injectShim(engine, `../${SHIM_PATH}`), nonce);
        send(res, 200, html, 'text/html; charset=utf-8', viewHeaders({ html: true, nonce }));
        return;
      }
      case 'product_demo': {
        // Agent-written HTML like the Command Center, so the same sandbox and storage shim, and
        // no platform link injected: the page carries its own links to the other surfaces.
        const pd = await activeArtifact(projectId, 'product_demo');
        const body = pd?.files[PRODUCT_DEMO_UPLOAD_PATH];
        if (body === undefined) break;
        send(res, 200, injectShim(body, `../${SHIM_PATH}`), 'text/html; charset=utf-8', viewHeaders({ html: true }));
        return;
      }
      case 'walkthrough_page': {
        // Our own template, so it gets a nonce, exactly as the demo engine does. It ships no
        // script of its own: a video element needs none, and that is the point.
        const wv = await activeArtifact(projectId, 'walkthrough_video');
        if (!wv?.files[WALKTHROUGH_VIDEO_PATH]) break;
        const [title, summary] = await Promise.all([projectTitle(projectId), artifactSummaryOrNull(projectId)]);
        const nonce = crypto.randomBytes(16).toString('base64');
        const html = walkthroughPlayerHtml({
          title,
          videoHref: 'video.mp4',
          captionsHref: wv.files[WALKTHROUGH_CAPTIONS_PATH] ? 'captions.vtt' : null,
          captionsVtt: wv.files[WALKTHROUGH_CAPTIONS_PATH] ?? null,
          productDemoHref: summary?.product_demo ? '../product-demo/' : null,
        });
        send(res, 200, injectShim(html, `../${SHIM_PATH}`), 'text/html; charset=utf-8', viewHeaders({ html: true, nonce }));
        return;
      }
      case 'walkthrough_video': {
        const wv = await activeArtifact(projectId, 'walkthrough_video');
        const b64 = wv?.files[WALKTHROUGH_VIDEO_PATH];
        if (!b64) break;
        sendVideo(req, res, Buffer.from(b64, 'base64'), contentTypeFor(WALKTHROUGH_VIDEO_PATH), viewHeaders({ html: false }));
        return;
      }
      case 'walkthrough_captions': {
        const wv = await activeArtifact(projectId, 'walkthrough_video');
        const vtt = wv?.files[WALKTHROUGH_CAPTIONS_PATH];
        if (vtt === undefined) break;
        send(res, 200, vtt, contentTypeFor(WALKTHROUGH_CAPTIONS_PATH), viewHeaders({ html: false }));
        return;
      }
      case 'cc_file': {
        const cc = await activeArtifact(projectId, 'command_center');
        const body = cc?.files[target.path];
        if (body === undefined) break;
        const isHtml = target.path.endsWith('.html');
        const depth = target.path.split('/').length - 1;
        const up = '../'.repeat(depth);
        let out = isHtml ? injectShim(body, `${up}${SHIM_PATH}`) : body;
        if (isHtml && await hasDemo(projectId)) out = injectDemoLink(out, `${up}demo/`);
        send(res, 200, out, contentTypeFor(target.path), viewHeaders({ html: isHtml }));
        return;
      }
      default:
        break;
    }
    // A data file the page asked for and we do not have (an optional enrichment file, say) is a
    // plain 404 the sandboxed page can READ. Without the CORS header the browser reports it as a
    // network failure instead, found by loading the v13 Command Center in Edge.
    const isPage = target.kind === 'cc_file' ? target.path.endsWith('.html') : target.kind === 'demo_engine' || target.kind === 'product_demo';
    if (!isPage) {
      send(res, 404, '{"error":"not found"}', 'application/json; charset=utf-8', viewHeaders({ html: false }));
      return;
    }
    send(res, 404, NOT_READY_HTML, 'text/html; charset=utf-8', viewHeaders({ html: true }));
  } catch (err) {
    log('platform_view_failed', 'failure', { projectId, path: rest, message: (err as Error).message }, (err as Error).name);
    send(res, 503, NOT_READY_HTML, 'text/html; charset=utf-8', viewHeaders({ html: true }));
  }
}

/*
 * ONE route, matched by pattern, because Express's non-strict routing treats a trailing slash as
 * optional: a separate `/:token` route that redirected to `/:token/` also matched `/:token/`
 * itself, and the Command Center's root URL redirected to itself forever. Here the redirect fires
 * only when the slash is genuinely absent, which is the case relative paths need fixed.
 */
router.get(/^\/api\/platform-view\/([^/]+)(\/.*)?$/, (req: Request, res: Response) => {
  const params = req.params as unknown as Record<string, string | undefined>;
  const token = String(params[0] ?? '');
  const tail = params[1];
  if (tail === undefined) {
    res.redirect(302, `${req.path}/`);
    return;
  }
  // Express has already URL-decoded the capture. Decoding again would let `%252e%252e` become
  // `..`; resolveServePath refuses that anyway, but one decode is the honest number.
  void serveView(req, res, token, tail.slice(1));
});

export default router;
