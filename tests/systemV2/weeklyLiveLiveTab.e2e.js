/**
 * weeklyLiveLiveTab.e2e.js: browser proof for the class workspace's Live tab (Basecamp WL5.3).
 *
 *     SERVE_DIR=frontend/build PW_CHANNEL=msedge node tests/systemV2/weeklyLiveLiveTab.e2e.js
 *     BASE_URL=https://enterprise.colaberry.ai PW_CHANNEL=msedge SHOTS=some/dir node tests/systemV2/weeklyLiveLiveTab.e2e.js
 *
 * Every API call is intercepted by a small fake of the Live tab API that keeps a class chat in memory,
 * seeded with one chat escalation and one private question, so it needs only the frontend and never reads
 * or writes real data. It answers both from the Live tab and checks what reached the class chat: the
 * escalation's chosen option as a reply, and the private question with its answer and without the asker's
 * name. Then each leaves the list, a moment is marked and listed, and at 1440 and 390 px nothing scrolls
 * sideways, axe finds nothing and the page raises no errors. That the real routes write to the real chat is
 * proven by liveStatus.integration.test.ts (Postgres) and the production check. Exit 1 on any failure.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const PW = require(process.env.PW_PATH || 'playwright');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const results = [];
const check = (name, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const SID = '5b8a95b7-1a88-42d5-b257-fd786d071f6e'; const CID = '6b8a95b7-1a88-42d5-b257-fd786d071f6e';
const workspace = {
  session: { id: SID, title: 'Stop Doing It Nightly (Week 8 · Workflow Automation)', cohortId: CID, cohortName: 'Cohort - December 2026', sessionNumber: 1, date: '2026-12-14', start: '18:30', end: '19:30', status: 'live', meetingLink: 'https://colaberry.zoom.us/j/8563379136' },
  plan: null, deck: { saved: true, studio: true, slides: [] }, brief: null,
  checklist: [{ key: 'session', label: 'Session in the batch', state: 'done', detail: 'Scheduled.' }],
};

/** The fake server: state that the answers change, so the next poll shows the result. */
function fakeRoom() {
  const room = {
    chat: [],
    escalations: [{ id: 'e1e1e1e1-0000-4000-8000-000000000001', question: 'Does the assistant need my email password?', options: ['No, it reads what you paste in', 'Later we connect it safely'], askedBy: 'Maria P.', askedAt: '2026-12-15T00:50:00.000Z' }],
    questions: [{ id: 'q1q1q1q1-0000-4000-8000-000000000001', content: 'Can I run this on my phone?', askedBy: 'Sam R.', askedAt: '2026-12-15T00:51:00.000Z' }],
    moments: [],
    bodies: [],
  };
  room.status = () => ({
    session: { id: SID, title: workspace.session.title, date: '2026-12-14', start: '18:30', end: '19:30', status: 'live', meetingLink: workspace.session.meetingLink, zoomMeetingId: '8563379136' },
    state: 'live', checkedIn: 34, waiting: 2,
    slide: { index: 6, number: 7, title: 'The 2 AM test', phase: 'prompt', follow: 'Run it once by hand', nextTitle: 'The bill', updatedAt: new Date().toISOString() }, slides: 16,
    pulse: { here: 10, building: 9, stuck: 3, finished: 12 }, escalations: room.escalations, questions: room.questions, moments: room.moments.slice().reverse(),
    recording: { state: 'unknown', reason: 'Zoom reports a recording only after the class ends.' }, serverTime: new Date().toISOString(),
  });
  room.answerEscalation = (id, body) => {
    const e = room.escalations.find((x) => x.id === id); if (!e) return [409, { error: 'Already answered' }];
    room.escalations = room.escalations.filter((x) => x.id !== id);
    if (body.choice === 'skip') return [200, { posted: false }];
    const answer = body.text || e.options[body.choice];
    room.chat.push({ by: body.text ? 'Ali' : 'Class assistant', content: `@${e.askedBy} ${answer}` });
    return [200, { posted: true }];
  };
  room.answerQuestion = (id, body) => {
    const q = room.questions.find((x) => x.id === id); if (!q) return [409, { error: 'Already answered' }];
    room.questions = room.questions.filter((x) => x.id !== id);
    if (body.outLoud) return [200, { posted: false }];
    room.chat.push({ by: 'Ali', content: `Q: ${q.content}\nA: ${body.text}` });
    return [200, { posted: true }];
  };
  room.mark = (body) => {
    const m = { id: `m${room.moments.length + 1}000000-0000-4000-8000-000000000000`.slice(0, 36), kind: body.kind, at: new Date().toISOString(), slideIndex: 6, slideTitle: 'The 2 AM test', note: body.note || null, by: 'a@example.com' };
    room.moments.push(m); return [201, { moment: m, deduped: false }];
  };
  return room;
}

function serve(dir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let f = path.join(dir, decodeURIComponent(req.url.split('?')[0]));
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, 'index.html');
      res.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream');
      fs.createReadStream(f).pipe(res);
    }).listen(0, () => resolve(s));
  });
}

