/**
 * Nine one-page visuals for the AF12.27 closeout.
 *
 * ## Why nine and not one
 *
 * Twelve tickets each need two visual PDFs, and the rule allows one artifact to appear at most
 * three times across a list. Nine pages covers twenty-four slots with none at the cap by accident,
 * and more importantly it lets each page answer ONE question. A single twelve-page deck attached
 * to twelve tickets would satisfy the letter of the rule and tell the reader nothing about the
 * ticket they opened.
 *
 * ## What each page must do
 *
 * Lead with the thing the reader has to decide or would otherwise get wrong, not with what was
 * built. A code artifact that is only a status report has missed the point: four of these pages
 * exist specifically because the obvious reading of the work is the wrong one. The join page
 * exists because a string mismatch grants nothing SILENTLY. The five-copies page exists because
 * the change looked like a one-file edit. The not-done page exists because "two interns are set
 * up" invites the conclusion that their agents are running.
 *
 * Every page is landscape, one page, and that page count is measured out of the PDF bytes by
 * renderArtifactPdf rather than trusted.
 */
const D = require('./af1227CloseoutData');
const { TOKENS, SEV, esc, baseCss, barChart } = require('../artifactTheme');

const C = TOKENS;

function shell({ title, body, css = '' }) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${baseCss()}${PAGE_CSS}${css}</style></head><body>${body}</body></html>`;
}

/** Shared compression for a one-page landscape sheet. Every page starts from the same scale, so
 *  a page that needs smaller type says so locally instead of all nine drifting apart. */
const PAGE_CSS = `
  body { font-size: 11pt; }
  h1 { font-size: 18.5pt; margin-bottom: 3px; }
  h2 { font-size: 11.4pt; margin: 13px 0 4px; border-bottom-width: 1.5px; padding-bottom: 3px; }
  .rule { margin: 7px 0 11px; height: 3px; }
  .takeaway { padding: 10px 14px; margin-bottom: 12px; }
  .takeaway .headline { font-size: 13.5pt; }
  .takeaway .label { font-size: 8.6pt; }
  .foot { position: fixed; bottom: 0; left: 0; right: 0; font-size: 8pt; color: ${C.MUTED};
          border-top: 1px solid ${C.BORDER}; padding-top: 4px; }
  table.t { width: 100%; border-collapse: collapse; margin: 3px 0 0; }
  table.t th { font-size: 8.3pt; padding: 4px 8px; }
  table.t td { font-size: 9.2pt; padding: 4px 8px; border-bottom: 1px solid ${C.BORDER};
               vertical-align: top; line-height: 1.32; }
  .mono { font-family: Consolas, monospace; font-size: 8.5pt; }
  .chip { font-size: 8.1pt; padding: 2px 8px; border-radius: 3px; }
  .tiny { font-size: 8.7pt; color: ${C.MUTED}; line-height: 1.38; margin-top: 10px; }
  .tiny b { color: ${C.CHERRY_DEEP}; }
  .two { display: flex; gap: 14px; }
  .two > * { flex: 1; min-width: 0; }
  .cards { gap: 9px; margin: 9px 0 12px; }
  .card { padding: 8px 12px; }
  .card .n { font-size: 20pt; }
  .card .k { font-size: 8.2pt; }
  /* overflow-wrap matters here: a full PR URL is ~95 characters and plain HTML prose will not
     break a long token on its own, so without this it is CLIPPED at the box edge and still
     passes a page-width audit. Caught by looking at the render, not by a check. */
  .note { padding: 9px 13px; margin: 11px 0 0; font-size: 9.3pt; overflow-wrap: anywhere; }
  .url { font-size: 8.4pt; overflow-wrap: anywhere; }
`;

const take = (label, headline) => `<div class="takeaway"><div class="label">${esc(label)}</div>
  <div class="headline">${esc(headline)}</div></div>`;

const foot = (code, what) => `<div class="foot">${esc(code)} &middot; ${esc(what)}
  &middot; Agent Factory intern domains &middot; session ${esc(D.SESSION)}
  &middot; every figure measured, none estimated</div>`;

const chip = (text, color) => `<span class="chip" style="background:${color};color:#fff;
  font-weight:700">${esc(text)}</span>`;

/* ------------------------------------------------------------------ A1: the ladder */

