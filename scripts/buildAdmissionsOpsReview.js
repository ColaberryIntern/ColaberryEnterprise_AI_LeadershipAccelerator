// Builds docs/ADMISSIONS_OPS_REVIEW.html (screenshot-review pattern: see it / what shipped / possible changes / verdict + notes, compile + reset).
// Usage: node scripts/buildAdmissionsOpsReview.js   (AO9.5; screenshots come from tests/systemV2/admissions-ops/admissionsOps.e2e.js with SHOT_DIR=docs/screenshots/2026-11-30-admissions-ops-local)
const fs = require('fs'); const path = require('path');
const root = process.argv[2] || path.join(__dirname, '..'); const SHOTS = 'screenshots/2026-11-30-admissions-ops-local';
const LIVE = 'https://enterprise.colaberry.ai/admin/admissions-ops';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const STOPS = [
  ['today', 'Today', '', ['Morning briefing from AURA, with Review approvals and Ask AURA', 'Enrollment target card (confirmed paid against target)', 'Needs-attention queue: every row names what it checked and when', 'Section filters with counts; Not checked today; Connected systems'], ['The briefing is empty until recipients are set in Setup (decision D5)', 'With no live data, production shows "Nothing needs attention", never the sample']],
  ['admissions', 'Admissions', '/admissions', ['Lifecycle counts from GHL and the platform, each with its source', 'Follow-ups due, Open House, Exceptions today', 'Links to the existing Leads and Pipeline pages (unchanged)'], ['GHL pipeline stage is not read yet (decision D6)']],
  ['students', 'Students', '/students', ['Filterable list: Academic, Contract, Financial, Placement as four separate statuses', 'Saved views', 'Possible duplicates waiting for a decision'], ['The list is still the labelled sample; search above it is live', 'Should the list read real students next?']],
  ['student360', 'Student 360', '/students/sample-renee-okafor', ['Four status cards, each with its source and last sync', 'Full history with per-source filters', 'What is verified vs not known; identity and match', 'Find in other systems, then Same person / Not this student (real students)'], ['Grew out of the existing person profile; /admin/people is unchanged']],
  ['academics', 'Academics', '/academics', ['Cohorts in class or starting in 30 days', 'Students who need a nudge', 'Completion, student status, AI membership'], []],
  ['payments', 'Payments', '/payments', ['Reconciliation of PaySimple against the platform, run on open', 'Failed recurring payments', 'Decisions waiting in Approvals; who is on which plan'], ['There is no "run" button; it reconciles every time the page opens']],
  ['tfcAudit', 'TFC audit', '/payments/tfc-audit', ['Upload the TFC CSV export; stored once per file', 'Exceptions to resolve, accounts, snapshots'], ['TFC by API instead of CSV (decision D2)']],
  ['support', 'Support', '/support', ['Open tickets about students; paid but no access', 'How a paid student without access gets resolved'], ['Zendesk is Not connected (decision D2)']],
  ['communications', 'Communications', '/communications', ['GHL conversations with Unanswered and channel filters', 'Draft, Check before sending, Send to Approvals; nothing is sent'], ['Taiwo\'s Gmail is not read (decision D2)']],
  ['compliance', 'Compliance', '/compliance', ['Agency requests log (no duplicates)', 'Invoiced enrollments; missing documents (named staff)', 'Verification letter built only from records'], []],
  ['reports', 'Reports', '/reports', ['Daily, weekly and monthly runs, rebuilt safely; approved periods frozen', 'Each figure with its change and source'], ['The existing Reports page is linked, not replaced (decision D1)']],
  ['weeklyReport', 'Weekly Opportunity Report', '/reports/weekly-opportunity', ['What happened, decisions for leadership, against target, sources', 'Send to leadership for approval (once per week)'], []],
  ['agent', 'Ask AURA', '/agent', ['Current mode with Stop in Guide mode', 'What you can ask, by area and level', 'Your last run as a trail; the ten investigation steps; done today', 'The five levels of what AURA may do'], ['No Answer/Guide/Operate picker: Operate is not built (decision D4)']],
  ['approvals', 'Approvals', '/approvals', ['Waiting / Approved / Held', 'Each item: level, why, draft, records read', 'Level 5 (money) needs leadership; approving sends nothing'], []],
  ['knowledge', 'Knowledge', '/knowledge', ['Policy lookup that says "Not known" rather than guess', 'Versioned documents; leadership approves or retires', 'Saved findings'], []],
  ['setup', 'Setup', '/setup', ['Connected systems with Check now', 'Enrollment target; alert thresholds; briefing schedule', 'AURA controls: Guide per person, off for everyone', 'Audit log of every agent request'], ['Add briefing recipients here (decision D5)']],
];
const EXTRA = [['approvals-decided', 'Approvals, after Approve', 'The decided item: "Approved by …. Nothing was sent."'], ['guide-after-stop', 'Guide, after Stop', 'The screen after Stop: back in Answer mode, the next move refused.']];
const has = (f) => fs.existsSync(path.join(root, 'docs', SHOTS, f));
const missing = [];
const shot = (f, alt, cls) => { if (!has(f)) missing.push(f); return `<a href="${SHOTS}/${f}" target="_blank" rel="noopener"><img class="${cls}" src="${SHOTS}/${f}" alt="${esc(alt)}" loading="lazy"></a>`; };
const stop = ([id, label, p, shipped, changes], i) => `
<section class="stop" data-stop="${id}" id="s-${id}">
  <h2><span class="n">${i + 1}</span>${esc(label)} <code>${esc('/admin/admissions-ops' + p)}</code></h2>
  <h3>① See it</h3>
  <div class="frames"><figure class="frame wide">${shot(`1280-${id}.png`, `${label} at 1280 px`, 'd')}<figcaption>Desktop, 1280 px</figcaption></figure>
  <figure class="frame phone">${shot(`390-${id}.png`, `${label} at 390 px`, 'm')}<figcaption>Phone, 390 px</figcaption></figure></div>
  <p><a class="btn" href="${LIVE}${esc(p)}" target="_blank" rel="noopener">Open live in a new tab</a></p>
  <h3>② What shipped here</h3><ul>${shipped.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
  <h3>③ Possible changes</h3>${changes.length ? `<ul class="checks">${changes.map((c, k) => `<li><label><input type="checkbox" data-k="${id}-c${k}" data-text="${esc(c)}"> ${esc(c)}</label></li>`).join('')}</ul>` : '<p class="muted">Nothing pre-flagged.</p>'}
  <h3>④ Your verdict + notes</h3>
  <div class="verdict">${[['good', '👍 Good'], ['tweak', '⚠ Needs changes'], ['wrong', '✕ Wrong']].map(([v, t]) => `<label><input type="radio" name="v-${id}" value="${v}"> ${t}</label>`).join('')}</div>
  <textarea data-notes="${id}" rows="3" placeholder="Notes on ${esc(label)}"></textarea>
</section>`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Admissions &amp; Ops workspace: review (Releases 1 to 4)</title>
<style>
:root{--ink:#1a2233;--muted:#5b6578;--line:#d9dee7;--bg:#f5f7fa;--card:#fff;--accent:#1f4e8c;--warn:#8a5a00}
*{box-sizing:border-box}body{margin:0;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:1180px;margin:0 auto;padding:32px 20px 80px}h1{font-size:28px;margin:0 0 6px}h2{font-size:21px;margin:0 0 12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
h2 code{font-size:13px;color:var(--muted);font-weight:400}h3{font-size:15px;margin:18px 0 8px;color:var(--accent)}
.n{background:var(--accent);color:#fff;border-radius:50%;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;font-size:14px}
.lead{font-size:18px;color:var(--ink);background:var(--card);border-left:4px solid var(--accent);padding:14px 18px;border-radius:6px}
.note{background:#fff8e6;border:1px solid #f0d9a0;color:#5a4300;padding:12px 16px;border-radius:6px}
.stop,.box{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:22px;margin:22px 0}
.frames{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}.frame{margin:0;background:#1b2130;padding:8px;border-radius:8px}
.frame figcaption{color:#c9d1e0;font-size:12px;padding-top:6px}.frame img{display:block;max-width:100%;border-radius:4px}
.wide{flex:1 1 620px;min-width:0}.phone{flex:0 0 220px}.phone img{width:204px}.wide img.d{max-height:560px;object-fit:cover;object-position:top;width:100%}
.btn{display:inline-block;background:var(--card);border:1px solid var(--accent);color:var(--accent);padding:6px 12px;border-radius:6px;text-decoration:none;font-size:14px}
.btn.primary{background:var(--accent);color:#fff}.muted{color:var(--muted)}ul.checks{list-style:none;padding:0}
.verdict{display:flex;gap:18px;flex-wrap:wrap;margin-bottom:8px}textarea{width:100%;font:inherit;padding:8px;border:1px solid var(--line);border-radius:6px}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;border-bottom:1px solid var(--line);padding:8px;vertical-align:top}
nav.toc{display:flex;flex-wrap:wrap;gap:6px}nav.toc a{font-size:13px;padding:3px 8px;border:1px solid var(--line);border-radius:12px;text-decoration:none;color:var(--accent);background:#fff}
pre#out{white-space:pre-wrap;background:#1b2130;color:#e6ebf5;padding:14px;border-radius:8px;min-height:60px}
</style></head><body><main>
<h1>Admissions &amp; Ops workspace: review</h1>
<p class="muted">Releases 1 to 4, live at <a href="${LIVE}">enterprise.colaberry.ai/admin/admissions-ops</a>. Release 4: PR #4524, merged 2026-11-30 as 7564d6845, production verifier PASS. Session CC-20261127-jgh1.</p>
<p class="lead">All 16 screens are built and live. Each stop below shows the screen, says what shipped, flags what might change, and asks for your verdict. Press <b>Compile</b> at the bottom to turn your answers into one message for the next build.</p>
<p class="note"><b>About these screenshots.</b> They were taken on 2026-11-30 by the browser test (41 of 41 checks passing) on a local copy running the release code, signed in as a made-up test owner, so every name is sample data. They were not taken on production because the saved admin session had expired and Claude may not create a production session. "Open live" opens the real screen.</p>
<nav class="toc">${STOPS.map(([id, l], i) => `<a href="#s-${id}">${i + 1}. ${esc(l)}</a>`).join('')}<a href="#decisions">Decisions</a></nav>
${STOPS.map(stop).join('')}
<section class="box"><h2>Two moments that matter</h2><div class="frames">${EXTRA.map(([f, l, c]) => `<figure class="frame wide">${shot(`${f}.png`, l, 'd')}<figcaption>${esc(l)}: ${esc(c)}</figcaption></figure>`).join('')}</div></section>
<section class="box" id="decisions"><h2>Decisions for milestone M4</h2>
<table><thead><tr><th>#</th><th>Decision</th><th>Recommendation</th><th>Your call</th></tr></thead><tbody>
${[['D1', 'Fold the ten old pages into the workspace', 'Page by page after 30 days of use; start with Refunds and Reports'], ['D2', 'Connect the remaining systems', 'Zendesk, then Taiwo\'s Gmail, then TFC by API if offered; Retool and Sheets only when a task needs them'], ['D3', 'The agent\'s identity', 'Keep acting as the signed-in person until Operate is approved'], ['D4', 'Operate mode', 'Not yet; review after 30 days of Guide logs'], ['D5', 'Morning briefing recipients', 'Ali and Taiwo (in-app only)'], ['D6', 'Read the GHL pipeline stage', 'Yes, a small ticket']].map(([d, q, r]) => `<tr><td>${d}</td><td>${esc(q)}</td><td>${esc(r)}</td><td><select data-dec="${d}"><option value="">Choose</option><option>Agree</option><option>Disagree</option><option>Discuss</option></select></td></tr>`).join('')}
</tbody></table></section>
<section class="box"><h2>Compile</h2><p><button class="btn primary" id="compile">Compile my review</button> <button class="btn" id="copy">Copy</button> <button class="btn" id="reset">Reset</button></p><pre id="out"></pre></section>
</main>
<script>
const KEY='admissionsOpsReview.v1';const all=()=>[...document.querySelectorAll('input,textarea,select')];
const save=()=>{const s={};all().forEach(e=>{const k=e.dataset.k||e.dataset.notes||e.dataset.dec||(e.type==='radio'&&e.checked?e.name:null);if(!k)return;s[k]=e.type==='checkbox'?e.checked:e.value;});localStorage.setItem(KEY,JSON.stringify(s));};
const load=()=>{const s=JSON.parse(localStorage.getItem(KEY)||'{}');all().forEach(e=>{if(e.dataset.k)e.checked=!!s[e.dataset.k];else if(e.dataset.notes)e.value=s[e.dataset.notes]||'';else if(e.dataset.dec)e.value=s[e.dataset.dec]||'';else if(e.type==='radio')e.checked=s[e.name]===e.value;});};
document.addEventListener('change',save);document.addEventListener('input',save);load();
document.getElementById('compile').onclick=()=>{const L=['# Admissions & Ops review (Releases 1 to 4)',''];
document.querySelectorAll('.stop').forEach(st=>{const id=st.dataset.stop,t=st.querySelector('h2').childNodes[1].textContent.trim();const v=st.querySelector('input[type=radio]:checked');const c=[...st.querySelectorAll('input[type=checkbox]:checked')].map(x=>x.dataset.text);const n=st.querySelector('textarea').value.trim();
if(!v&&!c.length&&!n)return;L.push('## '+t+(v?' ('+v.parentNode.textContent.trim()+')':''));c.forEach(x=>L.push('- Change: '+x));if(n)L.push('- Notes: '+n);L.push('');});
const d=[...document.querySelectorAll('select[data-dec]')].filter(s=>s.value).map(s=>'- '+s.dataset.dec+': '+s.value);if(d.length){L.push('## Decisions');L.push(...d);}
document.getElementById('out').textContent=L.length>2?L.join('\\n'):'Nothing marked yet.';};
document.getElementById('copy').onclick=()=>navigator.clipboard.writeText(document.getElementById('out').textContent);
document.getElementById('reset').onclick=()=>{if(!confirm('Clear every answer?'))return;localStorage.removeItem(KEY);all().forEach(e=>{if(e.type==='checkbox'||e.type==='radio')e.checked=false;else e.value='';});document.getElementById('out').textContent='';};
</script></body></html>`;
if (missing.length) { console.error('missing screenshots: ' + missing.join(', ')); process.exit(1); }
fs.writeFileSync(path.join(root, 'docs', 'ADMISSIONS_OPS_REVIEW.html'), html);
console.log('wrote docs/ADMISSIONS_OPS_REVIEW.html', html.length, 'bytes;', STOPS.length, 'stops;', STOPS.length * 2 + EXTRA.length, 'images');