async function main() {
  const server = process.env.SERVE_DIR ? await serve(path.resolve(process.env.SERVE_DIR)) : null;
  const base = server ? `http://localhost:${server.address().port}` : (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  const browser = await PW.chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const open = async (width, dark) => {
    const room = fakeRoom();
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: dark ? 'dark' : 'light' });
    await ctx.addInitScript(() => {
      const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '');
      localStorage.setItem('admin_token', `${b64({ alg: 'HS256' })}.${b64({ sub: 'u', email: 'a@example.com', role: 'admin', exp: 4102444800 })}.x`);
    });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/api/**', (route) => {
      const req = route.request(); const u = new URL(req.url()).pathname; const body = req.postData() ? JSON.parse(req.postData()) : null;
      if (req.method() === 'POST') room.bodies.push({ path: u, body });
      if (u.endsWith(`/live/sessions/${SID}/workspace`)) return json(route, workspace);
      if (u.endsWith(`/live/sessions/${SID}/status`)) return json(route, room.status());
      if (u.endsWith(`/live/sessions/${SID}/moments`) && req.method() === 'POST') { const [s, b] = room.mark(body); return json(route, b, s); }
      let m = /\/live\/sessions\/[^/]+\/escalations\/([^/]+)\/answer$/.exec(u);
      if (m) { const [s, b] = room.answerEscalation(m[1], body); return json(route, b, s); }
      m = /\/live\/sessions\/[^/]+\/questions\/([^/]+)\/answer$/.exec(u);
      if (m) { const [s, b] = room.answerQuestion(m[1], body); return json(route, b, s); }
      if (u.includes(`/cohorts/${CID}/dashboard`)) return json(route, { sessions: [], enrollments: [] });
      return json(route, u.endsWith('/me') ? { role: 'admin', sections: ['program'], has_portal_account: true } : {});
    });
    await page.goto(`${base}/admin/live/studio/${SID}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#ws-tab-live', { timeout: 20000 });
    await page.click('#ws-tab-live');
    await page.waitForSelector('[data-testid="lv-tab"]', { timeout: 10000 });
    return { ctx, page, errors, room };
  };
  const btn = (page, scope, name) => page.locator(`${scope} button`, { hasText: name }).first();

  try {
    for (const width of [1440, 390]) for (const dark of [false, true]) {
      const at = `${width}${dark ? ' dark' : ''}`;
      const { ctx, page, errors, room } = await open(width, dark);
      check(`${at}: live pill with the slide`, (await page.textContent('[data-testid="lv-pill"]')).includes('slide 7 of 16'));
      check(`${at}: four tiles`, (await page.$$('.clw-kpi')).length === 4);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(`${at}: no sideways scroll`, over <= 0, `${over}px`);
      await page.evaluate(AXE);
      const axe = await page.evaluate(() => window.axe.run(document.querySelector('.cls-root'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } }).then((r) => ({ v: r.violations.map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.html.slice(0, 110)).join(' | ')}`), inc: r.incomplete.filter((x) => x.id === 'color-contrast').reduce((t, x) => t + x.nodes.length, 0) })));
      check(`${at}: axe`, axe.v.length === 0 && axe.inc === 0, axe.v.concat(axe.inc ? [`${axe.inc} contrast checks undecided`] : []).join(' || ').slice(0, 700));
      if (process.env.SHOTS && !dark) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.SHOTS, `live-${width}.png`), fullPage: true }); }

      if (width === 1440 && !dark) {
        const esc = '[data-testid^="lv-esc-"]';
        await btn(page, esc, 'Later we connect it safely').click();
        await page.waitForFunction(() => !document.querySelector('[data-testid^="lv-esc-"]'), null, { timeout: 8000 }).catch(() => null);
        check('escalation answer posts the chosen option to the class chat, as a reply to the asker', room.chat.some((c) => c.content === '@Maria P. Later we connect it safely'), JSON.stringify(room.chat));
        check('the answered escalation leaves the list', !(await page.$(esc)));
        const pq = '[data-testid^="lv-q-"]';
        await page.fill(`${pq} input`, 'Yes, in the Claude app.');
        await btn(page, pq, 'Post answer').click();
        await page.waitForFunction(() => !document.querySelector('[data-testid^="lv-q-"]'), null, { timeout: 8000 }).catch(() => null);
        const posted = room.chat.find((c) => c.content.startsWith('Q: Can I run this on my phone?'));
        check('private answer posts the question and answer to the class chat', Boolean(posted) && posted.content.endsWith('A: Yes, in the Claude app.'), JSON.stringify(room.chat));
        check('the private answer never names who asked', Boolean(posted) && !posted.content.includes('Sam R.'));
        check('the request carried only the answer', room.bodies.some((b) => /questions\/.+\/answer$/.test(b.path) && JSON.stringify(b.body) === '{"text":"Yes, in the Claude app."}'));
        await btn(page, '[data-testid="lv-moments"]', 'Great line').click();
        await page.waitForSelector('[data-testid="lv-moments"] ul li', { timeout: 8000 }).catch(() => null);
        check('a marked moment is saved and listed with its slide', (await page.textContent('[data-testid="lv-moments"]')).includes('Great line · slide 7, The 2 AM test'));
        check('the questions card says nothing is waiting', (await page.textContent('[data-testid="lv-questions"]')).includes('No questions waiting'));
      }
      check(`${at}: no page errors`, errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
  } catch (e) { check('run', false, e.message); } finally { await browser.close(); if (server) server.close(); }
  console.log(`${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(results.length && results.every(Boolean) ? 0 : 1);
}
main();
