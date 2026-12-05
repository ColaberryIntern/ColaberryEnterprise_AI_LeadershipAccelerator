import fs from 'fs';
import path from 'path';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { liveCount } from '../../services/board/boardPresence';
import { logFailure } from '../campusRoutes';
import { downloadPage } from './boardDownloadPage';

/**
 * The Tab Board download (TB5.3, CC-20261130-u0st). PUBLIC (Q3 A): the file is the intern build, which carries no
 * personal ids, addresses or secrets (TB4.1 allowlist + checkInternVsix; re-checked in this route's test).
 *
 *   GET /api/board/download                          the SYNAPSE page: download, video, steps (boardDownloadPage.ts)
 *   GET /api/board/download/live                     {live}: how many people are live right now, never who
 *   GET /api/board/download/<site file>              the page's script, video, poster, captions, the intern guide at guide/,
 *                                                    and the staff onboarding page at staff/ with its video (SITE_FILES only)
 *   GET /api/board/download/tab-board-intern.vsix    the file, with its SHA-256 in a header
 *
 * Under /api/ on purpose: nginx's existing `location /api/` already proxies it, so no nginx change ships. The files sit in
 * backend/public/board (manifest.json names the one file and its hash); the Dockerfile copies that folder into the
 * runtime image. Missing file or manifest: 503 DownloadMissing, logged, never a stack trace.
 */
const router = Router();
export const DOWNLOAD_DIR = path.resolve(__dirname, '..', '..', '..', 'public', 'board');
const Manifest = z.object({ file: z.literal('tab-board-intern.vsix'), version: z.string().regex(/^\d+\.\d+\.\d+$/), sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().positive() }).passthrough();
type ManifestT = z.infer<typeof Manifest>;

function readManifest(dir = DOWNLOAD_DIR): ManifestT | null {
  try { return Manifest.parse(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))); } catch (err) {
    logFailure('board_download_manifest_missing', err);
    return null;
  }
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
  const m = readManifest();
  if (!m || req.params.file !== m.file) { if (m) res.status(404).json({ error: 'No such file.' }); else missing(res); return; }
  const full = path.join(DOWNLOAD_DIR, m.file);
  if (!fs.existsSync(full)) { logFailure('board_download_file_missing', { name: 'DownloadMissing', message: m.file }); missing(res); return; }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${m.file}"`);
  res.setHeader('X-Content-SHA256', m.sha256);
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(full);
});

export default router;
