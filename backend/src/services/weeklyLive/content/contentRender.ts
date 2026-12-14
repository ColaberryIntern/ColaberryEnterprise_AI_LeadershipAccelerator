import { CASE_STEPS, type PlannedShort, type Slot } from '../shorts/shortMix';
import type { ClipMark } from './clipOffsets';
import type { ContentPlan } from './contentPlan';
import { CONTENT_RULES } from '../handoff/contentTodo';

/**
 * The content plan as a page Piyush and Sohail can read (WL6.2). Same shape as briefRender: template
 * literals and a local esc(), no templating library, one self-contained document with its CSS inline so
 * the HTML attachment works offline and the PDF renders identically.
 *
 * It renders what the plan knows and nothing else. Every fact on the page comes from the plan object,
 * which assembled it from tables; where the plan left copy to a human, the page says so in the section
 * that opens the document, because that list is the actual ask. A plan with four blank titles still
 * produces a useful page: it names the four proven things and the four sentences someone owes.
 *
 * The standing rules are imported from contentTodo rather than retyped, so the to-do and this page can
 * never drift apart on the price wording (the drift that reached Piyush on 2026-12-09).
 *
 * Deterministic for the same plan except for `builtAt`, which is printed in the provenance section only.
 * contentFingerprint() deliberately excludes it, so re-rendering an unchanged plan is recognised as the
 * same document rather than a new one.
 */

export interface ContentFacts {
  /** "Ep 4", from the session's week or episode number. */
  episodeLabel: string;
  /** The class title as it was taught. */
  classTitle: string;
  /** The class date in words, e.g. "Mon Dec 14, 2026". */
  airLabel: string;
  /** When the pieces are due, in words. */
  dueLabel: string;
  /** Who the plan is for, in words. Shown so nobody has to guess whose week it is. */
  forWhom: string;
}

const esc = (s: string): string =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

/** A https link, or the plain text when the url is missing or not https. Never emits a bare javascript: href. */
const link = (url: string | null | undefined, text: string): string =>
  url && /^https:\/\//.test(url) ? `<a href="${esc(url)}" rel="noreferrer">${esc(text)}</a>` : esc(text);

const ROLE_WORDS: Readonly<Record<Slot, string>> = {
  A: 'The big swing: a parody of a moment people are already watching',
  B: 'A style we have not tried yet',
  C: 'This week in AI, four stories',
  D: 'The one Short about this week\'s class',
};

export const CSS = `
:root{--bg:#f6f5f3;--card:#fff;--ink:#15171c;--muted:#5d6370;--line:#e6e3de;
--red:#c81e28;--red-soft:#fde8e9;--green:#137a43;--green-soft:#e3f4ea;--amber:#a35a00;--amber-soft:#fdf0dc;
--blue:#1d4fd8;--blue-soft:#e6edfd}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#0f1115;--card:#171a21;--ink:#eef0f4;
--muted:#a3a9b6;--line:#2a2f3a;--red:#ff5a63;--red-soft:#3a1518;--green:#4cc47f;--green-soft:#12301f;
--amber:#f0a646;--amber-soft:#33240d;--blue:#7aa2ff;--blue-soft:#16213f}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,"Segoe UI",sans-serif}
.wrap{max-width:1040px;margin:0 auto;padding:24px 16px 64px}
.eyebrow{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);font-weight:600}
h1{font-size:34px;line-height:1.1;margin:8px 0 10px;font-weight:800;letter-spacing:-.02em}
h2{font-size:22px;margin:0 0 4px;font-weight:800}
h3{font-size:17px;margin:0 0 6px;font-weight:800}
.sub{color:var(--muted);font-size:17px;margin:0;max-width:820px}
.sowhat{color:var(--muted);margin:0 0 16px}
section{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px;margin-top:18px}
nav.jump{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 0}
nav.jump a{font-size:13px;text-decoration:none;color:var(--ink);border:1px solid var(--line);
background:var(--card);padding:6px 12px;border-radius:999px;font-weight:600}
.chip{display:inline-block;font-size:12px;font-weight:700;padding:4px 11px;border-radius:999px;border:1px solid}
.c-green{background:var(--green-soft);color:var(--green);border-color:var(--green)}
.c-red{background:var(--red-soft);color:var(--red);border-color:var(--red)}
.c-amber{background:var(--amber-soft);color:var(--amber);border-color:var(--amber)}
.c-blue{background:var(--blue-soft);color:var(--blue);border-color:var(--blue)}
ul.plain{margin:6px 0 0;padding-left:22px}
ul.plain li{margin-bottom:7px}
.piece{border:1px solid var(--line);border-radius:14px;padding:16px;margin-top:14px}
.piece .top{display:flex;flex-wrap:wrap;gap:10px;align-items:baseline;margin-bottom:8px}
.piece .slot{font-size:22px;font-weight:800;line-height:1}
.blank{color:var(--muted);font-style:italic}
table{border-collapse:collapse;width:100%;font-size:14px;margin:10px 0 0}
th,td{border:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}
th{background:var(--bg);font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
code{background:var(--bg);padding:1px 6px;border-radius:4px;font-size:13.5px}
a{color:var(--blue)}
.foot{margin-top:28px;font-size:13px;color:var(--muted);border-top:1px solid var(--line);padding-top:14px}
@media print{body{background:#fff}section{break-inside:avoid;box-shadow:none}nav.jump{display:none}}
`;

