/**
 * Artifacts for the telemetry backfill ticket: the script asserted a typecheck pass
 * it never read, and now reads what CI actually recorded.
 *
 * Two outputs, deliberately different jobs:
 *
 *   buildVisual()   ONE landscape page. A reader who opens only this should be able to
 *                   say what was wrong, how it was proved, and what the record says now.
 *   buildDocument() The record: why the work exists, what changed, what was verified
 *                   and by which gate, what is NOT covered, and the rollback.
 *
 * ASCII only, no emoji, no em dashes: this route has mangled UTF-8 before, and the same
 * text is quoted into Basecamp comments.
 */
const { TOKENS, esc, baseCss } = require('../artifactTheme');

const T = TOKENS;

const page = (title, body, extraCss) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${baseCss()}${extraCss || ''}</style></head><body>${body}</body></html>`;

const PR = 'https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4801';

/* ------------------------------------------------------------------ the one page */

const VISUAL_CSS = `
  body { font-size: 9.5px; }
  .wrap { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
  .full { grid-column: 1 / -1; }
  h1 { font-size: 17px; margin: 0 0 1px; color: ${T.INK}; }
  .sub { color: ${T.MUTED}; margin: 0 0 7px; font-size: 10px; }
  .card { border: 1px solid ${T.BORDER}; border-radius: 6px; padding: 6px 9px; }
  .card h3 { margin: 0 0 5px; font-size: 11.5px; letter-spacing: .02em;
             text-transform: uppercase; color: ${T.MUTED}; }
  .bad { border-left: 3px solid ${T.SEV.bad}; }
  .ok  { border-left: 3px solid ${T.SEV.ok}; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 3px 5px; vertical-align: top; text-align: left; }
  th { color: ${T.MUTED}; font-weight: 600; border-bottom: 1px solid ${T.BORDER}; }
  tr + tr td { border-top: 1px solid ${T.BG_ALT}; }
  .mono { font-family: Consolas, monospace; font-size: 9.5px; }
  .dark { background: ${T.INK}; color: #fff; border-radius: 6px; padding: 7px 10px; }
  .dark h3 { color: #cbd5e0; }
  .dark .mono { color: #ffd7d9; }
  .kpi { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
  .kpi div { border: 1px solid ${T.BORDER}; border-radius: 4px; padding: 5px 6px;
             background: ${T.BG_ALT}; }
  .kpi b { display: block; font-size: 14px; color: ${T.INK}; }
  .kpi span { color: ${T.MUTED}; font-size: 8.5px; }
  .verdict { font-weight: 700; }
  .vp { color: ${T.SEV.ok}; }
  .vf { color: ${T.SEV.bad}; }
  ul { margin: 0; padding-left: 14px; }
  li { margin-bottom: 2px; }
`;

function buildVisual() {
  const changed = [
    ['Reads real CI', 'The validation entry comes from the commit\'s own typecheck check-runs',
     'No value is asserted from a comment'],
    ['Falls back, and says so', 'CI records check-runs only against the head of each push, so an intermediate commit has none',
     'Attributes the PR head that carried it, named in details'],
    ['Never rounds up', 'pending, canceled and an unreachable lookup all report skipped',
     'Only all-success reports a pass'],
    ['--commits', 'One session emits its own commits instead of a time window',
     'The window held 40 commits, 27 of them other tabs\''],
  ];

  // [big number, what it measures, the detail underneath]. The headline is given
  // explicitly rather than sliced off the detail, which produced "c771d09" and
  // "freshness" as headline figures.
  const evidence = [
    ['10 / 10', 'Unit checks on main', 'scripts/__tests__/backfillBuildManifests.test.sh'],
    ['pass / fail', 'Live control on main', 'c771d09 pass, 3121c06 fail'],
    ['12 / 12', 'Manifests emitted', 'every commit returned 201'],
    ['12 / 12', 'Portal reports fresh', 'missing_build_manifests 0'],
  ];

  const body = `
  <h1>A backfill that asserted a typecheck it never read</h1>
  <p class="sub">scripts/backfillBuildManifests.js &nbsp;|&nbsp; PR #4801, merged 2026-12-08
     &nbsp;|&nbsp; session CC-20261015-t6q2</p>

  <div class="wrap">

    <div class="card bad">
      <h3>What was wrong</h3>
      <p style="margin:0 0 4px">Every manifest the backfill built carried a passing typecheck,
         written from a comment rather than from evidence:</p>
      <div class="dark">
        <div class="mono">// Validation: every recent sprint passed tsc, so assert that.</div>
        <div class="mono">status: 'pass'</div>
      </div>
      <p style="margin:4px 0 0">Those records feed the portal's state map, so the map could
         report a clean typecheck for work that never had one.</p>
    </div>

    <div class="card ok">
      <h3>How it was proved, not assumed</h3>
      <p style="margin:0 0 4px">One commit inside the same window settles it. GitHub's own
         record for <span class="mono">3121c06</span>:</p>
      <table>
        <tr><td class="mono">Frontend typecheck</td><td class="verdict vp">success</td></tr>
        <tr><td class="mono">Backend typecheck</td><td class="verdict vp">success</td></tr>
        <tr><td class="mono">Test-file typecheck</td><td class="verdict vf">failure</td></tr>
      </table>
      <p style="margin:4px 0 0">The old code would have recorded a pass for it. The new code
         reports <span class="mono verdict vf">tsc=fail</span>, which is how the fix was checked.</p>
    </div>

    <div class="card full">
      <h3>What changed</h3>
      <table>
        <tr><th style="width:15%">Change</th><th style="width:45%">What it does</th><th>Why it matters</th></tr>
        ${changed.map(([a, b, c]) => `<tr><td><b>${esc(a)}</b></td><td>${esc(b)}</td><td>${esc(c)}</td></tr>`).join('')}
      </table>
    </div>

    <div class="card full">
      <h3>Evidence</h3>
      <div class="kpi">
        ${evidence.map(([big, label, detail]) => `<div><b>${esc(big)}</b><span>${esc(label)}</span>
           <div style="font-size:8.5px;color:${T.INK};margin-top:2px">${esc(detail)}</div></div>`).join('')}
      </div>
      <p style="margin:5px 0 0">The control is the part that matters: the lookup still reports a
         failure where CI failed, so it is not rubber-stamping every commit it is handed.</p>
    </div>

    <div class="card">
      <h3>The test caught a bug in the fix</h3>
      <p style="margin:0"><span class="mono">verdict([])</span> returned
         <span class="verdict vp">pass</span>, because <span class="mono">[].every()</span> is
         vacuously true on an empty list. Both call sites guard on length, so it was unreachable,
         but it is the same shape of defect the change exists to remove. It is now guarded and
         is one of the test's assertions.</p>
    </div>

    <div class="card">
      <h3>What this does not cover</h3>
      <ul>
        <li>Emission still needs Ali's own participant JWT. The route sits behind
            requireParticipant: no API key, no service token, no admin bypass.</li>
        <li>A service credential for it is an auth change, so it stays a decision for Ali
            rather than something taken here.</li>
        <li>Nothing automates emission. A session that does not run the script still
            leaves the portal reading repo heuristics.</li>
      </ul>
    </div>

  </div>`;

  return page('Telemetry backfill: read the typecheck CI actually recorded', body, VISUAL_CSS);
}

/* ------------------------------------------------------------------- the record */

const DOC_CSS = `
  body { font-size: 11px; }
  h1 { font-size: 19px; margin: 0 0 2px; color: ${T.INK}; }
  h2 { font-size: 13px; margin: 16px 0 5px; padding-bottom: 3px;
       border-bottom: 1px solid ${T.BORDER}; color: ${T.INK}; }
  .sub { color: ${T.MUTED}; margin: 0 0 4px; }
  table { width: 100%; border-collapse: collapse; margin: 5px 0; }
  td, th { padding: 4px 6px; vertical-align: top; text-align: left;
           border-bottom: 1px solid ${T.BORDER}; }
  th { color: ${T.MUTED}; font-weight: 600; }
  .mono { font-family: Consolas, monospace; font-size: 10px; }
  pre { background: ${T.BG_ALT}; border: 1px solid ${T.BORDER}; border-radius: 4px;
        padding: 7px 9px; font-family: Consolas, monospace; font-size: 9.5px;
        white-space: pre-wrap; margin: 5px 0; }
  ul { margin: 4px 0; padding-left: 18px; }
  li { margin-bottom: 3px; }
  .vp { color: ${T.SEV.ok}; font-weight: 700; }
  .vf { color: ${T.SEV.bad}; font-weight: 700; }
`;

function buildDocument() {
  const body = `
  <h1>Telemetry backfill: read the typecheck CI actually recorded</h1>
  <p class="sub">scripts/backfillBuildManifests.js &nbsp;|&nbsp; PR #4801, merged as 2d5a53ce9 on
     2026-12-08 &nbsp;|&nbsp; session CC-20261015-t6q2</p>
  <p class="sub">${esc(PR)}</p>

  <h2>Why this work exists</h2>
  <p>The session's twelve commits had shipped without BuildManifest telemetry, which CLAUDE.md's
     Telemetry Synchronization Contract requires after any non-trivial build. Emitting them meant
     running scripts/backfillBuildManifests.js. Reading that script before running it turned up a
     defect worth more than the emission itself.</p>

  <h2>The defect</h2>
  <p>The script built one BuildManifest per commit and attached a validation result to each. That
     result was a constant:</p>
  <pre>// Validation: every recent sprint passed tsc, so assert that.
const validation_results = [{
  check: 'tsc',
  status: 'pass',
  details: \`tsc --noEmit passed at commit \${commit.hash.slice(0, 7)}\`,
}];</pre>
  <p>The comment states the reasoning plainly, and the reasoning does not hold commit by commit.
     A backfill walks whatever is in its window, including commits whose checks failed. Those
     manifests feed the portal's state map, so the map could show a clean typecheck for work that
     never had one. This is the failure CLAUDE.md names directly: no completion mark without
     verification evidence.</p>

  <h2>How it was proved rather than argued</h2>
  <p>A two-day window returned 40 commits. One of them, from another session, carries a recorded
     failure in GitHub's own check-runs:</p>
  <pre>$ gh api repos/.../commits/3121c06/check-runs
Frontend typecheck   = success
Backend typecheck    = success
Test-file typecheck  = failure</pre>
  <p>Under the old code that commit's manifest would have said the typecheck passed. That made the
     defect a demonstrated fact instead of a code-reading opinion, and it gave the fix a control
     to be measured against.</p>

  <h2>What changed</h2>
  <table>
    <tr><th style="width:26%">Change</th><th>Detail</th></tr>
    <tr><td>Validation comes from CI</td>
        <td>The manifest's validation entry is built from the commit's own typecheck check-runs,
            read through <span class="mono">gh api</span> and cached per sha.</td></tr>
    <tr><td>Pull-request head fallback</td>
        <td>CI records check-runs only against the head of each push, so an intermediate commit
            has none of its own and first reported skipped. That understated reality, because the
            change was checked at the head of the pull request that carried it. The lookup now
            falls back to that head and names the source in details, for example
            <span class="mono">at PR #4792 head &lt;sha&gt;, which carried &lt;sha&gt;</span>.</td></tr>
    <tr><td>Nothing is rounded up</td>
        <td>Only an all-success list reports <span class="vp">pass</span>. A failure or timeout
            reports <span class="vf">fail</span>. Pending, canceled, an empty list and a failed
            lookup all report skipped.</td></tr>
    <tr><td><span class="mono">--commits</span></td>
        <td>Emission can be scoped to one session's own commits rather than whatever a time
            window contains.</td></tr>
    <tr><td>Dry run shows the verdict</td>
        <td><span class="mono">--dry-run</span> prints <span class="mono">tsc=&lt;status&gt;</span>,
            so the field being changed is visible before a real emit.</td></tr>
    <tr><td>Entrypoint guarded</td>
        <td>The CLI runs behind <span class="mono">require.main === module</span> and the file
            exports its decision function, so a test can require it without emitting anything.</td></tr>
  </table>

  <h2>Break and harden</h2>
  <p>The new test found a bug in the fix on its first run. <span class="mono">verdict([])</span>
     returned <span class="vp">pass</span>, because <span class="mono">[].every()</span> is
     vacuously true on an empty list. Both call sites guard on length, so it was unreachable in
     practice, but it is the same "assert a pass with no evidence" shape the change exists to
     remove, so it is guarded inside the function and asserted in the test.</p>
  <p>Also covered: one failure among successes, a timed-out run, a still-pending run, a canceled
     run, and a lookup that throws.</p>

  <h2>What was verified, and by which gate</h2>
  <table>
    <tr><th style="width:34%">Gate</th><th>Result</th></tr>
    <tr><td>scripts/__tests__/backfillBuildManifests.test.sh, on main</td>
        <td><span class="vp">10 of 10 checks pass</span></td></tr>
    <tr><td>Live control on main, pass and fail must differ</td>
        <td><span class="mono">c771d09 tsc=pass</span> and
            <span class="mono">3121c06 tsc=fail</span></td></tr>
    <tr><td>Repository CI on PR #4801</td>
        <td><span class="vp">11 checks pass, 0 fail</span>, 1 conditional job skipped</td></tr>
    <tr><td>Telemetry emission to production</td>
        <td>12 commits, every one returned <span class="mono">201</span></td></tr>
    <tr><td>Portal ingestion, read back after emitting</td>
        <td><span class="mono">freshness.total 12, fresh 12, score 100</span>,
            <span class="mono">missing_build_manifests 0</span>,
            <span class="mono">sync_health_score 88</span></td></tr>
  </table>
  <p>The emission was scoped by reading the commit list off <span class="mono">gh pr view 4792</span>
     and <span class="mono">gh pr view 4793</span> rather than off commit subjects. That caught
     <span class="mono">257ee0f</span>, whose subject reads like this session's work but which
     belongs to another tab, and which was left alone.</p>
  <p>The 15 <span class="mono">telemetry_conflict</span> entries the health endpoint reports are
     info-level by design. telemetryConflictResolver.ts states the rule as "later timestamp wins;
     earlier conflicting state surfaces as info-level". This session's commits repeatedly touched
     the same files, so each overlap surfaces one. <span class="mono">conflicting_manifests</span>
     is 0.</p>

  <h2>What this does not cover</h2>
  <ul>
    <li><b>Emission is still manual and still personal.</b> /api/portal/project/telemetry sits
        behind requireParticipant, which accepts only a participant-role JWT signed with the
        portal's own secret. There is no API key, no service token and no admin bypass, so
        emission runs on Ali's own token. Minting one from the signing secret was declined: that
        is signing credentials to act as his portal session.</li>
    <li><b>A service credential for the route is an ESCALATE-tier auth decision</b> under
        CLAUDE.md's Autonomy Model, and is left to Ali rather than taken here.</li>
    <li><b>Nothing schedules emission.</b> No cron or scheduler calls it, so a session that does
        not run the script still leaves the portal rebuilding state from repo heuristics, which
        the telemetry skill itself calls less reliable.</li>
    <li><b>The lookup depends on gh being authenticated.</b> Where it is not, every commit reports
        skipped. That is a visible, honest degradation rather than a silent pass, but it is a
        degradation.</li>
  </ul>

  <h2>Rollback</h2>
  <p>The change touches scripts/ and docs/ only. No backend or frontend code, no schema, no
     configuration and no deployed surface, so production behavior is unaffected and no deploy is
     required. Reverting commit 1bdf7837b restores the previous script; the manifests already
     emitted are append-only and unaffected by a revert, and the resolver keeps picking the latest
     timestamp per artifact.</p>`;

  return page('Telemetry backfill: the record', body, DOC_CSS);
}

module.exports = { buildVisual, buildDocument };
