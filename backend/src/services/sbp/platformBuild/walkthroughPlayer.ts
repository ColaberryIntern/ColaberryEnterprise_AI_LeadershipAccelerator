/**
 * platformBuild/walkthroughPlayer - the page the Watch button opens. PURE: strings in, HTML out.
 *
 * Ours, not an agent's. Every other surface under a view link was written by a model from a plan;
 * this one is a fixed template we own, so it is the one page here that can carry a nonce and be
 * trusted with its own markup. It exists because handing someone a bare mp4 URL gives them a
 * black rectangle on a white page with no title, no captions and no way back.
 *
 * ## Captions, twice, on purpose
 *
 * A `<track>` element always fetches with CORS, and this page runs in a sandbox with an opaque
 * origin, so the request leaves with `Origin: null` and only arrives because the captions
 * response carries `Access-Control-Allow-Origin: *`. That is a real dependency on a header set
 * somewhere else, and if it ever breaks, the captions vanish silently.
 *
 * So the same captions are ALSO rendered into the page as a readable transcript, server side,
 * from the same WebVTT source. If the track loads, a viewer gets captions over the picture. If it
 * does not, they still get every word. The transcript is not a fallback bolted on out of caution:
 * it is how most people actually skim a walkthrough they were sent.
 *
 * No client-side script is needed to play a video, so this page ships none, which is why the
 * nonce it is served with ends up unused. That is the point: nothing here can be made to run.
 */

const BRAND = '#2E6A86';
const INK = '#13294b';

export interface WalkthroughPlayerOpts {
  /** The company or project this walkthrough belongs to. Escaped; never trusted as markup. */
  title: string;
  /** Relative, because the page is served under a signed base that must not be baked in. */
  videoHref: string;
  /** Relative captions href, or null when the build made none. */
  captionsHref: string | null;
  /** WebVTT source for the transcript, or null. */
  captionsVtt: string | null;
  /** Where "Back to the presentation" goes, or null to leave the link out. */
  productDemoHref: string | null;
}

export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface TranscriptLine {
  /** "0:05", for a reader scanning down the page. Null when the cue had no readable start. */
  at: string | null;
  text: string;
}

const TIMING = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?\s*-->/;

/** "0:05" / "1:42" from a cue's start. Hours only appear when there are any. */
function clockOf(h: string | undefined, m: string, s: string): string {
  const mins = Number(m);
  const secs = s.padStart(2, '0');
  if (h === undefined || Number(h) === 0) return `${mins}:${secs}`;
  return `${Number(h)}:${String(mins).padStart(2, '0')}:${secs}`;
}

/**
 * WebVTT to readable lines. Deliberately small: it reads cue timings and cue text and ignores
 * everything else a .vtt may carry (NOTE blocks, STYLE blocks, cue settings, identifiers), because
 * the transcript only has to be readable, and a parser that tries to be complete is a parser that
 * fails on a file it has not seen.
 */
export function transcriptFromVtt(vtt: string): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  const blocks = vtt.replace(/\r\n/g, '\n').split(/\n{2,}/);
  for (const block of blocks) {
    const rows = block.split('\n').map((r) => r.trim()).filter(Boolean);
    if (rows.length === 0) continue;
    if (/^WEBVTT/.test(rows[0]) || /^(NOTE|STYLE|REGION)\b/.test(rows[0])) continue;
    const timingAt = rows.findIndex((r) => TIMING.test(r));
    if (timingAt === -1) continue;
    const m = TIMING.exec(rows[timingAt]);
    const text = rows.slice(timingAt + 1).join(' ').replace(/<[^>]*>/g, '').trim();
    if (!text) continue;
    lines.push({ at: m ? clockOf(m[1], m[2], m[3]) : null, text });
  }
  return lines;
}

export function walkthroughPlayerHtml(opts: WalkthroughPlayerOpts): string {
  const title = escapeHtml(opts.title);
  const transcript = opts.captionsVtt ? transcriptFromVtt(opts.captionsVtt) : [];

  const track = opts.captionsHref
    ? `<track kind="captions" srclang="en" label="English" default src="${escapeHtml(opts.captionsHref)}">`
    : '';
  // crossorigin only when there is a track to fetch: without a track it would turn the video
  // itself into a CORS request for no reason at all.
  const crossorigin = opts.captionsHref ? ' crossorigin="anonymous"' : '';

  const back = opts.productDemoHref
    ? `<a class="back" href="${escapeHtml(opts.productDemoHref)}">Back to the presentation</a>`
    : '';

  const transcriptHtml = transcript.length
    ? `<section class="t" aria-labelledby="t-h">
      <h2 id="t-h">What it says</h2>
      <ol>${transcript
        .map((l) => `<li>${l.at ? `<span class="at">${escapeHtml(l.at)}</span>` : ''}<span>${escapeHtml(l.text)}</span></li>`)
        .join('')}</ol>
    </section>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} walkthrough</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#0d1b2a;color:#fff;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
header{padding:20px 20px 8px;max-width:1100px;margin:0 auto}
.kicker{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#9fc0d2;font-weight:700}
h1{margin:6px 0 0;font-size:clamp(20px,3.6vw,30px);line-height:1.2}
main{max-width:1100px;margin:0 auto;padding:12px 20px 56px}
video{width:100%;display:block;background:#000;border-radius:12px;box-shadow:0 10px 36px rgba(0,0,0,.45)}
.t{margin-top:28px;background:#fff;color:${INK};border-radius:12px;padding:20px 22px}
.t h2{margin:0 0 12px;font-size:17px;color:${BRAND}}
.t ol{margin:0;padding:0;list-style:none;display:grid;gap:10px}
.t li{display:grid;grid-template-columns:52px 1fr;gap:12px;align-items:baseline}
.at{font-variant-numeric:tabular-nums;font-weight:700;color:${BRAND};font-size:13px}
.back{display:inline-flex;align-items:center;min-height:44px;margin-top:22px;padding:0 18px;border-radius:22px;
background:#fff;color:${INK};font-weight:700;text-decoration:none}
.back:focus-visible{outline:3px solid #9fc0d2;outline-offset:3px}
@media (max-width:520px){.t li{grid-template-columns:44px 1fr}}
</style>
</head>
<body>
<header>
  <div class="kicker">Colaberry Enterprise</div>
  <h1>${title}: your walkthrough</h1>
</header>
<main>
  <video controls preload="metadata" playsinline${crossorigin} src="${escapeHtml(opts.videoHref)}">${track}</video>
  ${transcriptHtml}
  ${back}
</main>
</body>
</html>`;
}
