/**
 * transform.js — make the Dec 17 Open House deck from the Dec 3 deck as it ran.
 *
 *   node transform.js <dec3-deck.html> <outDir> <backupBase>
 *
 * <dec3-deck.html> is live_sessions.kit_config_json.customDeck.html of the Dec 3 session
 * (adb9de2c-...), the deck that actually ran; its template was never committed, so the shipped
 * deck is the source. <backupBase> is a signed platform-view base URL
 * (https://enterprise.colaberry.ai/api/platform-view/<token>/) for a finished build that has all
 * four surfaces, used as the presenter's fallback links.
 *
 * What changes, and nothing else:
 *   1. Every reference to the Dec 3 session points at tonight's session (live-build frames).
 *   2. The date: title, kicker, the EVERYBODY offer deadline (11:59 PM Central tonight).
 *   3. The ten "Build it" polls carry the NEW question set (questions.json), so anyone who came
 *      on Dec 3 votes on fresh questions. The backend set `dec17` holds the same text; a unit test
 *      fails if the two ever differ.
 *   4. The two "What you built" slides become three, one surface each: the Video, the Product
 *      Demo, the Command Center. Each frames the live-build screen with `show=<surface>`, which
 *      shows "still building" until that surface exists and then the surface itself.
 * The teaching guide is regenerated from the result (same generator as openhouse-nov2026-deck),
 * so deck and guide cannot drift. Lint: planned minutes unchanged from Dec 3, every slide titled and
 * noted, all ten polls carry the new questions, no Dec 3 session id left.
 * Deterministic: the same inputs give the same bytes.
 */
const fs = require('fs');
const path = require('path');

const OLD_SID = 'adb9de2c-a21c-4761-b0fc-4b31fedeab66';
const SID = '2f89f267-6541-4d55-962c-99a9d0abd544';
const QUESTIONS = require('./questions.json');

const [srcPath, outDir, backupBase] = process.argv.slice(2);
if (!srcPath || !outDir || !/^https:\/\/enterprise\.colaberry\.ai\/api\/platform-view\/[^/]+\/$/.test(backupBase || '')) {
  console.error('usage: node transform.js <dec3-deck.html> <outDir> <https://enterprise.colaberry.ai/api/platform-view/<token>/>');
  process.exit(2);
}

