/**
 * RND-32 closeout artifacts: the enterprise path for the product demo, verified rather than built.
 *
 * RND-32 was phase 2 of 2: make a `setupMode: 'platform'` build produce all three surfaces instead
 * of two. It was filed on 11 Dec and deliberately not attempted from this session, because adding a
 * route kind to a closed vocabulary plus an upload contract entry is a contract change. Another
 * session shipped it in `65411bd05` ("Platform build makes the product demo too: a client intake now
 * yields all three surfaces"), so closing it meant verifying someone else's work.
 *
 * THE VERIFICATION IS THREE LAYERS, because the ticket's own watcher comments insist on the
 * distinction: merged is not deployed, and deployed is not working.
 *   1. code on main at c01010829
 *   2. the same symbols present in the RUNNING production image, read out of /app/dist
 *   3. behavior: one project holds all three artifacts, written in the same transaction today
 *
 * Four of the ticket's five bullets hold. The fifth asked for a third share token beside
 * `share_token` and `demo_share_token`; the mechanism that shipped makes it redundant, and the
 * record says so rather than calling the bullet done. The residual is named, not buried.
 *
 * Every figure here was read from production or from main, never carried from the ticket.
 *
 * Usage:
 *   ARTIFACT_CHROMIUM="<path to msedge.exe>" node scripts/artifacts/buildRnd32Artifacts.js
 */
const path = require('path');
const fs = require('fs');
const { renderPdf, htmlDoc } = require('./renderArtifactPdf');
const { TOKENS, SEV, esc, baseCss, barChart } = require('./artifactTheme');

const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'RND32-VERIFIED-2026-12-12');
fs.mkdirSync(OUT, { recursive: true });

const MAIN = 'c01010829';
const PROJECT = 'a7df001e';
const BUILT_AT = '2026-12-12T13:50:38Z';

/* ---------------------------------------------------------------- artifact 1: the one-pager */

const visual = () => {
  const sizes = barChart({
    rows: [
      { label: 'command_center', value: 163308, display: '163,308 bytes', color: SEV.ok },
      { label: 'demo', value: 161237, display: '161,237 bytes', color: SEV.ok },
      { label: 'product_demo', value: 48946, display: '48,946 bytes', color: TOKENS.CHERRY },
    ],
    max: 163308,
    width: 660,
    barH: 22,
    gap: 9,
    labelW: 150,
  });

  const body = `
<h1>RND-32 holds: an enterprise intake now yields all three surfaces</h1>
<p class="lede">Verified, not built. Another session shipped this in <code>65411bd05</code>, so
closing it meant checking someone else's work in three layers: on main, in the running image, and
in what a real run actually produced.</p>

<div class="band ok"><strong>BEHAVIOR, NOT JUST CODE.</strong> One project holds all three
artifacts at version 1, written in the same transaction at ${BUILT_AT}. A platform build produced
a product demo in production today.</div>

<h2>What that run produced, project ${PROJECT}</h2>
${sizes}
<p class="note">Read from <code>platform_build_artifacts</code> on the production database.
Across all projects: 21 command_center, 19 demo, 1 product_demo, the last of which is this one.
A single product demo is what a feature shipped today should look like.</p>

<h2>The ticket's five bullets</h2>
<table>
<tr><th style="width:52px"></th><th>Asked for</th><th>State</th></tr>
<tr class="ok"><td><strong>1</strong></td><td>Product demo brief in <code>prompts.ts</code></td>
<td>HOLDS. Brief 3, writes <code>product-demo/index.html</code> only.</td></tr>
<tr class="ok"><td><strong>2</strong></td><td>Validated in <code>uploadContract.ts</code> with its
own byte ceiling</td><td>HOLDS. 250,000 bytes, plus HTML sniffing and a refusal of any
<code>&lt;img&gt;</code> element.</td></tr>
<tr class="ok"><td><strong>3</strong></td><td>Stored as a third kind, served by
<code>serveMap.ts</code></td><td>HOLDS. <code>ArtifactKind</code> is a three-member union;
<code>product-demo/</code> resolves to <code>{ kind: 'product_demo' }</code>.</td></tr>
<tr class="watch"><td><strong>4</strong></td><td>A share token and flag beside
<code>share_token</code> and <code>demo_share_token</code></td>
<td>NOT BUILT, AND SUPERSEDED. The view token is bound to a project, not a surface, so one token
already authorizes every path under the base. A third column would authorize nothing new. See
overleaf for the residual this leaves.</td></tr>
<tr class="ok"><td><strong>5</strong></td><td>All three linked from one place</td>
<td>HOLDS. <code>portalView.ts</code> returns <code>command_center_url</code>,
<code>demo_url</code> and <code>product_demo_url</code> together, each null until its artifact
exists.</td></tr>
</table>

<div class="band watch"><strong>THE ONE THING THAT DOES NOT HOLD, STATED PLAINLY.</strong> A
client cannot be emailed a lasting link to their product demo. The view token expires in 12 hours
and is minted by an authenticated portal load, where the connected demo has a durable public
address in <code>demo_share_token</code>. The three surfaces are produced and served; handing one
to someone outside the portal is a separate capability that does not exist.</div>

<p class="note">Not verified: the served page was never fetched over HTTP. That needs a minted
view token, minting one means reading <code>JWT_SECRET</code>, and that is not done. The artifact
row, its byte count and the route wiring are evidence the page can be served, not proof that it
rendered in a browser.</p>
`;
  return htmlDoc({ title: 'RND-32 verified', css: CSS, body });
};