/** Every title and closing line a human still owes, first on the page because it is the ask. */
function owedSection(plan: ContentPlan): string {
  if (!plan.toWrite.length) {
    return `  <section id="owed">
    <h2>Nothing is outstanding</h2>
    <p class="sowhat">Every slot has its title and its closing line. Read the four pieces below and shoot them.</p>
  </section>
`;
  }
  return `  <section id="owed">
    <h2>What someone still owes, before any of this is shot</h2>
    <p class="sowhat">The plan assembled every part that is a fact. These are the parts that are judgement, and it did not invent them.</p>
    <ul class="plain">${plan.toWrite.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
  </section>
`;
}

/** What the mix contract rejected. Omitted entirely when the plan is clean. */
function problemsSection(plan: ContentPlan): string {
  if (!plan.problems.length) return '';
  return `  <section id="problems">
    <h2>What does not meet the week's contract yet</h2>
    <p class="sowhat">Checked against the four-Short mix. A problem here is a reason not to shoot the piece, not a formatting note.</p>
    <ul class="plain">${plan.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
  </section>
`;
}

/** The buzz proof behind a parody slot: both parts of the rule, with the proof links a human must open. */
function buzzBlock(s: PlannedShort): string {
  if (!s.buzz) return '<p class="blank">No buzz check has passed for this slot, so there is no proven trend to build on.</p>';
  const part = (label: string, p: { pass: boolean; days: number; meeting: number; checked: number }): string =>
    `<tr><td>${esc(label)}</td><td>${p.pass ? '<span class="chip c-green">passes</span>' : '<span class="chip c-red">fails</span>'}</td>`
    + `<td>${p.meeting} of ${p.checked} videos at the bar, last ${p.days} days</td></tr>`;
  const proof = s.buzz.topic.proof.concat(s.buzz.likeOurs.proof).slice(0, 5);
  return `<table><thead><tr><th>Part of the rule</th><th>Verdict</th><th>What was found</th></tr></thead><tbody>`
    + part('People are talking about it', s.buzz.topic)
    + part('People watch jokes like ours about it', s.buzz.likeOurs)
    + `</tbody></table>`
    + `<p class="sowhat" style="margin-top:10px">${esc(s.buzz.reason)} ${esc(s.buzz.humanCheck)}</p>`
    + (proof.length
      ? `<ul class="plain">${proof.map((v) => `<li>${link(v.url, v.title)} &middot; ${v.views === null ? 'views hidden' : `${v.views.toLocaleString('en-US')} views`} &middot; ${esc(v.channel)}</li>`).join('')}</ul>`
      : '');
}

/** The four news stories for C, each with the video that proves anyone cares. */
function storiesBlock(s: PlannedShort): string {
  const stories = s.stories || [];
  if (!stories.length) return '<p class="blank">No stories have been judged for this Short yet.</p>';
  const row = (st: NonNullable<PlannedShort['stories']>[number]): string =>
    `<tr><td>${esc(st.kind)}</td><td>${esc(st.label)}</td>`
    + `<td>${st.pass ? '<span class="chip c-green">proven</span>' : '<span class="chip c-red">unproven</span>'}`
    + `${st.fresh ? '' : ' <span class="chip c-amber">not from this week</span>'}</td>`
    + `<td>${st.proof ? `${link(st.proof.url, st.proof.title)}<br>${st.proof.views === null ? 'views hidden' : `${st.proof.views.toLocaleString('en-US')} views`} &middot; ${esc(st.proof.publishedAt.slice(0, 10))}` : '<span class="blank">no video at the bar</span>'}</td></tr>`;
  return `<table><thead><tr><th>Kind</th><th>Story</th><th>Verdict</th><th>Proof video</th></tr></thead><tbody>${stories.map(row).join('')}</tbody></table>`;
}

/** The "make the case" chart: what the parody borrows, and from which proof video, beat by beat. */
function caseBlock(s: PlannedShort): string {
  const c = s.caseChart;
  if (!c) return '';
  const steps = CASE_STEPS.map((label, i) => {
    const step = c.steps[i];
    return `<tr><td>${esc(label)}</td><td>${step ? esc(step.title) : '<span class="blank">blank</span>'}</td><td>${step ? esc(step.text) : ''}</td></tr>`;
  }).join('');
  const trace = c.trace
    .map((r) => `<tr><td><code>${esc(r.time)}</code></td><td>${esc(r.beat)}</td><td>${link(r.proofUrl, r.borrows)}</td><td>${esc(r.why)}</td></tr>`)
    .join('');
  return `<h3 style="margin-top:14px">Make the case</h3>`
    + `<table><thead><tr><th>Step</th><th>In one line</th><th>Detail</th></tr></thead><tbody>${steps}</tbody></table>`
    + (trace ? `<table><thead><tr><th>At</th><th>Beat</th><th>Borrows from</th><th>Why it works</th></tr></thead><tbody>${trace}</tbody></table>` : '');
}

