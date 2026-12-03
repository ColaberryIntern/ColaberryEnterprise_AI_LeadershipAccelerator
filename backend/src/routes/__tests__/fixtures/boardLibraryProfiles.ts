import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';

/**
 * Board profiles for libraryEndToEnd.integration.test.ts (LB3.4, CC-20261201-hn2n). Each profile is its own folder with
 * its own copy of the Tab Board's Library modules (fixtures/board-library, byte-identical to the board version in SOURCE.json)
 * and a fake `vscode` module beside them, so two profiles never share module state, exactly as two VS Code installs.
 * The modules run as the board runs them: enterprise.js (sign-in and every call), libshare.js (Share, Preview, Send for
 * approval, My shares, Take back), libreview.js and libdecide.js (the approver's queue, panel and decision) and
 * libglobal.js (browse Global, Read, Copy). Only their VS Code surface is fake: the secret store, and the boxes a
 * person answers (a pick, a note, a confirmation), which answer the way a person clicking through would.
 *
 * Deviation (recorded in the LB3.4 report): the contract unzips these from the committed intern download, but that
 * download no longer carries the Library page (Ali, 2026-12-02: full build only until LB4 passes), so the copies are
 * committed here instead, pinned by sha256.
 *
 * LB4.5: `lib()` adds the board's whole Library controller (libwire.js createLib: Add, Update, Restore, Remove, the
 * approver's Pull and the pull warnings) on the profile's Claude folder, with a clock the test moves, and `setOffline()`.
 *
 * Nothing here opens a database connection. The HTTP client is node's own http module (no global fetch is assumed), and
 * a profile can lose the answer to its next matching call (the request reaches the server, the board sees no answer).
 */

export const SOURCE_DIR = path.join(__dirname, 'board-library');
type Source = { boardVersion: string; files: Record<string, string> };
export const SOURCE = JSON.parse(fs.readFileSync(path.join(SOURCE_DIR, 'SOURCE.json'), 'utf8')) as Source;

/** Files whose bytes differ from SOURCE.json, and files in the folder that SOURCE.json does not name. [] when it is right. */
export function sourceProblems(): string[] {
  const out: string[] = [];
  for (const [f, sha] of Object.entries(SOURCE.files)) {
    const got = crypto.createHash('sha256').update(fs.readFileSync(path.join(SOURCE_DIR, f))).digest('hex');
    if (got !== sha) out.push(`${f}: sha256 ${got.slice(0, 12)} is not ${sha.slice(0, 12)}`);
  }
  for (const f of fs.readdirSync(SOURCE_DIR)) if (f !== 'SOURCE.json' && !SOURCE.files[f]) out.push(`${f}: not in SOURCE.json`);
  return out;
}

// ---- The board's own types, as far as the test uses them ----
export interface BoardError extends Error { errorClass: string; serverClass?: string; status: number }
// any: enterprise.js (plain JS) returns each route's parsed JSON; the shapes differ by route and each test narrows what it reads.
export interface Ent { get(p: string): Promise<any>; post(p: string, body: unknown): Promise<any>; beginSignIn(email: string): Promise<{ state: string }>; finishSignIn(state: string, code: string): Promise<any>; signedIn(): Promise<boolean> }
export interface LocalItem { key: string; type: 'skill' | 'command' | 'prompt'; name: string; source: string; text?: string; fillName?: string; description?: string; files?: Array<{ path: string; text: string }> }
type Handler = { handle(m: Record<string, unknown>): Promise<void> };
// any: view() is the board's page model from plain JS (libshare.js); the tests read only the fields they assert on.
export interface Shares extends Handler { read(force?: boolean): Promise<void>; view(): any; standing(): unknown }
// any: libglobal.js's page model, plain JS, read field by field by the tests.
export interface Global extends Handler { view(): any }
// any: fetch() and model() return libreview.js's plain-JS share data; the tests read only the fields they assert on.
export interface Review { sync(q: unknown): Promise<void>; fetch(id: string): Promise<any>; model(id: string): any; panel(m: Record<string, unknown>, h: Record<string, () => Promise<void>>): Promise<void>; queuePath: string }