const attr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const sq = (s) => s.replace(/&/g, '&amp;').replace(/'/g, '&#39;');
let deck = fs.readFileSync(srcPath, 'utf8');
const must = (from, to, count = 1) => {
  const n = deck.split(from).length - 1;
  if (n !== count) throw new Error(`expected ${count} of ${JSON.stringify(from.slice(0, 80))}, found ${n}`);
  deck = deck.split(from).join(to);
};

/* 1. session */
must(OLD_SID, SID, 3);

/* 2. date */
must('<title>Open House — Dec 3 — The Forward Deployed Engineer</title>', '<title>Open House — Dec 17 — The Forward Deployed Engineer</title>');
must('Open House · Thursday, December 3, 2026', 'Open House · Thursday, December 17, 2026');
must("DEADLINE_ISO = '2026-12-04T05:59:00Z'; // 11:59 PM Central, Thu Dec 3", "DEADLINE_ISO = '2026-12-18T05:59:00Z'; // 11:59 PM Central, Thu Dec 17");

/* 3. the ten questions */
QUESTIONS.forEach((q, i) => {
  const re = new RegExp(`(<section class="slide poll" data-poll="oh-lb-q${i + 1}" data-kind="poll" data-min="1") data-title="[^"]*"\\s+data-q="[^"]*"\\s+data-options='[^']*'`);
  if (!re.test(deck)) throw new Error(`poll oh-lb-q${i + 1} not found`);
  deck = deck.replace(re, `$1 data-title="${attr(`Build it ${i + 1} of 10: ${q.short}`)}"\n  data-q="${attr(q.question)}"\n  data-options='${sq(JSON.stringify(q.options))}'`);
});
must("'Phones out. What business are we building tonight, and who pays for it?'", "'Phones out. Pick tonight's business: who is the customer, and who pays?'");
must('builds it while we keep talking: a Command Center and a working demo.', 'builds it while we keep talking: a Command Center, a product demo and a video walkthrough.');
must('The platform writes the plan, then builds a <b>Command Center</b> and a <b>working demo</b>', 'The platform writes the plan, then builds a <b>Command Center</b>, a <b>product demo</b> and a <b>video</b>');

/* 4. three "What you built" slides */
const start = deck.indexOf('<section class="slide wm" data-min="5" data-title="What you built: the Command Center"');
const end = deck.indexOf('<section class="slide poll" data-poll="oh-raffle-surprise1"');
if (start < 0 || end < start) throw new Error('"What you built" slides not found');
const backup = `<div style="position:absolute;right:2vw;bottom:1.4vh;font-size:12px;opacity:.55" onclick="event.stopPropagation()">Backup build: <a href="${backupBase}walkthrough/" target="_blank" rel="noopener">Video</a> · <a href="${backupBase}product-demo/" target="_blank" rel="noopener">Product Demo</a> · <a href="${backupBase}" target="_blank" rel="noopener">Command Center</a></div>`;
const frame = (show) => `<div onclick="event.stopPropagation()" style="flex:1;min-height:0;margin-top:1.2vh;border-radius:14px;overflow:hidden;box-shadow:var(--shadow);border:1px solid var(--line);background:#fff"><iframe title="Live build" src="https://enterprise.colaberry.ai/open-house/live/${SID}?view=screen&amp;show=${show}" style="width:100%;height:100%;border:0" allow="autoplay; fullscreen; clipboard-write" allowfullscreen></iframe></div>`;
const slide = (min, title, note, kicker, h2, show) => `<section class="slide wm" data-min="${min}" data-title="${attr(title)}" data-note="${attr(note)}">
  <div class="brandbar"><div class="wordmark"></div><span class="bsec">Live · what you built</span></div>
  <div class="kicker">${kicker}</div>
  <h2 style="margin-bottom:.6vh">${h2}</h2>
  ${frame(show)}
  ${backup}
</section>
`;
const fallback = "If the frame still says it is building: 'It is still finishing. Here is one the platform built earlier,' and use the Backup build links in the bottom corner; come back to the live one during Q&A.";
const three =
  slide(2, 'What you built: the Video',
    `THE PAYOFF STARTS HERE. The frame plays the narrated walkthrough of the business the room designed, as soon as it is ready (it appears on its own; no reload). Let it run for a minute. Say: 'Everything you are watching was designed by your votes about an hour ago.' ${fallback}`,
    'Ten votes → a working product', 'What you built: <span class="red">the Video.</span>', 'video')
  + slide(3, 'What you built: the Product Demo',
    `Click through the product demo inside the frame like a customer would: the main screen, one decision it makes, one thing it hands to a person. Say: 'Twelve weeks from now, this is YOUR business, built by you, and it becomes your case study and the first thing on your profile.' ${fallback}`,
    'Click it like a customer would', 'And it works: <span class="red">the Product Demo.</span>', 'product-demo')
  + slide(3, 'What you built: the Command Center',
    `THE MOMENT. Walk the Command Center inside the frame slowly, tying each page back to the room's answers: the Overview (the business the room chose, in its own words), the release plan (this is how real software ships), AI agents (each with one job), Guardrails (what it may never do without a person: point at the room's own answer), the Data model, and Build verification (the tests it has to pass). Say: 'A prompt could never give you this. This is a system, and building systems like this is the job.' ${fallback}`,
    'Behind the product: the system', 'What runs it: <span class="red">the Command Center.</span>', 'command-center');
deck = deck.slice(0, start) + three + deck.slice(end);

/* ---- parse + lint (same rules as openhouse-nov2026-deck/build.js) ---- */
const decode = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const slides = [];
const re = /<section class="slide([^"]*)"([\s\S]*?)>/g;
let m;
while ((m = re.exec(deck))) {
  const attrs = {};
  m[2].replace(/data-([a-z]+)=(?:"([^"]*)"|'([^']*)')/g, (_, k, a, b) => { attrs[k] = decode(a != null ? a : b); return ''; });
  slides.push({ cls: m[1].trim(), ...attrs });
}
const bad = [];
const minutes = slides.reduce((n, s) => n + Number(s.min || 0), 0);
// The Dec 3 deck's own planned minutes (it ran over its 60-minute label); the swap must not change it.
const srcMinutes = (fs.readFileSync(srcPath, 'utf8').match(/<section class="slide[^>]*?data-min="(\d+)"/g) || [])
  .reduce((n, t) => n + Number(t.match(/data-min="(\d+)"/)[1]), 0);
if (minutes !== srcMinutes) bad.push(`run time is ${minutes} min, the Dec 3 deck planned ${srcMinutes}`);
slides.forEach((s, k) => {
  if (!s.title || !s.note) bad.push(`slide ${k + 1} missing title or note`);
  if (s.poll) JSON.parse(s.options);
});
QUESTIONS.forEach((q, i) => {
  const s = slides.find((x) => x.poll === `oh-lb-q${i + 1}`);
  if (!s || s.q !== q.question || JSON.stringify(JSON.parse(s.options)) !== JSON.stringify(q.options)) bad.push(`oh-lb-q${i + 1} does not carry the new question`);
});
if (deck.includes(OLD_SID)) bad.push('Dec 3 session id still present');
if (bad.length) { console.error('LINT FAIL\n  ' + bad.join('\n  ')); process.exit(1); }

/* ---- teaching guide ---- */
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let clock = 0;
const rows = slides.map((s, k) => {
  const at = clock; clock += Number(s.min || 0);
  let pollHtml = '';
  if (s.poll) {
    const opts = JSON.parse(s.options);
    pollHtml = `<div class="q"><b>On their phones:</b> ${esc(s.q)}<ol type="A">${opts.map((o, j) =>
      `<li${String(j) === s.answer && !s.raffle ? ' class="right"' : ''}>${esc(o)}</li>`).join('')}</ol>`
      + `<div class="how">Controls: <b>Lock vote</b> → <b>Reveal</b>${s.raffle ? ` → <b>Draw winner</b> × ${esc(s.raffle)}` : ''}. Bars move live as votes land.</div></div>`;
  }
  const tag = s.poll ? (s.raffle ? 'LIVE DRAW' : s.kind === 'trivia' ? 'TRIVIA' : s.kind === 'prediction' ? 'PREDICTION' : 'POLL') : s.cls.includes('statement') ? 'STATEMENT' : s.oh === 'lobby' ? 'CHECK-IN' : 'SLIDE';
  return `<section class="row${s.poll ? ' poll' : ''}"><div class="when">${Math.floor(at)}:00<span>~${esc(s.min)} min</span></div>`
    + `<div class="body"><div class="tag">${tag} · slide ${k + 1}</div><h2>${esc(s.title)}</h2><p class="note">${esc(s.note)}</p>${pollHtml}</div></section>`;
}).join('\n');
const guide = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Teaching Guide — Open House, Dec 17</title><style>
:root{--cherry:#FB2832;--ink:#1a202c;--muted:#64748b;--line:#e8e2de;--leaf:#5BA63C}
*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI",Roboto,Arial,sans-serif;color:var(--ink);background:#faf7f5}
header{background:var(--ink);color:#fff;padding:28px 6vw}header h1{margin:0;font-size:30px}header p{margin:8px 0 0;color:#cbd5e1;line-height:1.5}
main{max-width:980px;margin:0 auto;padding:24px 16px 80px}
.brief{background:#fff;border:1.5px solid var(--line);border-left:6px solid var(--cherry);border-radius:14px;padding:18px 22px;margin-bottom:22px;line-height:1.55}
.brief li{margin:4px 0}
.row{display:grid;grid-template-columns:90px 1fr;gap:18px;background:#fff;border:1.5px solid var(--line);border-radius:14px;padding:16px 18px;margin:12px 0}
.row.poll{border-color:#c9b8f0;background:#fbf9ff}
.when{font:700 20px Consolas,monospace;color:var(--cherry)}.when span{display:block;font:600 12px "Segoe UI",sans-serif;color:var(--muted);margin-top:4px}
.tag{font-size:11px;font-weight:800;letter-spacing:2px;color:var(--muted)}h2{margin:4px 0 8px;font-size:20px}
.note{margin:0;line-height:1.6;font-size:15.5px}.q{margin-top:10px;padding:10px 14px;background:#fff;border:1px dashed #c9b8f0;border-radius:10px;font-size:14.5px}
.q li.right{color:var(--leaf);font-weight:700}.q li.right::after{content:"  ✓ correct"}.how{margin-top:6px;color:var(--muted);font-size:13px}
@media print{body{background:#fff}.row{break-inside:avoid}}
</style></head><body>
<header><h1>Teaching Guide · Open House · Thursday, Dec 17 · ${minutes} minutes planned</h1>
<p>"Colaberry Forward Deployed AI Engineer Accelerator Open House" · ${slides.length} slides · ${slides.filter((s) => s.poll).length} live questions and draws · ten NEW build questions (fresh for anyone who came on Dec 3). Generated from the deck itself: every note below is the note on that slide.</p></header>
<main>
<div class="brief"><b>Before you start</b><ul>
<li>Open with <b>▶ Present</b> (top-right pill says <b>LIVE</b>). <b>🎓 Rehearse</b> runs the same deck with live voting off.</li>
<li>Keys: <b>→ / ←</b> move · <b>N</b> toggles these notes on screen · <b>Q</b> jumps back to the QR slide.</li>
<li>Be signed in as admin in the presenting browser: the "Approve it" slide's Approve and build button only shows for an admin.</li>
<li>The build takes about 25 minutes. The Video, Product Demo and Command Center slides each fill in on their own the moment that piece is ready; the video comes last.</li>
<li>Pricing order: <b>$149/mo billed annually</b> first and alone. $199 month-to-month only if someone pushes back. Never the banned price word: say "$0 to start" or "no card needed" (TWC rule).</li>
</ul></div>
${rows}
</main></body></html>`;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'deck.html'), deck);
fs.writeFileSync(path.join(outDir, 'guide.html'), guide);
console.error(`BUILD OK  slides=${slides.length} polls=${slides.filter((s) => s.poll).length} minutes=${minutes} deck=${(deck.length / 1024).toFixed(0)}KB guide=${(guide.length / 1024).toFixed(0)}KB`);
