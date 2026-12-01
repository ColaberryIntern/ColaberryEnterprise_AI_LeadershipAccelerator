import fs from 'fs';
import path from 'path';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { logFailure } from '../campusRoutes';

/**
 * The Tab Board download (TB5.3, CC-20261130-u0st). PUBLIC (Q3 A): the file is the intern build, which carries no
 * personal ids, addresses or secrets (TB4.1 allowlist + checkInternVsix; re-checked in this route's test).
 *
 *   GET /api/board/download                          a one-screen page: the 3 install steps and the file link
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

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function downloadPage(m: ManifestT): string {
  const v = esc(m.version), sha = esc(m.sha256), kb = Math.round(m.bytes / 1024);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tab Board</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:32px auto;padding:0 16px;color:#1a2433;line-height:1.5}h1{font-size:24px;margin:0 0 4px}
.sub{color:#5a6678;margin:0 0 20px}a.dl{display:inline-block;background:#1f4e8c;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600}
ol{padding-left:20px}li{margin:0 0 10px}code{background:#eef3fa;padding:1px 5px;border-radius:3px}.small{font-size:12px;color:#5a6678;word-break:break-all}</style></head><body>
<h1>Tab Board</h1><p class="sub">Your Claude Code tabs, your Enterprise stories and your requests, in one VS Code side panel. Version ${v}.</p>
<p><a class="dl" href="/api/board/download/tab-board-intern.vsix" download>Download the Tab Board (${kb} KB)</a></p>
<ol><li><b>Install:</b> in VS Code press <code>Ctrl+Shift+P</code> (Mac: <code>Cmd+Shift+P</code>), type <code>Install from VSIX</code>, and pick the file you downloaded.</li>
<li><b>Open it:</b> click the Tab Board icon in the left bar. Reload VS Code if it asks.</li>
<li><b>Connect:</b> open the <b>Enterprise</b> tab, press <b>Sign in</b>, type the email on your Enterprise account (the one you enrolled with, which may be a personal address), then the 6-digit code we email you. Your stories appear; press <b>Start in Claude Code</b> on the one marked <b>Your turn</b>.</li></ol>
<p class="small">Needs VS Code 1.94 or newer and the Claude Code extension. SHA-256: ${sha}</p></body></html>`;
}

router.get('/api/board/download', (_req, res) => {
  const m = readManifest();
  if (!m) { missing(res); return; }
  if (!fs.existsSync(path.join(DOWNLOAD_DIR, m.file))) { logFailure('board_download_file_missing', { name: 'DownloadMissing', message: m.file }); missing(res); return; }
  res.type('html').send(downloadPage(m));
});

router.get('/api/board/download/:file', (req, res) => {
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