/** The answers a person gives in VS Code's boxes, and everything the board showed them. */
export class FakeUi {
  warnings: string[] = []; status: string[] = []; copied: string[] = []; note = 'Please add an example';
  showWarningMessage = async (m: string) => { this.warnings.push(m); return undefined; };
  warn = (m: string) => { this.warnings.push(m); };
  setStatusBarMessage = (m: string) => { this.status.push(m); return { dispose() { /* nothing */ } }; };
  /** libdecide puts Cancel first; a person who means it picks the line that goes ahead. */
  showQuickPick = async (items: Array<{ go?: boolean }>) => items.find((i) => i.go);
  showInputBox = async (o: { validateInput?: (x: string) => string | null }) => (o.validateInput && o.validateInput(this.note) ? undefined : this.note);
  confirm = async () => true;
  copy = async (t: string) => { this.copied.push(t); };
}

/** A fetch for enterprise.js over node's http module, from this profile's own address. `drop` loses one answer. */
export interface Refusal { method: string; path: string; status: number; errorClass: string | null }
function httpFetch(ip: string, drops: Array<{ method: string; re: RegExp }>, refusals: Refusal[], net: { offline: boolean }) {
  // any: a stand-in for fetch's Response; enterprise.js reads only ok, status and json(), which this object has.
  return (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => new Promise<any>((resolve, reject) => {
    if (net.offline) { reject(new TypeError('fetch failed')); return; } // LB4.5: an offline board, nothing reaches the server
    const u = new URL(url), method = init.method;
    const lose = drops.findIndex((d) => d.method === method && d.re.test(u.pathname));
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, timeout: 20_000,
      headers: { ...init.headers, 'X-Forwarded-For': ip, ...(init.body ? { 'Content-Length': Buffer.byteLength(init.body) } : {}) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        if (lose >= 0) { drops.splice(lose, 1); reject(new TypeError('fetch failed')); return; } // it arrived; the answer is lost
        const text = Buffer.concat(chunks).toString('utf8'), status = res.statusCode || 0;
        if (status >= 400) {
          let errorClass: string | null = null;
          try { errorClass = JSON.parse(text).error_class ?? null; } catch { /* not JSON: the status is still recorded */ }
          refusals.push({ method, path: u.pathname, status, errorClass });
        }
        resolve({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (init.body) req.write(init.body);
    req.end();
  });
}

export interface Profile {
  label: string; dir: string; ui: FakeUi; ent: Ent; shares: Shares; global: Global; review: Review; items: LocalItem[];
  /** Every share key libshare made, in order (a replay test resends one). */
  keys: string[];
  /** Every answer of 400 or more this profile got, with the server's error_class (why a share did not send). */
  refusals: Refusal[];
  /** The next call with this method and path gets no answer (the server still received it). */
  loseNextAnswer(method: 'GET' | 'POST', re: RegExp): void;
  signIn(email: string): Promise<void>;
  /** Share one local item through Share, Preview and Send for approval; returns the draft as the page sees it. */
  // any: the draft is libshare.js's plain-JS page model; the tests read only the fields they assert on.
  share(itemKey: string, form: { name?: string; fields: Record<string, string> }): Promise<any>;
  /** The approver's whole decision: queue, panel (every part shown), audience, then the decision. */
  decide(versionId: string, decision: 'approve' | 'send_back' | 'reject', o?: { audience?: string; note?: string }): Promise<void>;
  /** Try again on a decision that got no answer (libdecide resends the identical body). */
  retryDecision(versionId: string): Promise<void>;
  mine(): Promise<Array<{ id: string; name: string; status: string; reason: string | null }>>;
  /**
   * LB4.5: the board's whole Library controller (libwire.js createLib, with libadd, libupdate, libpull and libpullwarn),
   * on this profile's Claude folder and sign-in, made on first use. Its clock is `clock.t`; tick() moves it past every
   * check interval and runs one check (recovery, reports, pull warnings, update offers), as the board's timer does.
   * lib(true) is a restart: a new controller on the same Claude folder, with nothing kept in memory.
   */
  lib(restart?: boolean): Lib;
  clock: { t: number };
  /** Every confirmation the Library controller asked; each is answered yes. */
  confirms: string[];
  /** The Claude folder this profile's Library writes to. */
  home: string;
  /** Offline: every call fails before it leaves, as with no network. */
  setOffline(on: boolean): void;
}

/** The parts of libwire.js's controller the tests use. */
export interface Lib {
  handle(m: Record<string, unknown>): Promise<void>;
  // any: libwire.js's plain-JS page model; the tests read only the fields they assert on.
  view(): any;
  // any: libadd.js's adder (plain JS): tick(), reporter.send(), pulls.view() and view() are read by the tests.
  adder: any;
  tick(): Promise<void>;
}

const PANEL_VERB = { approve: 'approve', send_back: 'sendback', reject: 'reject' } as const;
const NOOP = { repaint: async () => undefined, rerender: async () => undefined, openAsTab: async () => undefined };

/** A new profile under `root`: its own module copies, fake vscode, secret store and local items. */
export function makeProfile(root: string, label: string, o: { baseUrl: string; ip: string; codes: Map<string, string> }): Profile {
  const dir = path.join(root, label), ext = path.join(dir, 'ext'), fakeVscode = path.join(dir, 'node_modules', 'vscode');
  fs.mkdirSync(ext, { recursive: true }); fs.mkdirSync(fakeVscode, { recursive: true });
  for (const f of Object.keys(SOURCE.files)) fs.copyFileSync(path.join(SOURCE_DIR, f), path.join(ext, f));
  // libreview.js requires vscode at load; every box it opens is handed in as `ui`, so window must never be used.
  fs.writeFileSync(path.join(fakeVscode, 'index.js'),
    "module.exports = { window: new Proxy({}, { get(_t, k) { throw new Error('fake vscode: window.' + String(k) + ' was used; pass ui'); } }) };\n");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const load = (f: string) => require(path.join(ext, f));
  const secrets = new Map<string, string>(), drops: Array<{ method: string; re: RegExp }> = [], ui = new FakeUi(), items: LocalItem[] = [];
  const refusals: Refusal[] = [];
  const net = { offline: false };
  const store = { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => { secrets.set(k, v); }, delete: async (k: string) => { secrets.delete(k); } };
  const ent: Ent = new (load('enterprise.js').Enterprise)({ secrets: store, baseUrl: () => o.baseUrl, fetchFn: httpFetch(o.ip, drops, refusals, net) });
  const keys: string[] = [];
  const newKey = () => { const k = `lb34-${label}-${keys.length + 1}-${crypto.randomBytes(4).toString('hex')}`; keys.push(k); return k; };
  const shares: Shares = load('libshare.js').createShares({ home: path.join(dir, 'claude'), ent, items: () => items,
    readFiles: async (i: LocalItem) => (i.files || []).map((f) => ({ ...f })), ui, newKey });
  const global: Global = load('libglobal.js').createGlobal({ ent, standing: () => shares.standing(), recheck: () => shares.read(true), ui });
  const review: Review = load('libreview.js').createReview({ ent, ui, reload: async () => undefined, idle: async () => undefined, repaint: async () => undefined });

  async function share(itemKey: string, form: { name?: string; fields: Record<string, string> }) {
    await shares.read(true);
    await shares.handle({ type: 'lshare', key: itemKey });
    const d = shares.view().draft;
    if (!d || d.step !== 'form') throw new Error(`${label}: Share did not open a form (${d ? d.step + ' ' + d.message : 'no draft'})`);
    await shares.handle({ type: 'lsprev', key: d.id, name: form.name ?? d.name, fields: form.fields });
    const p = shares.view().draft;
    if (p.step !== 'preview' || p.blocked) throw new Error(`${label}: no sendable preview (${p.step} ${p.error || p.message})`);
    const from = refusals.length;
    await shares.handle({ type: 'lssend', key: d.id, sha256: p.sha256 });
    await shares.read(true);
    const sent = shares.view().draft;
    if (sent.step !== 'sent') {
      // Say why: the server's own answer to the send (e.g. 429 DailyLimit), not only the board's sentence.
      const why = refusals.slice(from).find((r) => r.method === 'POST' && r.path === '/api/board/library/shares');
      throw new Error(`${label}: the share was not sent (board step ${sent.step}: ${sent.message || 'no message'}; server ${why ? `${why.status} ${why.errorClass}` : 'refused nothing'})`);
    }
    return sent;
  }

  async function open(versionId: string) {
    const queue = await ent.get(review.queuePath);
    await review.sync(queue);
    await review.fetch(versionId); // C9: the envelope rebuilt here must hash to the server's sha256, or this throws
    const m = review.model(versionId);
    await review.panel({ type: 'seen', id: versionId, key: m.key, parts: m.plan.required }, NOOP);
    return m;
  }

  const home = path.join(dir, 'claude'), clock = { t: Date.now() }, confirms: string[] = [];
  let lib: Lib | null = null;
  /** LB4.5: libwire.js's createLib, as extension.js makes it, with only VS Code's boxes, tabs and the folder reader faked. */
  function makeLib(): Lib {
    fs.mkdirSync(path.join(home, 'skills'), { recursive: true });
    const libUi = { confirm: async (t: string) => { confirms.push(t); return true; }, warn: async (t: string) => { ui.warnings.push(t); return undefined; },
      info: (t: string) => { ui.status.push(t); }, copy: async (t: string) => { ui.copied.push(t); }, ask: async () => undefined };
    const tabs = { rows: () => [], fill: async () => ({ listed: true }), send: async () => '' };
    const reader = { readMine: async () => ({ items: [], folders: [], more: false, complete: true }), readFiles: async () => [] };
    const c = load('libwire.js').createLib({ folder: null, home, reader, ui: libUi, tabs, prompts: load('libprompts.js').createPrompts({ claudeDir: home }), ent, now: () => clock.t });
    return { handle: (m) => c.handle(m), view: () => c.view(), adder: c.adder,
      // reporter.send() again: the board sends reports in the background, so the test waits for them (a repeat sends nothing new).
      async tick() { clock.t += 11 * 60e3; await c.adder.tick(); await c.adder.reporter.send().catch(() => undefined); } };
  }

  return {
    label, dir, ui, ent, shares, global, review, items, keys, refusals, share, clock, confirms, home,
    lib: (restart = false) => (restart || !lib ? (lib = makeLib()) : lib),
    setOffline: (on) => { net.offline = on; },
    loseNextAnswer: (method, re) => { drops.push({ method, re }); },
    async signIn(email) {
      o.codes.delete(email);
      const { state } = await ent.beginSignIn(email);
      const code = o.codes.get(email);
      if (!code) throw new Error(`${label}: no sign-in code was mailed`);
      await ent.finishSignIn(state, code);
    },
    async decide(versionId, decision, x = {}) {
      const m = await open(versionId);
      if (x.audience) await review.panel({ type: 'aud', id: versionId, key: m.key, audience: x.audience }, NOOP);
      if (x.note) ui.note = x.note;
      await review.panel({ type: PANEL_VERB[decision], id: versionId, key: m.key }, NOOP);
    },
    async retryDecision(versionId) {
      const m = review.model(versionId);
      await review.panel({ type: 'retry', id: versionId, key: m.key }, NOOP);
    },
    async mine() { await shares.read(true); return shares.view().mine || []; },
  };
}
