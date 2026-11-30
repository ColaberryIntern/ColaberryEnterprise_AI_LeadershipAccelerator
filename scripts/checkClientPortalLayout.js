#!/usr/bin/env node
/**
 * EP1.2 layout check for the Enterprise Client Portal: loads /ai-project at 1440 and 390 px wide and
 * FAILS (exit 1) if the page scrolls sideways or Home does not render. Saves a screenshot per width.
 *
 * Two modes:
 *   node scripts/checkClientPortalLayout.js --serve <CRA build dir> --stub      # local build, API stubbed
 *   node scripts/checkClientPortalLayout.js --base https://enterprise.colaberry.ai --token-file <f>   # live
 * Options: --out <dir> (screenshots; default tmp/client-portal-layout). Checks every screen in SCREENS_TO_CHECK.
 *
 * The live mode uses a real participant token for a TEST client (ali+ address) whose switch is on; the
 * token is read from a file and never printed. Single responsibility: measure and screenshot, nothing else.
 * Failure modes: navigation timeout (30 s) or missing Home exits 1 with the reason; it never retries.
 */
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright');
const { createSafeContext, safeScreenshot } = require('./captureHelpers');

const arg = (f, d) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : d; };
const WIDTHS = [1440, 390];
const HOME_FIXTURE = {
  company: 'Layout Check Company', stage: 'build',
  needed: [{ id: 'r1', title: 'Upload November pay applications with a deliberately long title to test wrapping', detail: null, ownerName: 'Dana (Billing)', dueOn: '2026-12-04', status: 'open' }],
  nextMeeting: { id: 'm1', startsAt: '2026-12-03T21:00:00.000Z', endsAt: '2026-12-03T21:30:00.000Z', link: 'https://example.com/j/1' },
  demo: { state: 'ready', message: 'Your Command Center and demo are ready.', commandCenterUrl: 'https://example.com/cc', demoUrl: 'https://example.com/demo', linkExpiresAt: null },
  team: [{ name: 'William', role: 'account_lead' }, { name: 'Karun', role: 'delivery_lead' }],
  activity: [{ kind: 'file', title: 'job list (Nov).xlsx', at: '2026-12-01T10:00:00.000Z' }],
};

/** Static server with SPA fallback for a CRA build directory. Resolves to its base URL. */
function serve(dir) {
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/\.\.+/g, '');
    let file = path.join(dir, rel);
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html');
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