function pieceBlock(s: PlannedShort): string {
  const title = s.title.trim() ? esc(s.title) : '<span class="blank">no title yet</span>';
  const ending = s.ending.trim()
    ? `<p class="sowhat">Ends on: ${esc(s.ending)}</p>`
    : (s.slot === 'D' ? '' : '<p class="sowhat blank">No closing line yet. It has to land on learning or building with AI.</p>');
  const body = s.slot === 'C' ? storiesBlock(s) : s.slot === 'D' ? '' : buzzBlock(s);
  return `    <div class="piece">
      <div class="top"><span class="slot">${esc(s.slot)}</span><h3 style="margin:0">${title}</h3><span class="chip c-blue">${esc(s.role)}</span></div>
      <p class="sowhat">${esc(ROLE_WORDS[s.slot])}</p>
      ${ending}
      ${body}
      ${caseBlock(s)}
    </div>
`;
}

/** The moments tapped during class, converted to offsets in the recording. */
function clipsSection(clips: readonly ClipMark[]): string {
  if (!clips.length) {
    return `  <section id="clips">
    <h2>Clip timecodes</h2>
    <p class="sowhat">No moments were tapped during this class, so there are no offsets to cut from. The whole recording is the only source.</p>
  </section>
`;
  }
  const rows = clips
    .map((c) => `<tr><td><code>${esc(c.timecode)}</code></td><td><code>${esc(c.tapTimecode)}</code></td><td>${esc(c.kind)}</td><td>${c.slideTitle ? esc(c.slideTitle) : '<span class="blank">no slide</span>'}</td></tr>`)
    .join('');
  return `  <section id="clips">
    <h2>Clip timecodes from the class</h2>
    <p class="sowhat">Each moment tapped during class, pulled back by the lead-in so the clip starts before the point is made. Start where the first column says, not where the tap landed.</p>
    <table><thead><tr><th>Start the clip</th><th>The tap</th><th>Kind</th><th>Slide</th></tr></thead><tbody>${rows}</tbody></table>
  </section>
`;
}

export function renderContentPlan(plan: ContentPlan, f: ContentFacts): string {
  const owed = plan.toWrite.length;
  const status = plan.ready
    ? '<span class="chip c-green">ready to shoot</span>'
    : `<span class="chip c-amber">${owed ? `${owed} ${owed === 1 ? 'thing' : 'things'} still owed` : 'does not meet the contract yet'}</span>`;
  const jump = [['owed', 'What is owed'], ...(plan.problems.length ? [['problems', 'Problems']] : []), ['shorts', 'The four Shorts'], ['clips', 'Clip timecodes'], ['rules', 'Rules'], ['flow', 'How this was made']]
    .map(([id, label]) => `<a href="#${id}">${esc(label)}</a>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Weekly Live ${esc(f.episodeLabel)} content plan</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<div class="eyebrow">Weekly Live ${esc(f.episodeLabel)} &middot; content plan</div>
<h1>${esc(f.classTitle)}</h1>
<p class="sub">From the class on ${esc(f.airLabel)}. Pieces are due ${esc(f.dueLabel)}. For ${esc(f.forWhom)}.</p>
<p style="margin:14px 0 0">${status}</p>
<nav class="jump">${jump}</nav>

${owedSection(plan)}${problemsSection(plan)}  <section id="shorts">
    <h2>The four Shorts</h2>
    <p class="sowhat">A and B are parodies that passed the buzz check, C is this week in AI, D is the one Short about the class. Only D carries the class topic.</p>
${plan.shorts.map(pieceBlock).join('')}  </section>

${clipsSection(plan.clips)}  <section id="rules">
    <h2>Rules for every piece</h2>
    <p class="sowhat">These are the same rules as the to-do this plan is attached to. They are read from one place, so the two cannot disagree.</p>
    <ul class="plain">${CONTENT_RULES.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
  </section>

  <section id="flow">
    <h2>How this was made</h2>
    <p class="sowhat">Assembled, not written. Every fact above came from a table the pipeline already filled: the stories from the dated signals and their buzz checks, the trends from the nightly buzz watches, D's subject from the chosen topic, and the timecodes from the moments tapped during class.</p>
    <table><tbody>
      <tr><th>Class session</th><td><code>${esc(plan.sessionId)}</code></td></tr>
      <tr><th>Class date</th><td>${esc(plan.airDate)}</td></tr>
      <tr><th>Class topic</th><td>${esc(plan.classTopic)}</td></tr>
      <tr><th>Built at</th><td>${esc(plan.builtAt)}</td></tr>
    </tbody></table>
  </section>

<div class="foot">Nothing on this page was written by a model pretending to know a number. Where a fact was missing the plan said so rather than filling it in.</div>
</div>
</body>
</html>
`;
}