/* ------------------------------------------------------------ artifact 2: the verification record */

const record = () => {
  const body = `
<h1>RND-32 verification record</h1>
<p class="lede">Enterprise path for the product demo, phase 2 of 2. Closed as verified. The work
was done by another session; this records what was checked, what was not, and what is left.</p>

<h2>Three layers, because shipped is not working</h2>
<p>This ticket's own watcher comments make the point twice: "Merged is not deployed", and "It
establishes that the code shipped, not that the feature works, and a feature can ship dark behind
a flag." So each layer was checked separately.</p>
<table>
<tr><th style="width:120px">Layer</th><th>Checked</th><th>Result</th></tr>
<tr class="ok"><td>Source</td><td>main at ${MAIN}</td><td>Brief 3, the 250,000-byte ceiling, the
three-member <code>ArtifactKind</code>, the <code>product-demo/</code> route and
<code>product_demo_url</code> all present.</td></tr>
<tr class="ok"><td>Running image</td><td><code>/app/dist/services/sbp/platformBuild/*.js</code> in
the live container</td><td>All five symbols PRESENT. Read out of the running build rather than
inferred from the merge.</td></tr>
<tr class="ok"><td>Behavior</td><td><code>platform_build_artifacts</code> on the production
database</td><td>Project ${PROJECT} holds command_center, demo and product_demo, all version 1,
all at ${BUILT_AT}. 48,946 bytes of product demo.</td></tr>
</table>

<h2>Bullet 4, and why "not built" is the right answer rather than a gap</h2>
<p>The ticket asked for "a share token and flag beside <code>share_token</code> and
<code>demo_share_token</code> on projects". No such column exists; the share columns on
<code>projects</code> are <code>share_token</code>, <code>share_enabled</code>,
<code>demo_share_token</code> and <code>demo_share_enabled</code>. That is correct, because the
bullet was modeled on two mechanisms that neither of them is.</p>
<table>
<tr><th style="width:160px">Mechanism</th><th>What it gates</th></tr>
<tr><td><code>share_token</code></td><td>The portfolio's public page, through
<code>portfolioShareService</code>. Nothing to do with a platform build.</td></tr>
<tr><td><code>demo_share_token</code></td><td>The connected demo's unguessable public address,
through <code>connectedDemoShareService</code>, serving <code>project.demo_spec</code>, a JSON
spec rather than a stored HTML artifact.</td></tr>
<tr class="ok"><td>Platform view token</td><td>Every path under one project's base.
<code>viewToken.ts</code>: "Bound to one project id. A token for project A can never read project
B." So the product demo is already authorized by the token that authorizes the Command Center.
A third column would authorize nothing new.</td></tr>
</table>
<p>This is the second requirement in this ticket that the implementation superseded. The first was
the third board row: the ticket was filed when the product demo was going to be STORY-950 blocked
by STORY-000 and STORY-900, and Ali's instruction on 11 December folded all three into STORY-000.
A comment on the ticket already records that. Bullet 4 is the same pattern one layer down.</p>

<h2>The residual, named rather than absorbed into "holds"</h2>
<p><strong>There is no durable, client-facing link to a product demo.</strong> The view token
lives 12 hours and is minted by an authenticated portal load, so the only way to see the page is
to be inside the portal. The connected demo has a permanent public address; the product demo does
not. For a surface whose whole purpose is to be sent to a client, that is a real limitation.</p>
<p>It is left open rather than fixed here for two reasons. It is a product decision, not a defect:
a permanent public URL for a client-facing deck has a security posture that somebody has to choose
deliberately. And it is outside this ticket, which asked for the engagement to produce three
surfaces, and it does.</p>

<h2>What was not verified</h2>
<ul>
<li><strong>No HTTP fetch of the served page.</strong> The URL needs a minted view token, minting
one means reading <code>JWT_SECRET</code>, and that is not done. So the evidence is that the
artifact exists with 48,946 bytes of content and the route is wired for its kind, not that a
browser rendered it.</li>
<li><strong>No check that the page meets STORY-950's four acceptance criteria</strong> about
leading with the product, avoiding the client's logo, showing an unmeasured number as unmeasured,
and the print layout. Those are judgments about a rendered page, and nobody has opened this one.</li>
<li><strong>One run, not a pattern.</strong> A single product_demo artifact exists. It proves the
path works once.</li>
</ul>

<h2>What reopens this</h2>
<p>A client asking for their product demo link, which today cannot be given to them outside the
portal. Or the first product demo somebody actually opens failing one of STORY-950's four
criteria, which would be a defect in the brief rather than in this path.</p>

<p class="note">Verified from session CC-20261204-d3m1 on 12 Dec 2026. Read-only throughout: no
code changed, no schema touched, no production write. Rendered from
<code>scripts/artifacts/buildRnd32Artifacts.js</code>, which carries the sources in its header.</p>
`;
  return htmlDoc({ title: 'RND-32 verification record', css: CSS, body });
};