/** A syntactically valid, unsigned participant token for the stubbed mode only (the API is stubbed). */
function fakeToken() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'layout-check', role: 'participant', exp: Math.floor(Date.now() / 1000) + 3600 })}.x`;
}

/** Playwright's own Chromium when installed, else the machine's Microsoft Edge (common on Windows dev boxes). */
async function launch() {
  try {
    return await chromium.launch();
  } catch (err) {
    console.error(`Playwright Chromium unavailable (${String(err.message).split(/\r?\n/)[0]}); trying Microsoft Edge`);
    return chromium.launch({ channel: 'msedge' });
  }
}

const PROJECT_FIXTURE = {
  company: HOME_FIXTURE.company,
  milestones: [
    { id: 'a', title: 'Discovery and data review', dueOn: '2026-11-07', status: 'done', whatYouSee: 'Process map, data inventory' },
    { id: 'b', title: 'Build, with a deliberately long milestone name to test wrapping on a phone', dueOn: '2026-12-05', status: 'in_progress', whatYouSee: 'Estimating assistant in the Command Center' },
    { id: 'c', title: 'Go live', dueOn: null, status: 'planned', whatYouSee: null },
  ],
  demo: HOME_FIXTURE.demo,
};

const FILES_FIXTURE = {
  requests: [
    { id: 'r1', title: 'November pay applications, with a deliberately long title to test wrapping on a phone', detail: 'All five jobs, signed.', ownerName: 'Dana (Billing)', dueOn: '2026-12-04', status: 'open', files: [] },
    { id: 'r2', title: 'Job list', detail: null, ownerName: null, dueOn: null, status: 'submitted', files: [{ id: 'f9', name: 'jobs-november-final-v3-with-a-long-name.xlsx', size: 48211, mime: 'x', uploadedAt: '2026-12-01T10:00:00.000Z', fromUs: false }] },
  ],
  shared: [{ id: 'f1', name: 'Pilot plan.pdf', size: 3145728, mime: 'application/pdf', uploadedAt: '2026-12-01T10:00:00.000Z', fromUs: true }],
  uploads: [],
};

const MEETINGS_FIXTURE = {
  upcoming: [{ id: 'm1', startsAt: '2026-12-03T22:00:00.000Z', endsAt: '2026-12-03T22:30:00.000Z', link: 'https://example.com/meet', recap: null }],
  past: [{ id: 'p1', startsAt: '2026-11-24T22:00:00.000Z', endsAt: '2026-11-24T22:30:00.000Z', link: null,
    recap: { summary: 'We agreed the retainage rounding rule and the November pay application format, with a deliberately long sentence.', decisions: ['Round retainage to the nearest dollar'],
      actions: [{ text: 'Send November pay applications', owner: 'Dana (Billing)', dueOn: '2026-12-04' }], recordingUrl: 'https://example.com/rec' } }],
};

const TEAM_FIXTURE = {
  ours: [{ name: 'William', role: 'account_lead' }, { name: 'Karun', role: 'delivery_lead' }],
  theirs: [
    { enrollmentId: 'o', name: 'Jordan Lee', email: 'jordan.lee@northline-glass-example.com', role: 'admin', joined: true },
    { enrollmentId: 'd', name: 'Dana Reyes, Billing and Accounts Payable', email: 'dana@northline-glass-example.com', role: 'viewer', joined: false },
  ],
  accessRequests: [{ id: 'a1', system: 'Procore', detail: 'Read-only API key for the estimating project, with a deliberately long description', status: 'in_progress', createdAt: '2026-12-01T00:00:00Z' }],
};

const DISCOVERY_FIXTURE = {
  people: [{ enrollmentId: 'o', name: 'Jordan Lee' }, { enrollmentId: 'd', name: 'Dana Reyes, Billing and Accounts Payable' }],
  questionnaires: [{ id: 'q1', title: 'Discovery questions', status: 'open', sections: [
    { id: 's1', title: 'Business process', assignee: { enrollmentId: 'o', name: 'Jordan Lee' }, answered: 2, total: 2, canEdit: true,
      questions: [{ id: 'bp1', text: 'Which process do you want the pilot to improve, from the first step to the last?', answer: 'Estimating glass that needs a structural calculation.', updatedAt: null },
        { id: 'bp2', text: 'Who does this work today?', answer: 'Two estimators', updatedAt: null }] },
    { id: 's2', title: 'Data and systems, with a deliberately long section title to test wrapping', assignee: null, answered: 0, total: 1, canEdit: true,
      questions: [{ id: 'ds1', text: 'Which systems hold the information this process uses (for example ERP, CRM, spreadsheets, email)?', answer: '', updatedAt: null }] },
    { id: 's3', title: 'People and rollout', assignee: { enrollmentId: 'd', name: 'Dana Reyes, Billing and Accounts Payable' }, answered: 0, total: 1, canEdit: false,
      questions: [{ id: 'pr1', text: 'Who will use the pilot day to day?', answer: '', updatedAt: null }] },
  ] }],
};

const PROPOSAL_FIXTURE = {
  proposal: { id: 'p3', version: 3, title: 'AI estimating pilot, with a deliberately long proposal title to test wrapping', summary: 'Scope, agents, data and success measures.',
    sections: ['Scope', 'Payment milestones and a deliberately long section name'],
    documents: [{ fileId: 'f1', label: 'Technical proposal', name: 'northline-technical-proposal-v3-final-with-a-long-name.pdf' }],
    comments: [{ id: 'c1', section: 'Payment milestones', body: 'Can the second payment move to after testing?', author: 'Jordan Lee', at: '2026-11-20T01:00:00Z',
      replies: [{ id: 'r1', body: 'Yes, updated in v3.', author: 'William', byClient: false, at: '2026-11-20T02:00:00Z' }] }],
    acceptance: null },
  history: [{ version: 3, at: '2026-11-20T00:00:00Z' }, { version: 2, at: '2026-11-17T00:00:00Z' }, { version: 1, at: '2026-11-12T00:00:00Z' }],
  canComment: true, canAccept: true,
};

const DECISIONS_FIXTURE = {
  waiting: [{ id: 'd1', question: 'Round retainage to the nearest dollar on every pay application, a deliberately long question?', context: 'Asked by Karun, affects pay application math', askedAt: '2026-11-24T00:00:00Z', answer: null, answeredBy: null, answeredAt: null }],
  log: [{ id: 'd2', question: 'Pilot uses the November job list', context: null, askedAt: '2026-11-20T00:00:00Z', answer: 'yes', answeredBy: 'Dana Reyes, Billing and Accounts Payable', answeredAt: '2026-11-24T10:00:00Z' }],
  canAnswer: true,
};

const ISSUES_FIXTURE = {
  canReport: true,
  issues: [
    { id: 'i2', number: 15, title: 'Drop-off detail missing on the quote, with a deliberately long title to test wrapping', detail: null, severity: 'medium', status: 'in_progress', reportedBy: 'Dana Reyes, Billing and Accounts Payable', reportedAt: '2026-11-28T00:00:00Z', updatedAt: '2026-11-30T09:00:00Z',
      notes: [{ id: 'n1', body: 'The fix is in testing and ships with the next build.', at: '2026-11-30T09:00:00Z' }] },
    { id: 'i1', number: 14, title: 'Round-trip jobs priced one way', detail: null, severity: 'high', status: 'fixed', reportedBy: 'Jordan Lee', reportedAt: '2026-11-25T00:00:00Z', updatedAt: '2026-11-26T00:00:00Z', notes: [] },
  ],
};

const BILLING_FIXTURE = {
  contract: { title: 'AI estimating pilot', term: 'pilot, 12 weeks, with a deliberately long term description', status: 'signed', signedOn: '2026-11-21' },
  invoices: [
    { number: 'INV-2026-0001-LONG', description: 'Signing, with a deliberately long milestone name to test wrapping on a phone', amountCents: 1500000, status: 'paid', dueOn: '2026-11-21', sentOn: '2026-11-21', paidOn: '2026-11-30', overdue: false },
    { number: 'INV-2', description: 'Test complete', amountCents: 123456789, status: 'sent', dueOn: '2026-12-15', sentOn: '2026-12-01', paidOn: null, overdue: true },
    { number: 'INV-3', description: 'Go live + 30 days', amountCents: 1000000, status: 'planned', dueOn: null, sentOn: null, paidOn: null, overdue: false },
  ],
  totals: { invoicedCents: 124956789, paidCents: 1500000, outstandingCents: 123456789, overdueCount: 1 },
};

const TRAINING_FIXTURE = {
  seats: 20, seatsUsed: 2, canInvite: true, trainingUrl: '/portal/today',
  learners: [{ name: 'Dana Reyes, Billing and Accounts Payable, a deliberately long name', rung: 'AI Enabled II', readiness: 64, streak: 12 }, { name: 'Jordan Lee', rung: 'AI Aware I', readiness: 8, streak: 0 }],
  waiting: [{ id: 'w1', email: 'a.very.long.email.address.to.test.wrapping@northline-glass-example.com', requestedAt: '2026-11-30T10:00:00Z' }],
};

/** Every built client screen: its URL and the element that proves it rendered. EP1.3 Project, EP1.5 Files, EP1.6 Meetings, EP1.7 Team, EP2.1 Discovery, EP2.2 Proposal (with the EP2.4 decisions), EP2.5 Issues, EP3.1 Billing, EP3.2 Training (all ten). */
const SCREENS_TO_CHECK = [
  { name: 'home', path: '/ai-project', testid: 'client-home' },
  { name: 'project', path: '/ai-project/project', testid: 'client-project' },
  { name: 'files', path: '/ai-project/files', testid: 'client-files' },
  { name: 'meetings', path: '/ai-project/meetings', testid: 'client-meetings' },
  { name: 'team', path: '/ai-project/team', testid: 'client-team' },
  { name: 'questions', path: '/ai-project/questions', testid: 'client-discovery' },
  { name: 'proposal', path: '/ai-project/proposal', testid: 'client-proposal' },
  { name: 'issues', path: '/ai-project/issues', testid: 'client-issues' },
  { name: 'billing', path: '/ai-project/billing', testid: 'client-billing' },
  { name: 'training', path: '/ai-project/training', testid: 'client-training' },
];

async function stubApi(page) {
  await page.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('**/api/portal/client/portal-status', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: true, role: 'admin' }) }));
  await page.route('**/api/portal/client/home', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(HOME_FIXTURE) }));
  await page.route('**/api/portal/client/team', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TEAM_FIXTURE) }));
  await page.route('**/api/portal/client/meetings', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MEETINGS_FIXTURE) }));
  await page.route('**/api/portal/client/files', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FILES_FIXTURE) }));
  await page.route('**/api/portal/client/training', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TRAINING_FIXTURE) }));
  await page.route('**/api/portal/client/billing', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BILLING_FIXTURE) }));
  await page.route('**/api/portal/client/issues', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ISSUES_FIXTURE) }));
  await page.route('**/api/portal/client/decisions', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(DECISIONS_FIXTURE) }));
  await page.route('**/api/portal/client/proposal', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PROPOSAL_FIXTURE) }));
  await page.route('**/api/portal/client/questions', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(DISCOVERY_FIXTURE) }));
  await page.route('**/api/portal/client/project', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PROJECT_FIXTURE) }));
}

async function checkWidth(browser, base, width, token, stub, out, screen) {
  const context = await createSafeContext(browser, { token, viewport: { width, height: 900 } });
  const page = await context.newPage();
  if (stub) await stubApi(page);
  await page.goto(`${base}${screen.path}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const rendered = await page.waitForSelector(`[data-testid="${screen.testid}"]`, { timeout: 30_000 }).then(() => true, () => false);
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  const shot = path.join(out, `client-${screen.name}-${width}.png`);
  await safeScreenshot(page, shot, { fullPage: true });
  await context.close();
  return { screen: screen.name, width, rendered, scrollWidth, innerWidth, overflow: scrollWidth > innerWidth, shot };
}