function buildLadder() {
  const rows = D.LADDER.map(([code, name, state, gate]) => {
    const tone = state === 'closing' ? SEV.ok : SEV.watch;
    return `<tr><td class="mono" style="width:34px;font-weight:700">${esc(code)}</td>
      <td style="font-weight:700">${esc(name)}</td>
      <td style="width:96px">${chip(state === 'closing' ? 'done' : 'still open', tone)}</td>
      <td style="color:${C.MUTED}">${esc(gate)}</td></tr>`;
  }).join('');
  const body = `
  <h1>The intern-domain ladder, and the two tickets that are not finished</h1>
  <div class="rule"></div>
  ${take('Read this first',
    'Twelve of fourteen are genuinely finished and prod-verified. The last two are NOT'
    + ' waiting on work; they are waiting on a merge that only you can click.')}
  <div class="two">
    <div>
      <h2>Every ticket, and what it proves</h2>
      <table class="t">${rows}</table>
    </div>
    <div style="max-width:250px">
      <h2>Why T12 and T13 stay open</h2>
      <div class="note warn">
        <b>T13</b> is the platform-wide blocker: the table that holds a builder's first choice is
        empty for all ${D.BLOCKER.domains} domains, so all ${D.BLOCKER.buildersStuck} builders stop
        at their first rung. The fix is written and tested in PR ${D.PRS[2][0]}, but the script only
        reaches production through <span class="mono">dist/</span>, so it cannot run until that
        merges and an image builds.
      </div>
      <div class="note">
        <b>T12</b> is the handoff. The message to the four people asks them to choose from a list
        that is currently empty, so sending it before the seed runs would be asking for work that
        cannot be done.
      </div>
      <div class="tiny">
        A ticket here is marked done only with evidence on the same line. None of the twelve was
        closed on intent, and <b>none was closed on a passing local run</b>: the authority is the
        CI tier and a production query.
      </div>
    </div>
  </div>
  ${foot('T0 / T4 / T10', 'ladder state')}`;
  return shell({ title: 'AF12.27 ladder state', body });
}

/* ------------------------------------------------------- A2: the two domains */

function buildDomains() {
  const col = (d) => `
    <div style="border:1px solid ${C.BORDER};border-top:4px solid ${C.CHERRY};border-radius:5px;
                padding:9px 11px">
      <div style="font-size:12pt;font-weight:700;color:${C.CHERRY_DEEP}" class="mono">
        ${esc(d.key)}</div>
      <div style="font-size:7.4pt;color:${C.MUTED};margin-bottom:6px">sequence ${d.seq}
        &middot; state verified_active &middot; agent_id null</div>
      <table class="t">
        <tr><td style="width:84px;color:${C.MUTED}">Builder</td>
            <td style="font-weight:700">${esc(d.builder)}</td></tr>
        <tr><td style="color:${C.MUTED}">Manager</td><td>${esc(d.manager)}</td></tr>
        <tr><td style="color:${C.MUTED}">New role</td>
            <td><span class="mono">${esc(d.role)}</span></td></tr>
        <tr><td style="color:${C.MUTED}">Reaches</td>
            <td class="mono">${d.sections.map(esc).join(', ')}</td></tr>
        <tr><td style="color:${C.MUTED}">Capabilities</td>
            <td><b>${d.capabilities}</b> researched, all draft</td></tr>
        <tr><td style="color:${C.MUTED}">Stories</td><td><b>${d.stories}</b> on the board</td></tr>
        <tr><td style="color:${C.MUTED}">Job</td><td>${esc(d.purpose)}</td></tr>
      </table>
    </div>`;
  const body = `
  <h1>Two new agent domains, built to look exactly like the other seven</h1>
  <div class="rule"></div>
  ${take('What shipped',
    'Harpreet and Megan now have what the seven existing builders have: a domain, a manager who'
    + ' can see their work, a researched capability list, and a story ladder opening on the same'
    + ' first turn. What they do not have is an agent.')}
  <div class="two">${D.DOMAINS.map(col).join('')}</div>
  <h2>How the deploy was proven, since a registry deploy can no-op</h2>
  <div class="note good">
    The receipt is the database, not the deploy command's exit code. The constraint
    <span class="mono">${esc(D.DEPLOY_PROOF.constraint)}</span>
    ${esc(D.DEPLOY_PROOF.before)} before, and ${esc(D.DEPLOY_PROOF.after)} after.
    ${esc(D.DEPLOY_PROOF.why)} A stale image therefore cannot fake this.
  </div>
  <div class="tiny">
    <b>Both roles are the narrowest existing section that matches the domain</b>, which is
    reversible by editing one line. Neither builder was added to the approver list.
    <b>Stated precisely, because the tidier version would be false:</b> Megan's role reaches event
    registrants' names, emails and phone numbers RIGHT NOW. The change that takes that away is
    PR ${esc(D.PRS[3][0])}, which is open and not merged, so it is a live exposure until you merge
    it, not a thing already handled.
  </div>
  ${foot('T3 / T8', 'the two domains')}`;
  return shell({ title: 'AF12.27 two new domains', body });
}

