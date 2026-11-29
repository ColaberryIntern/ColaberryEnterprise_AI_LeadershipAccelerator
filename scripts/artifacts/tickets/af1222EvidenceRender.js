/**
 * The one-page visual and the evidence document for AF12.22, built from a builder's own words.
 *
 * The visual carries the mapping: which of her ten questions this ticket is actually about. The
 * document carries both emails verbatim, so the ticket holds the evidence rather than a summary
 * of it that nobody can check.
 */
const D = require('./af1222EvidenceData');
const { TOKENS, SEV, esc, baseCss } = require('../artifactTheme');

function shell({ title, body, extraCss = '' }) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${baseCss()}${extraCss}</style></head><body>${body}</body></html>`;
}

const foot = () => `AF12.22 &middot; Agent Factory &middot; builder evidence from ${esc(D.BUILDER)}, `
  + `${esc(D.DOMAIN)} domain &middot; board measured ${esc(D.MEASURED_ON)}`;

const boardHtml = () => `<div class="rungs">${D.BOARD.map(([rung, status, note]) => {
  const tone = status === 'complete' ? SEV.ok : status === 'in_progress' ? SEV.watch : TOKENS.MUTED;
  return `<div class="rung" style="border-left-color:${tone}">
    <div class="r">${esc(rung)}</div>
    <div class="s" style="color:${tone}">${esc(status)}</div>
    <div class="n">${esc(note)}</div></div>`;
}).join('')}</div>`;

const mappingHtml = () => `<table class="map"><tbody>${D.MAPPING.map(([q, owner, isThis, why]) => `
  <tr class="${isThis ? 'hit' : ''}">
    <td class="q">${esc(q)}</td>
    <td class="o"><span class="chip" style="background:${isThis ? SEV.bad : TOKENS.MUTED}">${esc(owner)}</span></td>
    <td class="w">${esc(why)}</td>
  </tr>`).join('')}</tbody></table>`;

const graderHtml = () => `<table class="map"><tbody>${D.GRADER_WANTS.map(([what, where, told]) => `
  <tr><td class="q">${esc(what)}</td><td class="o">${esc(where)}</td>
  <td class="w" style="color:${SEV.bad}">${esc(told)}</td></tr>`).join('')}</tbody></table>`;

const VISUAL_CSS = `
  body { font-size: 9.1pt; }
  h1 { font-size: 15pt; }
  h2 { font-size: 9.5pt; margin: 8px 0 3px; }
  .rule { margin: 6px 0 8px; }
  .takeaway { padding: 7px 11px; margin-bottom: 8px; }
  .takeaway .headline { font-size: 11pt; }
  .rungs { display: flex; gap: 4px; margin: 4px 0 8px; }
  .rung { flex: 1; border: 1px solid ${TOKENS.BORDER}; border-left-width: 4px; border-radius: 4px;
    padding: 4px 6px; background: #fff; }
  .rung .r { font-size: 7pt; font-weight: 700; font-family: Consolas, monospace; }
  .rung .s { font-size: 7.4pt; font-weight: 700; }
  .rung .n { font-size: 6.5pt; color: ${TOKENS.MUTED}; line-height: 1.2; }
  .map { width: 100%; border-collapse: collapse; margin: 2px 0 0; }
  .map td { font-size: 7.6pt; padding: 3px 6px; border-bottom: 1px solid ${TOKENS.BORDER};
    vertical-align: top; }
  .map tr.hit td { background: #FFF0F1; }
  .map td.q { font-weight: 700; width: 36%; }
  .map td.o { width: 92px; }
  .map td.w { color: ${TOKENS.MUTED}; }
  .chip { color: #fff; border-radius: 3px; padding: 1px 6px; font-size: 6.8pt; font-weight: 700; }
  .tiny { font-size: 7.1pt; color: ${TOKENS.MUTED}; margin-top: 6px; line-height: 1.35; }
  .tiny b { color: ${TOKENS.CHERRY_DEEP}; }
`;

function buildVisual() {
  const body = `
  <h1>A builder asked, unprompted, the question this ticket says we never answer</h1>
  <div class="meta">${foot()}</div>
  <div class="rule"></div>
  <div class="takeaway">
    <div class="label">The evidence</div>
    <div class="headline">Two of her ten questions are AF12.22 word for word: does my register count
    as the outcome, and where does it go.</div>
    <div>She asked them before starting work, twice in one day, and held her findings provisional
    while she waited.</div>
  </div>

  <h2>Her board, measured ${esc(D.MEASURED_ON)}: she is working a rung that has not started</h2>
  ${boardHtml()}

  <h2>Her ten questions, and who each one actually belongs to</h2>
  ${mappingHtml()}

  <h2>What the grader will actually look for, which nobody has told her</h2>
  ${graderHtml()}

  <div class="tiny">Most of what she asks is domain judgment and is correctly her manager's to give.
  Only two of the ten are the platform's fault, and they are the two this ticket names. The sharp
  part is the sequence: she answered step 0.1 by email yesterday and it cannot be credited, she is
  working step 1 today on a rung the board reads as <b>not started</b>, and she is asking where to
  put the result because nothing has told her. <b>She is doing everything right and none of it
  counts.</b></div>`;
  return shell({ title: 'AF12.22 builder evidence', body, extraCss: VISUAL_CSS });
}

const DOC_CSS = `
  h2 { margin-top: 17px; }
  h3 { font-size: 10pt; margin: 14px 0 4px; color: ${TOKENS.CHERRY_DEEP}; }
  table { width: 100%; }
  ol li, ul li { margin-bottom: 4px; }
  blockquote { margin: 6px 0 6px 0; padding: 8px 12px; border-left: 3px solid ${TOKENS.BORDER};
    background: #FAFBFC; font-size: 9.2pt; }
  .hdr { font-size: 8.4pt; color: ${TOKENS.MUTED}; margin-bottom: 4px; }
`;

const emailOneHtml = () => `
  <h3>Email one</h3>
  <div class="hdr">${esc(D.EMAIL_ONE.when)} &middot; to ${esc(D.EMAIL_ONE.to)} &middot;
  subject: ${esc(D.EMAIL_ONE.subject)}</div>
  <blockquote>${esc(D.EMAIL_ONE.lead)}
  <ol>${D.EMAIL_ONE.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>
  ${esc(D.EMAIL_ONE.closing)}</blockquote>`;

const emailTwoHtml = () => `
  <h3>Email two, the same day, after no answer arrived</h3>
  <div class="hdr">${esc(D.EMAIL_TWO.when)} &middot; to ${esc(D.EMAIL_TWO.to)} &middot;
  subject: ${esc(D.EMAIL_TWO.subject)}</div>
  <blockquote>${esc(D.EMAIL_TWO.lead)}
  <ul>${D.EMAIL_TWO.sections.map(([h, t]) => `<li><strong>${esc(h)}.</strong> ${esc(t)}</li>`).join('')}</ul>
  ${esc(D.EMAIL_TWO.closing)}</blockquote>`;

function buildDocument() {
  const boardRows = D.BOARD.map(([r, s, n]) =>
    `<tr><td class="p">${esc(r)}</td><td><strong>${esc(s)}</strong></td><td>${esc(n)}</td></tr>`).join('');
  const mapRows = D.MAPPING.map(([q, owner, isThis, why]) =>
    `<tr><td>${esc(q)}</td><td><strong>${esc(owner)}</strong></td><td>${esc(why)}</td></tr>`
    + (isThis ? '' : '')).join('');
  const graderRows = D.GRADER_WANTS.map(([w, where, told]) =>
    `<tr><td>${esc(w)}</td><td>${esc(where)}</td><td>${esc(told)}</td></tr>`).join('');

  const body = `
  <h1>A builder asked, unprompted, the question this ticket says we never answer</h1>
  <div class="meta">${foot()}</div>
  <div class="rule"></div>
  <div class="takeaway">
    <div class="label">Takeaway</div>
    <div class="headline">Two of her ten questions are AF12.22 word for word: does my register count
    as the outcome, and where does it go.</div>
    <div>Filed here as evidence. Nothing in this document is a decision, and nothing in it has been
    answered to her.</div>
  </div>

  <h2>Why this is on AF12.22 rather than anywhere else</h2>
  <p>AF12.22's acceptance reads: for each of the seven rungs, the instruction a builder reads names
  the exact artifact, in the exact place, that the grader will look for. That is an argument about
  the platform until a builder asks the question herself. On 28 Nov 2026 ${esc(D.BUILDER)} asked it
  twice in one day, before starting work, and held her findings provisional while she waited for an
  answer that is not hers to produce.</p>

  <h2>The emails, verbatim</h2>
  <p>Trimmed only of greeting and signature. Her email address is deliberately not recorded: this
  ticket needs the questions, not the address.</p>
  ${emailOneHtml()}
  ${emailTwoHtml()}

  <h2>Her ten questions, and who each one belongs to</h2>
  <p>Most of this is domain judgment and is correctly her manager's to give. Only two are the
  platform's fault.</p>
  <table><thead><tr><th>Question</th><th>Belongs to</th><th>Why</th></tr></thead>
  <tbody>${mapRows}</tbody></table>

  <h2>Her board, measured in accelerator_prod on ${esc(D.MEASURED_ON)}</h2>
  <p>She is working a rung the board reads as not started, on a capability whose first rung carries
  no credit, having answered that first rung by email the day before.</p>
  <table><thead><tr><th>Rung</th><th>Status</th><th>Note</th></tr></thead>
  <tbody>${boardRows}</tbody></table>

  <h2>What the grader will actually look for</h2>
  <p>Read from the verifier on origin/main, not from the instructions she was given. Every one of
  these lives in HER repository, and none of them has been named to her.</p>
  <table><thead><tr><th>Evidence</th><th>Where</th><th>Told?</th></tr></thead>
  <tbody>${graderRows}</tbody></table>

  <h2>What this does not establish</h2>
  <ul>
    <li>It does not say her manager is slow. The second email went out the same day as the first,
    on a Saturday, and the questions in it are real ones that take thought to answer.</li>
    <li>It does not establish that her work is wrong. Nobody has graded it, which is the point.</li>
    <li>It does not decide anything. Whether an emailed answer counts, and whether the instructions
    change or a second evidence channel is built, are both open and both yours.</li>
  </ul>`;

  return shell({ title: 'AF12.22 builder evidence document', body, extraCss: DOC_CSS });
}

module.exports = { buildVisual, buildDocument };