async function main() {
  const out = path.resolve(arg('--out', 'tmp/client-portal-layout'));
  fs.mkdirSync(out, { recursive: true });
  const stub = process.argv.includes('--stub');
  const served = arg('--serve') ? await serve(path.resolve(arg('--serve'))) : null;
  const base = served ? served.base : arg('--base');
  if (!base) throw new Error('give --serve <build dir> or --base <url>');
  const tokenFile = arg('--token-file');
  const token = stub ? fakeToken() : tokenFile ? fs.readFileSync(tokenFile, 'utf8').trim() : null;
  if (!token) throw new Error('live mode needs --token-file');
  let browser;
  try {
    browser = await launch();
    const results = [];
    for (const screen of SCREENS_TO_CHECK) for (const w of WIDTHS) results.push(await checkWidth(browser, base, w, token, stub, out, screen));
    console.log(JSON.stringify(results, null, 1));
    const bad = results.filter((r) => !r.rendered || r.overflow);
    if (bad.length) { console.error(`FAIL: ${bad.map((r) => `${r.screen} ${r.width}px ${!r.rendered ? 'did not render' : `scrollWidth ${r.scrollWidth} > ${r.innerWidth}`}`).join('; ')}`); process.exitCode = 1; }
    else console.log(`PASS: ${SCREENS_TO_CHECK.map((x) => x.name).join(', ')} rendered at 1440 and 390 with no sideways scroll`);
  } finally {
    if (browser) await browser.close();
    if (served) { served.server.closeAllConnections?.(); served.server.close(); }
  }
}

main().catch((err) => { console.error(`FAIL: ${err.message}`); process.exitCode = 1; });