/* ------------------------------------------------- A3: the five copies */

function buildCopies() {
  const rows = D.COPIES.map(([file, what, action, caught]) => `
    <tr${caught ? ` style="background:${C.CHERRY_BG}"` : ''}>
      <td class="mono" style="width:40%">${esc(file)}</td>
      <td>${esc(what)}</td>
      <td style="width:92px">${caught ? chip('caught me', SEV.bad) : chip('edited', SEV.ok)}</td>
    </tr>`).join('');
  const body = `
  <h1>Adding one section key meant editing five copies of the same list</h1>
  <div class="rule"></div>
  ${take('The thing worth remembering',
    'Three separate guards refused this change, each over a different missed copy. Grep would not'
    + ' have found them: searching the section name returns about fifty files, nearly all'
    + ' irrelevant route definitions. The honest sweep is the CI run.')}
  <h2>The five copies, plus the test that behaves like a sixth</h2>
  <table class="t">
    <thead><tr><th>File</th><th>What it holds</th><th>Today</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="tiny" style="margin-top:4px">
    Six rows, five copies: the last is not another list, it is a test that pins what the lists
    RESOLVE to. Counted separately on purpose, because deduplicating the five would not remove it.
  </div>
  <div class="two">
    <div class="note warn">
      <b>The fifth is the nasty one.</b> A test under <span class="mono">services/board</span>
      pins a role's resolved sections by exact value. It is right to do that, since it exists so a
      role's reach cannot change quietly, but it lives nowhere near the access code and it fails
      with a one-element diff on a perfectly legitimate widening.
    </div>
    <div class="note">
      <b>Only one copy self-heals.</b> The CHECK constraint in <span class="mono">server.ts</span>
      is dropped and re-added on every boot, which is why it doubles as deploy proof. The agent
      domain constraint does NOT self-widen; it is additive-only and enforced so by test.
    </div>
  </div>
  <div class="tiny">
    <b>Why this is not just cleanup waiting to happen:</b> four of the five readers serve different
    audiences (runtime, database, the admin UI, a label map) and merging them would couple the
    frontend build to a backend module. The cost is real but the duplication is deliberate. The fix
    worth having is a single test that fails when the copies disagree, which is what the parity
    test added here does for the domain registry.
  </div>
  ${foot('T1 / T2', 'five copies of one list')}`;
  return shell({ title: 'AF12.27 five copies', body });
}

/* ------------------------------------------- A4: the builder join */

