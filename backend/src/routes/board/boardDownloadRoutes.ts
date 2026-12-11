import fs from 'fs';
import path from 'path';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { liveCount } from '../../services/board/boardPresence';
import { logFailure } from '../campusRoutes';
import { downloadPage } from './boardDownloadPage';
import { schoolDownloadPage } from './boardSchoolDownloadPage';

/**
 * The Tab Board download (TB5.3, CC-20261130-u0st). PUBLIC (Q3 A): the file is the intern build, which carries no
 * personal ids, addresses or secrets (TB4.1 allowlist + checkInternVsix; re-checked in this route's test).
 *
 *   GET /api/board/download                          the SYNAPSE page: download, video, steps (boardDownloadPage.ts)
 *   GET /api/board/download/live                     {live}: how many people are live right now, never who
 *   GET /api/board/download/<site file>              the page's script, video, poster, captions, the intern guide at guide/,
 *                                                    and the staff onboarding page at staff/ with its video (SITE_FILES only)
 *   GET /api/board/download/tab-board-intern.vsix    the file, with its SHA-256 in a header
 *   GET /api/board/download/school                   SE3.1: the SYNAPSE School page (boardSchoolDownloadPage.ts)
 *   GET /api/board/download/tab-board-school.vsix    SE3.1: the School build (manifest-school.json), same headers. The
 *                                                    starters fetch it with a trailing "/" (Express routing is not strict)
 *   GET /api/board/download/latest/<staff|school>    CC-20261201-4x3a: {file, version, sha256, bytes}, what the boards check
 *                                                    hourly to offer an update (selfupdate.js in the extension). No session.
 *
 * Under /api/ on purpose: nginx's existing `location /api/` already proxies it, so no nginx change ships. The files sit in
 * backend/public/board (manifest.json names the one file and its hash); the Dockerfile copies that folder into the
 * runtime image. Missing file or manifest: 503 DownloadMissing, logged, never a stack trace.
 */
const router = Router();
export const DOWNLOAD_DIR = path.resolve(__dirname, '..', '..', '..', 'public', 'board');
/** One manifest per build (SE3.1 adds the School build): the file name a manifest may name is fixed per manifest. */
export const BUILDS = { 'tab-board-intern.vsix': 'manifest.json', 'tab-board-school.vsix': 'manifest-school.json' } as const;
type BuildFile = keyof typeof BUILDS;
const isBuild = (f: string): f is BuildFile => Object.prototype.hasOwnProperty.call(BUILDS, f);
/** Each build's manifest has its own literal file name: a manifest naming the other build fails to parse. */
const manifestFor = (file: BuildFile) => z.object({ file: z.literal(file), version: z.string().regex(/^\d+\.\d+\.\d+$/), sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().positive() }).passthrough();
type ManifestT = z.infer<ReturnType<typeof manifestFor>>;

function readManifest(file: BuildFile = 'tab-board-intern.vsix', dir = DOWNLOAD_DIR): ManifestT | null {
  try {
    return manifestFor(file).parse(JSON.parse(fs.readFileSync(path.join(dir, BUILDS[file]), 'utf8')));
  } catch (err) {
    logFailure('board_download_manifest_missing', err);
    return null;
  }
}

/** SYNAPSE 1.73.2: the published staff build's version (Team onboarding compares each person's board with it), or null. */
export function publishedStaffVersion(dir = DOWNLOAD_DIR): string | null {
  return readManifest('tab-board-intern.vsix', dir)?.version ?? null;
}

const missing = (res: Response) => res.status(503).json({ error: 'The download is not available right now. Ask Ali or Kes.', error_class: 'DownloadMissing' });

/** The page's own files, in public/board/site. Only these names are served. */
export const SITE_FILES: Record<string, string> = { 'synapse.js': 'text/javascript; charset=utf-8', 'synapse.mp4': 'video/mp4', 'poster.jpg': 'image/jpeg', 'captions.vtt': 'text/vtt; charset=utf-8', guide: 'text/html; charset=utf-8',
  // The staff onboarding page and its video (CC-20261201-4x3a): /api/board/download/staff/, built by scripts/synapseStaffVideo.
  staff: 'text/html; charset=utf-8', 'staff.mp4': 'video/mp4', 'staff-poster.jpg': 'image/jpeg', 'staff-captions.vtt': 'text/vtt; charset=utf-8',
  // SYNAPSE School starter installers (SE2.2, CC-20261205-sch1): plain text, so a browser shows them before anyone runs them.
  'install-windows.ps1': 'text/plain; charset=utf-8', 'install-mac.sh': 'text/plain; charset=utf-8' };
