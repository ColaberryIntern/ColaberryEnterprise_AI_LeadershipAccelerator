#!/usr/bin/env node
'use strict';
/**
 * Builds the SYNAPSE staff onboarding video (CC-20261201-4x3a, Ali 2026-12-03: "create a process for just my employees").
 * Output, served publicly by the board download route (backend/src/routes/board/boardDownloadRoutes.ts SITE_FILES):
 *   backend/public/board/site/staff.mp4, staff-poster.jpg, staff-captions.vtt
 *
 * How: scenes.html is screenshotted once per scene (Playwright, Edge), each scene is narrated with edge-tts (the neural voice
 * the intern video uses), held for its narration plus a beat with a slow push-in, and the scenes are joined with ffmpeg.
 * Captions come from the same narration text, timed to each scene's measured audio.
 *
 * Run (from the repo root; nothing is sent anywhere except the text-to-speech request):
 *   PLAYWRIGHT=<repo>/node_modules/playwright node scripts/synapseStaffVideo/build.js [--out <dir>]
 * Needs: ffmpeg + ffprobe on PATH, python with edge_tts, Microsoft Edge. Re-running rebuilds the same three files.
 *
 * Failure: any step that fails stops the build with its error and leaves the previous files in place (the new files are
 * written to a work folder first and copied only after the final duration checks out). The final video's duration is
 * MEASURED with ffprobe and must match the planned length within 0.5s, because ffmpeg's concat can drop a segment and
 * still exit 0.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const VOICE = 'en-US-AriaNeural';
const PAD_S = 0.55; // a beat after each line
const FPS = 30;
// The narration. Every claim here is true for every @colaberry.com staff member (checked against their board access on
// 2026-12-03): "Ask for a tool or a change" is only for people who own an agent, so it says so.
const SCENES = [
  'This is SYNAPSE, for the Colaberry team. Your Claude tabs, Enterprise work, email, Basecamp, and team, in one VS Code panel.',
  'First, install VS Code and Claude Code, signed in with your own Claude account.',
  'Step one. Download SYNAPSE from the staff page. Press Control Shift P, or Command Shift P on a Mac, and choose Install from VSIX.',
  'Step two. Open SYNAPSE, then Enterprise, and sign in with your colaberry dot com email and the six digit code we send you.',
  'Step three. On claude dot ai, under Customize, connect Gmail and add Basecamp, read only. Then reload VS Code.',
  'The Work tab shows every Claude tab, and which ones need you. Own an agent? Ask for a tool or a change goes straight to Ali.',
  'Green under Live now means you\'re on. Plug in. Build together.',
];
const RATE = '+6%';
// What the captions show (the spoken "dot com" and key names read better written).
const CAPTION = (t) => t.replace(/colaberry dot com/g, 'colaberry.com').replace(/claude dot ai/g, 'claude.ai')
  .replace('Control Shift P', 'Ctrl+Shift+P').replace('Command Shift P', 'Cmd+Shift+P').replace('six digit', '6-digit');

const ROOT = path.resolve(__dirname, '..', '..');
const argOut = process.argv.indexOf('--out');
const OUT = argOut > 0 ? path.resolve(process.argv[argOut + 1]) : path.join(ROOT, 'backend', 'public', 'board', 'site');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180_000 });
  if (r.error || r.status !== 0) throw new Error(`${cmd} failed (${r.error ? r.error.message : 'exit ' + r.status}): ${String(r.stderr || '').slice(-600)}`);
  return r.stdout;
}
const seconds = (file) => Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).trim());
const stamp = (s) => { const ms = Math.round(s * 1000), h = Math.floor(ms / 3.6e6), m = Math.floor(ms / 6e4) % 60, x = (ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${x.toFixed(3).padStart(6, '0')}`; };

/** Pure. A scene's caption cues: its sentences, each given time in proportion to its length. */
function cues(text, start, dur) {
  const parts = CAPTION(text).match(/[^.!?]+[.!?]+/g).map((p) => p.trim());
  const total = parts.reduce((n, p) => n + p.length, 0);
  let at = start;
  return parts.map((p) => { const len = (dur - PAD_S) * (p.length / total); const c = { from: at, to: at + len, text: p }; at += len; return c; });
}

async function main() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-staff-'));
  const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const url = 'file:///' + path.join(__dirname, 'scenes.html').replace(/\\/g, '/');
  const parts = [], vtt = ['WEBVTT', ''];
  let t = 0;
  try {
    for (let i = 0; i < SCENES.length; i++) {
      const n = i + 1, png = path.join(work, `s${n}.png`), mp3 = path.join(work, `s${n}.mp3`), mp4 = path.join(work, `s${n}.mp4`);
      await page.goto(`${url}?scene=${n}`); await page.waitForTimeout(150);
      await page.screenshot({ path: png });
      run('python', ['-m', 'edge_tts', '--voice', VOICE, `--rate=${RATE}`, '--text', SCENES[i], '--write-media', mp3]);
      const dur = Math.round((seconds(mp3) + PAD_S) * FPS) / FPS, frames = Math.round(dur * FPS);
      // A slow push-in (4% over the scene), a short fade in and out, the narration padded to the scene length.
      run('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-framerate', String(FPS), '-t', String(dur), '-i', png, '-i', mp3,
        '-filter_complex', `[0:v]scale=2560:1440,zoompan=z='1+0.04*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1280x720:fps=${FPS},`
          + `fade=t=in:st=0:d=0.25,fade=t=out:st=${(dur - 0.25).toFixed(3)}:d=0.25,format=yuv420p[v];[1:a]apad,atrim=0:${dur},aresample=48000[a]`,
        '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-t', String(dur), mp4]);
      parts.push({ mp4, dur });
      for (const c of cues(SCENES[i], t, dur)) vtt.push(`${stamp(c.from)} --> ${stamp(c.to)}`, c.text, '');
      t += dur;
      console.log(`scene ${n}: ${dur.toFixed(2)}s`);
    }
  } finally { await browser.close(); }

  const list = path.join(work, 'list.txt');
  fs.writeFileSync(list, parts.map((p) => `file '${p.mp4.replace(/\\/g, '/')}'`).join('\n') + '\n');
  const video = path.join(work, 'staff.mp4');
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', video]);
  const measured = seconds(video);
  if (Math.abs(measured - t) > 0.5) throw new Error(`The joined video is ${measured.toFixed(2)}s, planned ${t.toFixed(2)}s: a scene was dropped. Nothing was copied.`);
  const poster = path.join(work, 'staff-poster.jpg');
  run('ffmpeg', ['-v', 'error', '-y', '-i', path.join(work, 's1.png'), '-q:v', '3', poster]);
  fs.writeFileSync(path.join(work, 'staff-captions.vtt'), vtt.join('\n'));

  fs.mkdirSync(OUT, { recursive: true });
  for (const f of ['staff.mp4', 'staff-poster.jpg', 'staff-captions.vtt']) fs.copyFileSync(path.join(work, f), path.join(OUT, f));
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`staff.mp4: ${measured.toFixed(2)}s measured (planned ${t.toFixed(2)}s), ${SCENES.length} scenes -> ${OUT}`);
}

if (require.main === module) main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
module.exports = { cues, CAPTION, SCENES };