function buildJoin() {
  const steps = D.JOIN.map(([step, how, fails], i) => `
    <tr><td style="width:18px;font-weight:700;color:${C.CHERRY}">${i + 1}</td>
      <td style="font-weight:700;width:25%">${esc(step)}</td>
      <td class="mono" style="width:33%">${esc(how)}</td>
      <td style="color:${SEV.bad}">${esc(fails)}</td></tr>`).join('');
  const body = `
  <h1>A builder's access hangs on a string match that fails silently</h1>
  <div class="rule"></div>
  ${take('If a new builder ever says the code never arrived',
    'This is why, and the product will not tell you. The sign-in route answers "a code is on its'
    + ' way" whether or not it sent one. A one-character difference between a display name and the'
    + ' registry grants nothing, logs nothing, and looks identical to a working account.')}
  <h2>The four steps, and how each one fails quietly</h2>
  <table class="t">
    <thead><tr><th></th><th>Step</th><th>Mechanism</th><th>What a mismatch does</th></tr></thead>
    <tbody>${steps}</tbody>
  </table>
  <div class="two">
    <div>
      <h2>Access is a disjunction, which is why a control is needed</h2>
      <div class="tiny" style="margin-top:3px">
        A person counts as known if ANY of these is true:
      </div>
      <div style="margin-top:4px">
        ${D.KNOWN_TERMS.map((t) => `<span class="chip mono" style="background:${C.BG_ALT};
          color:${C.INK};border:1px solid ${C.BORDER};margin-right:4px">${esc(t)}</span>`).join('')}
      </div>
      <div class="note">
        So a staff member can pass this check for a reason unrelated to the domain, and the domain
        grant can be broken without anyone noticing. Both new builders were verified against the
        <b>domain</b> term specifically, not just the overall verdict.
      </div>
    </div>
    <div>
      <h2>Verified in production, not locally</h2>
      <table class="t">${D.PROD_CHECKS.map(([what, how, ok]) => `
        <tr><td style="width:14px">${ok ? chip('OK', SEV.ok) : chip('NO', SEV.bad)}</td>
          <td style="font-weight:700">${esc(what)}</td>
          <td style="color:${C.MUTED}">${esc(how)}</td></tr>`).join('')}</table>
      <div class="tiny">
        <b>The last row is the one that makes the rest mean anything.</b> A query that returns a
        pass for every input is indistinguishable from a broken query, so an untouched builder was
        checked too.
      </div>
    </div>
  </div>
  ${foot('T2 / T9 / T10', 'the builder join')}`;
  return shell({ title: 'AF12.27 builder join', body });
}

/* ------------------------------------------- A5: the shipping ladder */

function buildShipping() {
  const head = D.PR_STATES.map((s) => `<th style="text-align:center">${esc(s)}</th>`).join('');
  const rows = D.PRS.map((r) => {
    const [num, what, ...states] = r;
    const cells = states.map((ok) => `<td style="text-align:center">${ok
      ? `<span style="color:${SEV.ok};font-weight:700">YES</span>`
      : `<span style="color:${SEV.watch};font-weight:700">no</span>`}</td>`).join('');
    return `<tr><td class="mono" style="font-weight:700;width:52px">${esc(num)}</td>
      <td style="width:34%">${esc(what)}</td>${cells}</tr>`;
  }).join('');
  const body = `
  <h1>Five pull requests, five shipping states, never collapsed into "done"</h1>
  <div class="rule"></div>
  ${take('What this page is for',
    'Two of these are live. Three are built, tested and waiting on your click. Nothing here is'
    + ' "shipped" in a way that means a user can see it, except the two marked prod-verified.')}
  <h2>Where each one actually stands</h2>
  <table class="t">
    <thead><tr><th>PR</th><th>What it does</th>${head}</tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="two">
    <div class="note good">
      <b>Merged and live.</b> Proven by the database, not by the deploy command: the role
      constraint's own text changed.
      <div class="url">${esc(D.PR_BASE)}4605<br>${esc(D.PR_BASE)}4608</div>
    </div>
    <div class="note warn">
      <b>Open, every required check green:</b> 4611, 4612, 4613. The only red on them is the
      ${esc(D.CI.nonGating)} tier, which is <b>not</b> one of the ${D.CI.requiredChecks} required
      checks and fails on the same pre-existing suite on all three.
    </div>
  </div>
  <div class="tiny">
    <b>They were deliberately not stacked.</b> Three PRs off main rather than a chain, because a
    stacked merge makes the last pusher the author of everything below it, and because these touch
    three unrelated subsystems. Merge order does not matter, but 4611 is the one that unblocks
    nine builders.
  </div>
  ${foot('T5 / T6 / T7', 'shipping ladder')}`;
  return shell({ title: 'AF12.27 shipping ladder', body });
}

/* ------------------------------------------- A6: the L0 blocker */

function buildBlocker() {
  const bars = barChart({
    rows: [
      { label: 'Domains on the platform', value: D.BLOCKER.domains, color: C.MUTED },
      { label: 'Builders waiting on a choice', value: D.BLOCKER.buildersStuck, color: SEV.watch },
      { label: 'Choices available to them', value: D.BLOCKER.candidateRows, color: SEV.bad },
      { label: 'Choices after the seed runs', value: D.BLOCKER.total, color: SEV.ok },
    ],
    max: D.BLOCKER.total,
    labelW: 215,
  });
  const body = `
  <h1>Nine builders cannot finish their first rung, and it is one empty table</h1>
  <div class="rule"></div>
  ${take('The decision this page supports',
    'The first thing every builder is asked to do is choose a capability. The table holding those'
    + ' choices is empty for all twelve domains, so the first rung is unsatisfiable platform-wide.'
    + ' Two people reported it independently before it was found in the data.')}
  <figure>${bars}
    <figcaption>Measured against production. The fourth bar is what PR ${esc(D.PRS[2][0])} creates:
      ${D.BLOCKER.perDomain} per domain across ${D.BLOCKER.domains} domains.</figcaption>
  </figure>
  <div class="two">
    <div>
      <h2>Who told us, and how</h2>
      <table class="t">${D.BLOCKER.askedBy.map((a) => `<tr><td>${esc(a)}</td></tr>`).join('')}</table>
      <div class="tiny">
        Both are still waiting. The change request is deliberately unanswered until the list is
        populated, so the reply can point at something real rather than promise it.
      </div>
    </div>
    <div>
      <h2>Why capabilities 2 through 5, not 1 through 4</h2>
      <div class="note">
        The first capability in each matrix is the one <b>already in flight</b> for that builder.
        Offering someone their current task as a fresh choice is noise. Checked against production
        before deciding: the live capability for marketing is its matrix's first, and the same for
        admissions.
      </div>
      <div class="note warn">
        <b>It cannot run yet.</b> The compiler copies TypeScript and not hand-written JavaScript,
        so a <span class="mono">.js</span> script under the scripts folder never reaches the
        image. This seeder was written in TypeScript for exactly that reason, and still needs the
        merge and the image build before it can touch production.
      </div>
    </div>
  </div>
  ${foot('T0 / T9 / T11', 'the L0 blocker')}`;
  return shell({ title: 'AF12.27 L0 blocker', body });
}

/* ------------------------------------------- A7: test evidence */

function buildTests() {
  const bars = barChart({
    rows: D.TESTS.map(([name, n]) => ({ label: name, value: n })),
    labelW: 215,
  });
  const body = `
  <h1>What was actually run, and the one red check that is not ours</h1>
  <div class="rule"></div>
  ${take('If you only check one thing',
    `The backend tier ran ${D.CI.suites.toLocaleString('en-US')} suites and failed exactly`
    + ` ${D.CI.failedSuites}. That one was a test of mine pinning a list by value, it is fixed, and`
    + ' the remaining red is a pre-existing suite on a tier that is not a required check.')}
  <div class="cards">
    <div class="card"><div class="n">${D.CI.suites.toLocaleString('en-US')}</div>
      <div class="k">suites run in CI</div></div>
    <div class="card"><div class="n">${D.CI.tests.toLocaleString('en-US')}</div>
      <div class="k">tests run in CI</div></div>
    <div class="card"><div class="n">${D.CI.requiredChecks}</div>
      <div class="k">required checks, all green</div></div>
    <div class="card"><div class="n">${D.PII.matched}</div>
      <div class="k">ids corrupted per ${(D.PII.sampled / 1000)}k, measured</div></div>
  </div>
  <div class="two">
    <div>
      <h2>Suites written or touched for this work</h2>
      <figure>${bars}<figcaption>Test counts, not suite counts, except where noted.</figcaption></figure>
    </div>
    <div style="max-width:280px">
      <h2>The red check, named</h2>
      <div class="note warn">
        <span class="mono">${esc(D.CI.flakeSuite)}</span> fails one of its seven tests on the
        ${esc(D.CI.nonGating)} tier. It fails identically on all three open PRs, none of which
        touch that code, and that tier is not among the ${D.CI.requiredChecks} required checks.
        <b>Stated rather than waved away:</b> it is a real pre-existing failure that somebody
        should own, just not this change.
      </div>
      <div class="note">
        <b>Measured, not reasoned:</b> the redactor fault rate was counted over
        ${D.PII.sampled.toLocaleString('en-US')} real ids and came out at ${esc(D.PII.rate)}.
        Arithmetic predicted ${esc(D.PII.predicted)}. ${esc(D.PII.why)}
      </div>
      <div class="tiny">
        <b>Mutation-tested both ways</b>, which is the only way the redactor fix means anything:
        remove the guard and the id tests fail; force it always on and nine card tests fail.
      </div>
    </div>
  </div>
  ${foot('T1 / T3 / T6', 'test evidence')}`;
  return shell({ title: 'AF12.27 test evidence', body });
}

/* ------------------------------------------- A8: what is not done */

function buildNotDone() {
  const rows = D.NOT_DONE.map(([what, why]) => `
    <tr><td style="width:40%;font-weight:700">${esc(what)}</td>
      <td style="color:${C.MUTED}">${esc(why)}</td></tr>`).join('');
  const body = `
  <h1>What this release does not establish</h1>
  <div class="rule"></div>
  ${take('Read this before telling anyone the agents are running',
    'Two interns are set up to BUILD an agent. Neither agent exists. Every capability on both'
    + ' boards is a draft for their manager to confirm, not a validated requirement.')}
  <h2>Deliberate absences, each one a decision rather than an oversight</h2>
  <table class="t"><tbody>${rows}</tbody></table>
  <div class="two">
    <div class="note">
      <b>Why the capabilities are left as drafts.</b> The loader enforces the draft state, and the
      people who should rule on scope are Vivek and Jackie, not this session. Marking them
      validated would have been a one-column update and a false claim.
    </div>
    <div class="note warn">
      <b>Why the message has not gone out.</b> Its first instruction is to pick a capability from a
      list, and that list is empty until the seeder runs. Sending it now would generate four
      confused replies.
    </div>
  </div>
  <div class="tiny">
    <b>The sharpest absence is the last row.</b> Two modules call the redactor that was just fixed
    and have no test suites of their own, so the fix is proven at the function and not along the
    path that actually sends data to a third party. That is stated here rather than counted as
    coverage.
  </div>
  ${foot('T4 / T8 / T11', 'what is not established')}`;
  return shell({ title: 'AF12.27 not established', body });
}

/* ------------------------------------------- A9: the three decisions */

function buildDecisions() {
  const rows = D.DECISIONS.map(([what, pr, why]) => `
    <tr><td style="font-weight:700;width:36%">${esc(what)}</td>
      <td class="mono" style="width:54px">${esc(pr)}</td>
      <td style="color:${C.MUTED}">${esc(why)}</td></tr>`).join('');
  const body = `
  <h1>Three decisions taken after the domains landed, one PR each</h1>
  <div class="rule"></div>
  ${take('Why three PRs and not one',
    'They touch three unrelated subsystems: a seeding script, an access-control key, and a PII'
    + ' redactor. A mixed diff would be reviewed worse than three small ones, and only one of them'
    + ' is urgent.')}
  <h2>The decisions</h2>
  <table class="t"><tbody>${rows}</tbody></table>
  <div class="two">
    <div class="note warn">
      <b>The one that refused itself.</b> Splitting registrants off the Comms Hub section tripped a
      guard asserting no existing role was widened, because Jackie's section list grew by one. Her
      effective reach did not change, so it is handled the way the identical November case was: a
      test asserting the equivalence by value, not a comment claiming it.
    </div>
    <div class="note">
      <b>The one that was measured first.</b> Before splitting anything: six people reach the Comms
      Hub, every one of them by role and none by extra section. That is what made the split safe,
      and it was a query, not an assumption.
    </div>
  </div>
  <div class="tiny">
    <b>The redactor decision is the least obvious.</b> The card pattern was left deliberately
    broad. Narrowing it to dodge ids would have traded a false positive for a false negative on
    real card data, which is the wrong trade for a privacy control, so one explicit exclusion was
    added instead and the pattern still catches every card format pinned by value.
  </div>
  ${foot('T5 / T7', 'the three decisions')}`;
  return shell({ title: 'AF12.27 three decisions', body });
}

/* ----------------------------------------- A10: the seed landed */

function buildSeedResult() {
  const bars = barChart({
    rows: [
      { label: 'Before the seed', value: D.SEED_RESULT.before, color: SEV.bad },
      { label: 'After the seed', value: D.SEED_RESULT.after, color: SEV.ok },
      { label: 'After running it a SECOND time', value: D.SEED_RESULT.secondRunLeft, color: SEV.ok },
    ],
    max: D.SEED_RESULT.after,
    labelW: 230,
  });
  const reach = D.REACH.map(([who, domain, n, ok]) => `
    <tr><td style="width:16px">${ok ? chip('OK', SEV.ok) : chip('NO', SEV.bad)}</td>
      <td style="font-weight:700">${esc(who)}</td>
      <td class="mono" style="width:120px">${esc(domain)}</td>
      <td style="width:110px">${n} candidates</td></tr>`).join('');
  const body = `
  <h1>The first rung is satisfiable: 48 choices, and the builders can see them</h1>
  <div class="rule"></div>
  ${take('What changed in production',
    'The table that had been empty since the rung shipped now holds four choices for every one of'
    + ' the twelve domains. Running the seeder a second time left it at 48, so the idempotency is'
    + ' measured rather than asserted.')}
  <figure>${bars}
    <figcaption>Counted in the database before and after, not read off the script's summary line,
      which turned out to be wrong (see the companion page).</figcaption>
  </figure>
  <h2>Reachability, proved through the product's own code</h2>
  <table class="t"><tbody>${reach}</tbody></table>
  <div class="two">
    <div class="note good">
      <b>Why this is not just a SELECT that returned rows.</b> This check calls the same functions
      the route calls, in the production container, so it proves the route WOULD find the rows.
      A hand-written query proves only that rows exist somewhere.
    </div>
    <div class="note">
      <b>The negative control is the load-bearing row.</b> An address belonging to nobody gets no
      domains and no candidates. Without it, a check that returns four for every input would look
      exactly like a passing check.
    </div>
  </div>
  <div class="tiny">
    <b>Deployed as</b> <span class="mono">${esc(D.SEED_RESULT.deployedSha.slice(0, 12))}</span>,
    verified against the published image by the deploy script itself.
    ${esc(D.SEED_RESULT.distProof)}
  </div>
  ${foot('T13', 'the seed landed')}`;
  return shell({ title: 'AF12.27 seed result', body });
}

/* ----------------------------------------- A11: the counter bug */

function buildCounterBug() {
  const B = D.COUNTER_BUG;
  const body = `
  <h1>The seeder wrote 48 rows and told me it wrote none</h1>
  <div class="rule"></div>
  ${take('Why this is on a ticket rather than quietly fixed',
    'The number was not merely wrong, it was uninformative in both directions. A run that wrote'
    + ' everything and a re-run that correctly wrote nothing printed the same thing.')}
  <h2>What happened</h2>
  <table class="t"><tbody>
    <tr><td style="width:120px;color:${C.MUTED}">Symptom</td><td>${esc(B.symptom)}</td></tr>
    <tr><td style="color:${C.MUTED}">Cause</td><td>${esc(B.cause)}</td></tr>
    <tr><td style="color:${C.MUTED}">Why it matters</td><td>${esc(B.whyItMatters)}</td></tr>
    <tr><td style="color:${C.MUTED}">Fix</td><td>${esc(B.fix)}</td></tr>
    <tr><td style="color:${C.MUTED}">Cross-check</td><td>${esc(B.crossCheck)}</td></tr>
  </tbody></table>
  <div class="two">
    <div class="note good">
      <b>The data was never wrong.</b> ${esc(B.dataIsFine)} Nothing needs re-running.
    </div>
    <div class="note warn">
      <b>Why no test caught it.</b> Every existing test asserted the SQL text and the bind array,
      and both were correct. The defect lived entirely in how the driver's reply was READ, which a
      test that never executes a query cannot see. The new test drives a fake query through both
      the inserted and the conflicting case.
    </div>
  </div>
  <div class="tiny">
    <b>Mutation-tested, each mutation caught by a different test:</b> remove the RETURNING clause
    and the statement test fails; put the original metadata-reading line back and the counting test
    fails. Fix in PR ${esc(B.pr)}:
    <span class="url">${esc(D.PR_BASE)}${esc(B.pr)}</span>
  </div>
  ${foot('T13', 'the counter was wrong')}`;
  return shell({ title: 'AF12.27 counter bug', body });
}

const PAGES = {
  LADDER_STATE: { build: buildLadder, title: 'The ladder, and the two tickets not finished' },
  TWO_DOMAINS: { build: buildDomains, title: 'Two new agent domains' },
  FIVE_COPIES: { build: buildCopies, title: 'One section key, five copies' },
  BUILDER_JOIN: { build: buildJoin, title: 'Access hangs on a silent string match' },
  SHIPPING_LADDER: { build: buildShipping, title: 'Five PRs, five shipping states' },
  L0_BLOCKER: { build: buildBlocker, title: 'Nine builders, one empty table' },
  TEST_EVIDENCE: { build: buildTests, title: 'What was run, and the red that is not ours' },
  NOT_ESTABLISHED: { build: buildNotDone, title: 'What this release does not establish' },
  THREE_DECISIONS: { build: buildDecisions, title: 'Three decisions, one PR each' },
  SEED_RESULT: { build: buildSeedResult, title: 'The seed landed, and the builders can see it' },
  COUNTER_BUG: { build: buildCounterBug, title: 'It wrote 48 rows and reported none' },
};

module.exports = { PAGES };