const PAGES: Record<string, string> = { guide: 'guide.html', staff: 'staff.html' };
const sitePath = (name: string) => path.join(DOWNLOAD_DIR, 'site', Object.prototype.hasOwnProperty.call(PAGES, name) ? PAGES[name] : name);
const hasVideo = () => ['synapse.mp4', 'poster.jpg', 'captions.vtt'].every((f) => fs.existsSync(sitePath(f)));

router.get('/api/board/download', (_req, res) => {
  const m = readManifest();
  if (!m) { missing(res); return; }
  if (!fs.existsSync(path.join(DOWNLOAD_DIR, m.file))) { logFailure('board_download_file_missing', { name: 'DownloadMissing', message: m.file }); missing(res); return; }
  res.type('html').send(downloadPage(m, hasVideo()));
});

/** SE3.1: the SYNAPSE School page (students). Same rules as the SYNAPSE page: public, no data, 503 when the file is missing. */
router.get('/api/board/download/school', (_req, res) => {
  const m = readManifest('tab-board-school.vsix');
  if (!m) { missing(res); return; }
  if (!fs.existsSync(path.join(DOWNLOAD_DIR, m.file))) { logFailure('board_download_file_missing', { name: 'DownloadMissing', message: m.file }); missing(res); return; }
  res.type('html').send(schoolDownloadPage(m));
});

/** The update channels the boards check (CC-20261201-4x3a): staff = the intern build, school = the School build. */
export const CHANNELS = { staff: 'tab-board-intern.vsix', school: 'tab-board-school.vsix' } as const satisfies Record<string, BuildFile>;
const channelParams = z.object({ channel: z.enum(['staff', 'school']) });
/** The response contract of /latest/:channel; the extension refuses any other shape (selfupdate.valid). */
export type LatestBuild = { file: BuildFile; version: string; sha256: string; bytes: number };

/** What a board needs to offer an update: the published version, its file, hash and size. Never builtBy or session. */
router.get('/api/board/download/latest/:channel', (req, res) => {
  const p = channelParams.safeParse(req.params);
  if (!p.success) { res.status(404).json({ error: 'No such build.' }); return; }
  const m = readManifest(CHANNELS[p.data.channel]);
  if (!m) { missing(res); return; }
  if (!fs.existsSync(path.join(DOWNLOAD_DIR, m.file))) { logFailure('board_download_file_missing', { name: 'DownloadMissing', message: m.file }); missing(res); return; }
  const body: LatestBuild = { file: m.file, version: m.version, sha256: m.sha256, bytes: m.bytes };
  res.setHeader('Cache-Control', 'no-cache');
  res.json(body);
});

/** How many people are live: a number only, never who. */
router.get('/api/board/download/live', async (_req, res) => {
  try { res.setHeader('Cache-Control', 'no-store'); res.json({ live: await liveCount() }); } catch (err) {
    logFailure('board_live_count_failed', err);
    res.status(503).json({ error: 'The live count is not available right now.', error_class: 'LiveCountUnavailable' });
  }
});

router.get('/api/board/download/:file', (req, res) => {
  if (Object.prototype.hasOwnProperty.call(SITE_FILES, req.params.file)) {
    if (!fs.existsSync(sitePath(req.params.file))) { res.status(404).json({ error: 'No such file.' }); return; }
    res.setHeader('Content-Type', SITE_FILES[req.params.file]);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.sendFile(sitePath(req.params.file)); // supports byte ranges, which Safari needs to play video
    return;
  }
  if (!isBuild(req.params.file)) { res.status(404).json({ error: 'No such file.' }); return; }
  const m = readManifest(req.params.file);
  if (!m) { missing(res); return; }
  const full = path.join(DOWNLOAD_DIR, m.file);
  if (!fs.existsSync(full)) { logFailure('board_download_file_missing', { name: 'DownloadMissing', message: m.file }); missing(res); return; }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${m.file}"`);
  res.setHeader('X-Content-SHA256', m.sha256);
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(full);
});

export default router;