/* ------------------------------------------------------------------------------------- styles */

const CSS = `${baseCss()}
h1 { color: ${TOKENS.CHERRY_DEEP}; font-size: 17pt; margin: 0 0 6px; }
h2 { font-size: 11pt; color: ${TOKENS.INK}; margin: 14px 0 6px;
     border-bottom: 1.5px solid ${TOKENS.BORDER}; padding-bottom: 3px; }
.lede { font-size: 9.5pt; color: ${TOKENS.MUTED}; margin: 0 0 10px; }
.note { font-size: 8pt; color: ${TOKENS.MUTED}; margin: 5px 0 0; }
.band { border-radius: 4px; padding: 8px 10px; margin: 10px 0; font-size: 8.5pt;
        border-left: 4px solid ${TOKENS.MUTED}; background: ${TOKENS.BG_ALT}; }
.band.ok { border-left-color: ${SEV.ok}; background: #eef7ef; }
.band.watch { border-left-color: ${SEV.watch}; background: #fdf6e8; }
table { width: 100%; border-collapse: collapse; font-size: 8.5pt; margin: 6px 0; }
th, td { border: 1px solid ${TOKENS.BORDER}; padding: 5px 7px; text-align: left;
         vertical-align: top; }
th { background: ${TOKENS.BG_ALT}; font-weight: 700; }
tr.ok td { background: #f2faf3; }
tr.watch td { background: #fdf9ef; }
code { font-family: Consolas, monospace; font-size: 7.8pt; background: ${TOKENS.BG_ALT};
       padding: 0 3px; border-radius: 2px; }
ul { margin: 5px 0 0 16px; padding: 0; font-size: 8.5pt; }
li { margin-bottom: 5px; }
`;

/* --------------------------------------------------------------------------------------- run */

const JOBS = [
  { out: 'RND32-1-VISUAL-three-surfaces-verified.pdf', html: visual(), maxPages: 1 },
  { out: 'RND32-2-VERIFICATION-RECORD.pdf', html: record(), maxPages: 0 },
];

(async () => {
  const seen = new Map();
  for (const j of JOBS) {
    const r = await renderPdf({ html: j.html, outPath: path.join(OUT, j.out), maxPages: j.maxPages });
    /* Identity in the close gate is "<lowercased filename>:<filesize>", so two artifacts that
     * collide on both would read as one recycled PDF and refuse the close. */
    const id = `${j.out.toLowerCase()}:${r.bytes}`;
    if (seen.has(id)) throw new Error(`identity collision: ${j.out} matches ${seen.get(id)}`);
    seen.set(id, j.out);
    console.log(`${j.out}  ${r.pages} page(s)  ${r.bytes} bytes`);
  }
  console.log(`\n${JOBS.length} artifacts, ${seen.size} distinct identities, in ${OUT}`);
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
