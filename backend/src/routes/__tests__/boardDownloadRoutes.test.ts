jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: jest.fn(), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: jest.fn() }));
jest.mock('../../services/board/boardPresence', () => ({ liveCount: jest.fn(), checkIn: jest.fn(), reposFor: jest.fn() }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { DOWNLOAD_DIR, SITE_FILES } from '../board/boardDownloadRoutes';
import { NAV_CSS, downloadPage, pageNav, type SynapsePage } from '../board/boardDownloadPage';
import { resolveBoardIdentity } from '../../services/board/boardIdentity';
import { verifyBoardToken } from '../../services/board/boardSessionService';
import { checkIn, liveCount, reposFor } from '../../services/board/boardPresence';
import { ALLOWED_SKILL, DOWNLOAD_DIR as FIXTURE_DOWNLOAD_DIR, LIBRARY_PAGE, SCHOOL_SHARED, boardInternCheckPath, boardLibraryPagePattern, entries, publicDownloadProblems, schoolSharedIn, type ZipEntry } from './fixtures/vsixZip';

/**
 * TB5.1 + TB5.3 (CC-20261130-u0st): the committed intern .vsix is the one the manifest names, carries no Ali-only file and
 * no personal id or address, and the public download serves exactly it, before sign-in, even before the board is ready.
 */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const manifest = JSON.parse(fs.readFileSync(path.join(DOWNLOAD_DIR, 'manifest.json'), 'utf8'));
const vsix = fs.readFileSync(path.join(DOWNLOAD_DIR, manifest.file));
// SW1.3: the committed School build decides which Library helpers the staff build may share with it.
const schoolManifest = JSON.parse(fs.readFileSync(path.join(DOWNLOAD_DIR, 'manifest-school.json'), 'utf8'));
const SHARED = schoolSharedIn(entries(fs.readFileSync(path.join(DOWNLOAD_DIR, schoolManifest.file))));

let errSpy: jest.SpyInstance;
beforeEach(() => { setBoardReady(false); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('the committed intern build', () => {
  const files = entries(vsix);
  it('matches its manifest (sha256 and size)', () => {
    expect(crypto.createHash('sha256').update(vsix).digest('hex')).toBe(manifest.sha256);
    expect(vsix.length).toBe(manifest.bytes);
  });
  it('is the intern flavor and contains no Ali-only module', () => {
    const names = files.map((f) => f.name);
    expect(JSON.parse(files.find((f) => f.name === 'extension/flavor.json')!.data.toString('utf8'))).toEqual({ flavor: 'intern' });
    // The same list as the extension's own checkInternVsix.js (the build-time gate), re-checked on what is committed.
    // CC-20261201-4x3a (1.66.0): the Inbox and Basecamp pages ship to staff (fed by the person's own Gmail and Enterprise);
    // Ali's server readers, his inbox defaults, Basecamp filing and the E-Intake page never do.
    for (const bad of ['remote/', 'newbuild.js', 'mail.js', 'inboxdefaults.js', 'inboxdocument.js', 'worksource.js', 'eintake']) {
      expect(names.some((n) => n.startsWith('extension/' + bad))).toBe(false);
    }
    for (const staff of ['inboxwire.js', 'gmailmail.js', 'workwire.js', 'entworksource.js', 'boardsources.js']) expect(names).toContain('extension/' + staff);
    const pkg = JSON.parse(files.find((f) => f.name === 'extension/package.json')!.data.toString('utf8'));
    expect(pkg.version).toBe(manifest.version);
    expect(pkg.contributes.commands.map((c: { command: string }) => c.command)).not.toContain('tabBoard.newBuild');
  });
  it('ships the skills its buttons call, with the installer that never overwrites (Brief -> /brief-me)', () => {
    const names = files.map((f) => f.name);
    expect(names).toContain('extension/skillseed.js');
    const skill = files.find((f) => f.name === 'extension/skills/brief-me/SKILL.md');
    expect(skill).toBeDefined();
    const text = skill!.data.toString('utf8');
    expect(text.startsWith('---\nname: brief-me')).toBe(true);
    expect(text).toContain('Installed by the Tab Board');
    // The download is public. 1.28.2 bundled a personal skill whose examples described internal work, so the only
    // skill file allowed is the one written for interns.
    expect(names.filter((n) => n.startsWith('extension/skills/'))).toEqual(['extension/skills/brief-me/SKILL.md']);
    expect(files.find((f) => f.name === 'extension/extension.js')!.data.toString('utf8')).toContain("require('./skillseed').seedSkills(");
  });
  it('names no internal repository or project', () => {
    for (const f of files) {
      expect([f.name, /ColaberryIntern\/|Services Upgrade/i.test(f.data.toString('utf8'))]).toEqual([f.name, false]);
    }
  });
  it('tells people to sign in with the email they enrolled with, not a work email', () => {
    const wire = files.find((f) => f.name === 'extension/entwire.js')!.data.toString('utf8');
    expect(wire).toContain("placeHolder: 'The email you enrolled with'");
    expect(wire).not.toContain('you@colaberry.com');
  });
  it('carries no personal Basecamp id or personal address', () => {
    for (const f of files) {
      const text = f.data.toString('utf8');
      expect([f.name, /7463955|17454835|@gmail\.com|@hotmail\.com|@outlook\.com|ali\.muwwakkil@|alimuwwakkil@/i.test(text)]).toEqual([f.name, false]);
    }
  });
});

/**
 * LB3.4 (CC-20261201-hn2n, threat T12): the public download check refuses Global content and any skill except brief-me.
 * The download is public, so it must never carry a Library item, the board's Library files, or the Library page that
 * shares, reviews and browses Global (full build only until LB4 passes). checkInternVsix.js is the build-time gate in
 * the board; this is the same rule, re-checked in CI on the file that is committed and served.
 */
describe('the public download check (Global content, skills)', () => {
  const files = entries(vsix);
  // The committed build minus the School-shared helpers (SW1.3), so each case below judges only the file it adds.
  const plus = (name: string, text = 'x'): ZipEntry[] => [...files.filter((f) => !SHARED.has(f.name)), { name, data: Buffer.from(text) }];
  const ENVELOPE = JSON.stringify({ v: 1, type: 'prompt', name: 'Prompt weekly', fields: {}, files: [{ path: 'prompt.md', text: 'Summarize the week' }] });

  it('passes the committed download, which is the manifest version, and reads the same folder the route serves', () => {
    expect(FIXTURE_DOWNLOAD_DIR).toBe(DOWNLOAD_DIR);
    expect(publicDownloadProblems(files, SHARED)).toEqual([]);
    expect(files.filter((f) => /SKILL\.md$/i.test(f.name)).map((f) => f.name)).toEqual([ALLOWED_SKILL]);
  });

  it('refuses any skill or command except brief-me, wherever it is in the zip', () => {
    for (const name of ['extension/skills/team-notes/SKILL.md', 'extension/skills/brief-me/extra.md', 'extension/skills/deploy/SKILL.md',
      'extension/commands/go.md', 'skills/x/SKILL.md', 'extension/media/SKILL.md']) {
      expect([name, publicDownloadProblems(plus(name)).length > 0]).toEqual([name, true]);
    }
  });

  it('refuses the Library page modules that share, review, browse Global, edit, add and update', () => {
    for (const m of ['libglobal', 'libglobalview', 'libshare', 'libshareprep', 'libreview', 'libdecide', 'libwire', 'libview', 'libedit',
      'libadd', 'libaddview', 'libaddchoices', 'libinstall', 'libinstallstate', 'libinstallfs', 'libinstallrecover', 'librecord', 'libglobalprompts', 'libcompare', 'libpullwarn', // LB4.1
      'libupdate', 'libupdateview', // LB4.2
      'libpull', 'libpullview']) { // LB4.4: the approver's Pull
      const name = `extension/${m}.js`;
      expect(publicDownloadProblems(plus(name))).toEqual([`${name}: a Library page module`]);
    }
    expect(publicDownloadProblems(plus('extension/libcheck.js'))).toEqual([]); // the one lib file interns get
  });

  it('SW1.3 allows only the Library helpers the committed School build also ships, never the staff Library page', () => {
    expect(SHARED.size).toBeGreaterThan(0);
    for (const n of SHARED) expect(SCHOOL_SHARED.map((m) => `extension/${m}.js`)).toContain(n);
    for (const n of SHARED) expect(publicDownloadProblems(plus(n), SHARED)).toEqual([]);
    for (const n of SHARED) expect(publicDownloadProblems(plus(n))).toEqual([`${n}: a Library page module`]); // no School build, no exception
    for (const m of ['libwire', 'libview', 'libui', 'libreview', 'libglobal', 'libshare', 'libpull']) {
      const n = `extension/${m}.js`;
      expect(publicDownloadProblems(plus(n), new Set([...SHARED, n]))).toEqual(SCHOOL_SHARED.includes(m) ? [] : [`${n}: a Library page module`]);
    }
  });

  it('SW1.3 SCHOOL_SHARED is the board\'s checkInternVsix.js list, so the two cannot drift', () => {
    const p = boardInternCheckPath();
    if (!p) return; // CI has no board checkout; the committed builds above are still checked
    const m = /^const SCHOOL_SHARED = (\[[^\]]+\]);/m.exec(fs.readFileSync(p, 'utf8'));
    expect(m && JSON.parse(m[1].replace(/'/g, '"'))).toEqual(SCHOOL_SHARED);
  });

  it('LIBRARY_PAGE is character for character the board\'s checkInternVsix.js list, so the two cannot drift', () => {
    expect(boardLibraryPagePattern('x\nconst LIBRARY_PAGE = /^a(b|c)\\.js$/; // note\n')).toBe('/^a(b|c)\\.js$/');
    expect(boardLibraryPagePattern('const OTHER = /x/;')).toBeNull();
    const p = boardInternCheckPath();
    // CI has no board checkout: the board's own libinterngatetest.js reads this file and makes the same check from that side.
    if (!p) { console.warn('checkInternVsix.js not found (set TAB_BOARD_DIR): the board-side test covers this check'); return; }
    expect(boardLibraryPagePattern(fs.readFileSync(p, 'utf8'))).toBe(LIBRARY_PAGE.toString());
  });

  it('refuses Global content: a Library or Global folder, a team- item, saved prompts, or Library text in any file', () => {
    for (const name of ['extension/library/items.json', 'extension/global/cache.json', 'extension/team-notes/prompt.md', 'extension/prompts.json', 'extension/shares-pending.json']) {
      expect([name, publicDownloadProblems(plus(name)).some((p) => p.endsWith('a Library or Global path'))]).toEqual([name, true]);
    }
    expect(publicDownloadProblems(plus('extension/media/cache.json', ENVELOPE))).toEqual(['extension/media/cache.json: holds a Library share envelope']);
    expect(publicDownloadProblems(plus('extension/notes.md', '---\nname: team-notes\n---\nbody'))).toEqual(['extension/notes.md: holds a team- skill (a Library item)']);
    expect(publicDownloadProblems(plus('extension/cache.json', '{"id":"a","approvedAt":"2026-12-01T10:00:00.000Z"}'))).toEqual(['extension/cache.json: holds an approved Library item']);
  });

  it('still allows the share safety check (libcheck.js and librules.json), which ships in both builds', () => {
    expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(['extension/libcheck.js', 'extension/librules.json']));
  });
});

describe('GET /api/board/download', () => {
  it('serves the install page with no sign-in, even while the board is starting', async () => {
    const r = await request(app).get('/api/board/download');
    expect(r.status).toBe(200); expect(r.type).toBe('text/html');
    expect(r.text).toContain('Install from VSIX'); expect(r.text).toContain(manifest.sha256); expect(r.text).toContain('/api/board/download/tab-board-intern.vsix');
  });
  it('serves exactly the manifest file as an attachment with its hash; any other name is 404', async () => {
    const r = await request(app).get('/api/board/download/tab-board-intern.vsix').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toBe('attachment; filename="tab-board-intern.vsix"');
    expect(r.headers['x-content-sha256']).toBe(manifest.sha256);
    expect(crypto.createHash('sha256').update(r.body as Buffer).digest('hex')).toBe(manifest.sha256);
    for (const p of ['/api/board/download/tab-board.vsix', '/api/board/download/..%2F..%2F.env', '/api/board/download/manifest.json']) {
      expect((await request(app).get(p)).status).toBe(404);
    }
  });
});

describe('when the file is missing from the image', () => {
  it('both routes answer 503 DownloadMissing and log it; nothing else is served', async () => {
    const real = fs.existsSync;
    const spy = jest.spyOn(fs, 'existsSync').mockImplementation((p) => (String(p).endsWith('tab-board-intern.vsix') ? false : real(p)));
    try {
      for (const p of ['/api/board/download', '/api/board/download/tab-board-intern.vsix']) {
        errSpy.mockClear();
        const r = await request(app).get(p);
        expect(r.status).toBe(503); expect(r.body.error_class).toBe('DownloadMissing');
        expect(errSpy.mock.calls.map((c) => String(c[0])).join(' ')).toContain('board_download_file_missing'); // each route logs on its own
      }
    } finally { spy.mockRestore(); }
  });
});

describe('SYNAPSE page and live count (CC-20261201-hn2n)', () => {
  it('has the download, the steps, the video, and what is live or coming next; no inline script', async () => {
    const r = await request(app).get('/api/board/download');
    for (const t of ['SYNAPSE', 'LIVE TODAY', 'COMING NEXT', 'Check Setup', 'Colaberry Virtual Office', 'synapse.mp4', 'captions.vtt', 'What other people can see']) expect(r.text).toContain(t);
    expect(r.text).not.toMatch(/Open my repo|My repos|LIVE NOW/); // SW5.6 (1.70.3): My repos removed, live people moved to Connect
    expect(r.text.match(/<script/g)).toEqual(['<script']); expect(r.text).toContain('<script src="/api/board/download/synapse.js" defer></script>');
    expect(r.text).not.toMatch(/ on[a-z]+="/); expect(r.text).not.toMatch(/ColaberryIntern|[a-z0-9._%+-]@colaberry|\bfree\b/i); // no real address; "@colaberry.com email" is allowed
  });
  it('leaves the video out when its files are missing, and escapes manifest values', () => {
    expect(downloadPage({ version: '<b>', sha256: 'a', bytes: 1 }, false)).not.toContain('<video');
    expect(downloadPage({ version: '<b>1', sha256: 'a', bytes: 1 })).toContain('&lt;b&gt;1');
  });
  it('serves each page file with its type, and video in ranges', async () => {
    for (const [f, type] of Object.entries(SITE_FILES)) { const r = await request(app).get('/api/board/download/' + f); expect([f, r.status, r.headers['content-type']]).toEqual([f, 200, type]); }
    const part = await request(app).get('/api/board/download/synapse.mp4').set('Range', 'bytes=0-99');
    expect(part.status).toBe(206); expect(part.headers['content-range']).toMatch(/^bytes 0-99\//);
    for (const f of ['constructor', '__proto__', 'site%2Fsynapse.js']) expect((await request(app).get('/api/board/download/' + f)).status).toBe(404);
  });
  it('every video, poster and captions link ends in "/", so nginx sends it to the backend, and each one works', async () => {
    const html = (await request(app).get('/api/board/download')).text;
    for (const f of ['synapse.mp4', 'poster.jpg', 'captions.vtt']) {
      expect(html.match(new RegExp(`/${f.replace('.', '\.')}[^"]?"`, 'g'))).toEqual([`/${f}/"`]);
      const r = await request(app).get(`/api/board/download/${f}/`); expect([f, r.status, r.headers['content-type']]).toEqual([f, 200, SITE_FILES[f]]);
    }
  });
  it('all three SYNAPSE pages carry the same link bar to each other, marking only themselves (Ram, 2026-12-03)', async () => {
    const pages: [SynapsePage, string][] = [['download', '/api/board/download'], ['staff', '/api/board/download/staff/'], ['guide', '/api/board/download/guide/']];
    for (const [k, url] of pages) {
      const r = await request(app).get(url);
      expect([k, r.status]).toEqual([k, 200]);
      expect([k, r.text.split(pageNav(k)).length - 1, r.text.includes(NAV_CSS)]).toEqual([k, 1, true]);
      expect([k, (r.text.match(/aria-current="page"/g) || []).length]).toEqual([k, 1]);
      for (const [, href] of pages) expect((await request(app).get(href)).status).toBe(200); // every link in the bar works
    }
    expect(pageNav('staff')).toContain('<a href="/api/board/download/staff/" aria-current="page">Staff setup</a>');
  });
  it('the install steps give the View menu route when the keyboard shortcut does nothing (Dhee, 2026-12-04)', async () => {
    for (const url of ['/api/board/download', '/api/board/download/staff/']) {
      const t = (await request(app).get(url)).text;
      expect([url, /<b>View<\/b> menu and choose <b>Command Palette<\/b>/.test(t)]).toEqual([url, true]);
    }
    expect((await request(app).get('/api/board/download')).text).toContain('<summary>Ctrl+Shift+P does nothing, or VS Code closes</summary>');
  });
  it('the live count is only a number; an error is a 503, never a wrong number', async () => {
    (liveCount as jest.Mock).mockResolvedValueOnce(4);
    expect((await request(app).get('/api/board/download/live')).body).toEqual({ live: 4 });
    (liveCount as jest.Mock).mockRejectedValueOnce(new Error('db'));
    const r = await request(app).get('/api/board/download/live'); expect(r.status).toBe(503); expect(r.body.live).toBeUndefined();
  });
});

describe('Connect your tools and the intern guide (SYNAPSE Connect, CC-20261201-hn2n)', () => {
  it('the page shows the four setup steps, read only, and links the guide; still one external script', async () => {
    const r = await request(app).get('/api/board/download');
    for (const t of ['Connect your tools', '<b>Setup</b> tab', 'Sign in to Gmail', 'read only', 'Check my email', 'My Basecamp to-dos', 'href="/api/board/download/guide/"']) expect(r.text).toContain(t);
    expect(r.text).not.toMatch(/Customize|<b>Plugins<\/b>|Connectors/); // v1.68.0 replaced the claude.ai connectors; the page no longer sends anyone there
    expect(r.text.match(/<script/g)).toEqual(['<script']);
  });
  it('the setup section still shows when the video files are missing, and the page is the same every time it is built', () => {
    const m = { version: '1.30.0', sha256: 'a'.repeat(64), bytes: 1000 };
    const without = downloadPage(m, false);
    expect(without).not.toContain('<video'); expect(without).toContain('Connect your tools'); expect(without).toContain('/api/board/download/guide/');
    expect(downloadPage(m, true)).toBe(downloadPage(m, true)); expect(without).toBe(downloadPage(m, false));
  });
  it('serves the guide at guide/ as HTML, with no script and none of the identifiers the public build forbids', async () => {
    const r = await request(app).get('/api/board/download/guide/');
    expect(r.status).toBe(200); expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(r.text).toContain('Connect your email and Basecamp'); expect(r.text).toContain('Sign in to Gmail'); expect(r.text).not.toMatch(/<b>Plugins<\/b>|LIVE NOW/); expect(r.text).not.toMatch(/<script/i);
    // The same patterns as checkInternVsix.js FORBIDDEN_TEXT.
    for (const bad of [/7463955/, /17454835/, /ali\.muwwakkil@/i, /alimuwwakkil@/i, /@gmail\.com/i, /ColaberryIntern\//i, /Services Upgrade/i]) expect([String(bad), bad.test(r.text)]).toEqual([String(bad), false]);
  });
});

describe('the staff onboarding page (CC-20261201-4x3a)', () => {
  it('serves staff/ as HTML with the three steps, the download, and no script', async () => {
    const r = await request(app).get('/api/board/download/staff/');
    expect(r.status).toBe(200); expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
    for (const t of ['Install SYNAPSE', '@colaberry.com', 'Connect your tools', 'href="/api/board/download/tab-board-intern.vsix"', 'Ask for a tool or a change', 'shows green', 'What is SYNAPSE?', 'which ones are waiting on you', 'read only']) expect(r.text).toContain(t);
    expect(r.text).not.toMatch(/<script/i); expect(r.text).not.toMatch(/ on[a-z]+="/);
  });
  it('names nobody and carries none of the identifiers the public build forbids; never the word free', async () => {
    const r = await request(app).get('/api/board/download/staff/');
    for (const bad of [/7463955/, /17454835/, /ali\.muwwakkil@/i, /alimuwwakkil@/i, /@gmail\.com/i, /ColaberryIntern\//i, /Services Upgrade/i, /[a-z0-9._%+-]@colaberry/i, /\bfree\b/i,
      /\bSai\b/, /Sohail/, /Aleem/, /\bKes\b/, /Swati/, /Taiwo/, /Jackie/, /Farhat/, /Vivek/, /Roselen/, /\bBala/, /Dhee/]) expect([String(bad), bad.test(r.text)]).toEqual([String(bad), false]);
  });
  it('every video, poster and captions link ends in "/" and each one is served with its type', async () => {
    const html = (await request(app).get('/api/board/download/staff/')).text;
    for (const f of ['staff.mp4', 'staff-poster.jpg', 'staff-captions.vtt']) {
      expect(html.match(new RegExp(`/${f.replace(/[.-]/g, (c) => '\\' + c)}[^"]?"`, 'g'))).toEqual([`/${f}/"`]);
      const r = await request(app).get(`/api/board/download/${f}/`); expect([f, r.status, r.headers['content-type']]).toEqual([f, 200, SITE_FILES[f]]);
    }
    const part = await request(app).get('/api/board/download/staff.mp4').set('Range', 'bytes=0-99'); expect(part.status).toBe(206);
  });
  it('the main download page links the staff page', async () => {
    expect((await request(app).get('/api/board/download')).text).toContain('href="/api/board/download/staff/"');
  });
});

describe('live status and repos need a sign-in that Enterprise knows', () => {
  const who = { email: 'bea@x.com', name: 'Bea', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: ['d'] };
  const auth = (known = true) => {
    (verifyBoardToken as jest.Mock).mockResolvedValue({ email: who.email, sessionId: 's1' }); (resolveBoardIdentity as jest.Mock).mockResolvedValue({ ...who, known });
    setBoardReady(true); (checkIn as jest.Mock).mockReset().mockResolvedValue({ live: 0, people: [] }); (reposFor as jest.Mock).mockReset().mockResolvedValue([]);
  };
  const beat = (body: object = { active: true }) => request(app).post('/api/board/presence').set('Authorization', 'Bearer t').send(body);
  it('refuses with no sign-in, or an email with no access, and reads nothing', async () => {
    auth();
    expect((await request(app).post('/api/board/presence').send({ active: true })).status).toBe(401);
    expect((await request(app).get('/api/board/repos')).status).toBe(401);
    auth(false);
    expect((await beat()).status).toBe(404); expect((await request(app).get('/api/board/repos').set('Authorization', 'Bearer t')).status).toBe(404);
    expect(checkIn).not.toHaveBeenCalled(); expect(reposFor).not.toHaveBeenCalled();
  });
  it('checks in as the signed-in person, whatever the body says, and refuses a bad body', async () => {
    auth();
    expect((await beat()).status).toBe(200);
    expect((checkIn as jest.Mock).mock.calls[0]).toEqual([expect.objectContaining({ email: 'bea@x.com', sessionId: 's1', isApprover: false }), true, undefined, undefined, undefined, null]);
    for (const bad of [{}, { active: 'yes' }, { active: true, email: 'ali@x.com' }]) expect((await beat(bad)).status).toBe(400);
    expect(checkIn).toHaveBeenCalledTimes(1);
  });
  it('1.73.2: a board may say its version and edition; both together, well formed, or a 400 and nothing is checked in', async () => {
    auth();
    expect((await beat({ active: false, version: '1.73.2', edition: 'staff' })).status).toBe(200);
    expect((checkIn as jest.Mock).mock.calls[0][5]).toEqual({ version: '1.73.2', edition: 'staff' });
    expect((checkIn as jest.Mock).mock.calls[0][1]).toBe(false);
    for (const bad of [{ active: true, version: '1.73.2' }, { active: true, edition: 'staff' }, { active: true, version: '1.73', edition: 'staff' },
      { active: true, version: '1.73.2; drop', edition: 'staff' }, { active: true, version: '1.73.2', edition: 'admin' }, { active: true, version: '1234.1.1', edition: 'full' }]) {
      expect((await beat(bad)).status).toBe(400);
    }
    expect(checkIn).toHaveBeenCalledTimes(1);
  });
  it('lists only the signed-in person\'s repos, and an error is a safe 500', async () => {
    auth(); (reposFor as jest.Mock).mockResolvedValue([{ name: 'o/r', url: 'https://github.com/o/r.git' }]);
    const r = await request(app).get('/api/board/repos?email=other@x.com').set('Authorization', 'Bearer t');
    expect(r.body).toEqual({ repos: [{ name: 'o/r', url: 'https://github.com/o/r.git' }] }); expect(reposFor).toHaveBeenCalledWith('bea@x.com');
    (checkIn as jest.Mock).mockRejectedValue(new Error('secret db detail'));
    const e = await beat(); expect(e.status).toBe(500); expect(JSON.stringify(e.body)).not.toContain('secret');
  });
});
