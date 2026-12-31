'use strict';
// The board's connection to Enterprise (enterprise.colaberry.ai): sign-in and every API call.
//
// Sign-in (Ali, 2026-11-30: "just their email"): the person types their work email in VS Code; Enterprise emails a
// 6-digit code to it; they type the code. No browser and no portal page. The code proves they own that inbox (an email
// alone would let anyone sign in as anyone). The session token is kept in VS Code's secret storage (the OS keychain),
// never on disk, never in a log or a message.
//
// Failure modes handled: Enterprise down or slow (15 s timeout; GETs retried twice, 1 s then 3 s; writes
// never retried, so a request can't be filed twice), signed out (AuthError, 401 only: the token is dropped and the
// board says so), not allowed (ForbiddenError, 403: shown, still signed in, not retried), bad input (ValidationError,
// shown), rate limited (RateLimitError). A code for an unknown or expired sign-in is refused before anything is sent.
// Base URL must be https on colaberry.ai (or http://localhost for development).
//
// C10 (LB3.1, CC-20261201-hn2n): every error keeps the HTTP status (`status`) and the server's own error_class
// (`serverClass`, when the answer had one), plus the Library's refusal details (`detail`: findings, limit, resetsAt).
// Only a 401 clears the sign-in. Up to and including 1.41.0 a 403 did too (fixed in 1.42.0), which signed a person out of the whole board for a
// refusal such as "only an approver decides this" (requireApprover, requireBuilder, requireGovTeam); requireBoard, the
// only sign-in check, answers 401. Library reads (/api/board/library/... GETs) get one try of 10 seconds, so a slow
// Library never holds the board for 50 seconds; every other call keeps its timeout and retries.
const crypto = require('crypto');

const TOKEN_KEY = 'tabBoard.enterpriseToken';
const MAX_TIMEOUT_MS = 120000, TIMEOUT_MS = 15000, RETRY_MS = [1000, 3000], STATE_TTL_MS = 10 * 60 * 1000, LIBRARY_READ_MS = 10000;
const LIBRARY = /^\/api\/board\/library\//;

class BoardError extends Error { constructor(cls, msg, status) { super(msg); this.errorClass = cls; this.status = status || 0; } }
const CLASS = /^[A-Za-z]{1,40}$/;
/** The board's class for an HTTP answer, with the server's own class and the Library's refusal details kept. */
function errorFor(status, msg, data) {
  const cls = status === 401 ? 'AuthError' : status === 403 ? 'ForbiddenError'
    : [400, 404, 409, 413, 422].includes(status) ? 'ValidationError' : status === 429 ? 'RateLimitError' : 'UpstreamUnavailable';
  const e = new BoardError(cls, msg, status), d = data && typeof data === 'object' ? data : {};
  if (typeof d.error_class === 'string' && CLASS.test(d.error_class)) e.serverClass = d.error_class;
  if (typeof d.reason === 'string' && /^[a-z_]{1,40}$/.test(d.reason)) e.reason = d.reason; // SE2.1: 401 access_ended (SYNAPSE School) shows the enroll page
  const findings = Array.isArray(d.findings) ? d.findings.slice(0, 200).filter((f) => f && typeof f.file === 'string' && typeof f.rule === 'string')
    .map((f) => ({ file: f.file.slice(0, 200), line: Number(f.line) || 0, rule: f.rule.slice(0, 60), level: f.level === 'warn' ? 'warn' : 'block' })) : undefined;
  e.detail = { ...(findings ? { findings } : {}), ...(Number.isFinite(d.limit) ? { limit: d.limit } : {}), ...(typeof d.resetsAt === 'string' ? { resetsAt: d.resetsAt.slice(0, 40) } : {}),
    ...(Number.isInteger(d.lastChangeNumber) && d.lastChangeNumber >= 0 ? { lastChangeNumber: d.lastChangeNumber } : {}), // LB4.1 InstallConflict (D11)
    ...(Array.isArray(d.problems) ? { problems: d.problems.filter((x) => typeof x === 'string').slice(0, 8).map((x) => x.slice(0, 300)) } : {}), // the bid rubric's shape problems (2026-12-03)
    // GR1 (CC-20261222-tmag): a governed refusal's every reason ({rule, detail}), so a grant refusal is shown whole, not cut at 200.
    ...(Array.isArray(d.issues) ? { issues: d.issues.filter((x) => x && typeof x.detail === 'string').slice(0, 12).map((x) => x.detail.slice(0, 400)) } : {}) };
  return e;
}
/** Errors that are answers, not trouble on the way: never retried. */
const FINAL = new Set(['AuthError', 'ForbiddenError', 'ValidationError']);

/** https on colaberry.ai, or localhost for development. Anything else is refused. */
function checkBase(url) {
  let u;
  try { u = new URL(String(url || '')); } catch { throw new BoardError('ValidationError', 'the Enterprise address is not a URL'); }
  const local = u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
  if (!local && !(u.protocol === 'https:' && /(^|\.)colaberry\.ai$/.test(u.hostname))) throw new BoardError('ValidationError', 'the Enterprise address must be https on colaberry.ai');
  return u.origin;
}
const looksLikeToken = (t) => typeof t === 'string' && t.length <= 4096 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(t);

class Enterprise {
  /** secrets: VS Code SecretStorage. baseUrl(): settings. fetchFn/now/wait: for tests. */
  constructor({ secrets, baseUrl, fetchFn = globalThis.fetch, now = Date.now, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    Object.assign(this, { secrets, baseUrl, fetchFn, now, wait, states: new Map() });
  }

  token() { return this.secrets.get(TOKEN_KEY); }
  async signedIn() { return looksLikeToken(await this.token()); }
  async signOut() { await this.secrets.delete(TOKEN_KEY); }

  /**
   * Step 1: ask Enterprise to email a 6-digit code to this work email. Returns the state the code is bound to.
   * Enterprise answers the same way whether or not the email has an account.
   */
  async beginSignIn(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]{1,64}@[^\s@]{1,255}$/.test(e)) throw new BoardError('ValidationError', 'type the email you use for work');
    const state = crypto.randomBytes(24).toString('hex');
    for (const [s, v] of this.states) if (this.now() - v.at > STATE_TTL_MS) this.states.delete(s);
    const out = await this.call('POST', '/api/board/session/start', { email: e, state }, { anonymous: true });
    this.states.set(state, { at: this.now(), email: e });
    return { state, message: (out && out.message) || 'If that email is on Enterprise, a code is on its way.' };
  }

  /** Step 2: the code from the email. Trades it for this board's session; returns who signed in, or throws. */
  async finishSignIn(state, code) {
    const v = this.states.get(state);
    if (!v || this.now() - v.at > STATE_TTL_MS) throw new BoardError('AuthError', 'that sign-in expired. Start again');
    if (!/^\d{6}$/.test(String(code || '').trim())) throw new BoardError('ValidationError', 'the code is 6 digits');
    const out = await this.call('POST', '/api/board/session/verify', { email: v.email, code: String(code).trim(), state }, { anonymous: true });
    this.states.delete(state);
    if (!out || !looksLikeToken(out.token)) throw new BoardError('AuthError', 'Enterprise did not send a usable sign-in');
    await this.secrets.store(TOKEN_KEY, out.token);
    try { return await this.get('/api/board/me'); } catch (e) { if (e.errorClass === 'AuthError') await this.signOut(); throw e; }
  }

  get(path) { return this.call('GET', path); }
  /** opts.timeoutMs: a longer clock for one slow write (the Marketplace Draft, MK2.5: up to two AI calls on the server). */
  post(path, body, opts) { return this.call('POST', path, body, opts); }

  /** One API call. GETs retry on timeouts, 5xx and 429 (twice), except Library reads (one 10 s try); writes never retry. Only 401 signs the board out. */
  async call(method, path, body, { anonymous = false, timeoutMs = 0 } = {}) {
    if (!/^\/api\/board\/[A-Za-z0-9/_?=&.%-]*$/.test(path)) throw new BoardError('ValidationError', 'not a board API path');
    const base = checkBase(this.baseUrl()), token = anonymous ? null : await this.token();
    if (!anonymous && !looksLikeToken(token)) throw new BoardError('AuthError', 'not signed in to Enterprise');
    const libraryRead = method === 'GET' && LIBRARY.test(path);
    const tries = method === 'GET' && !libraryRead ? RETRY_MS.length + 1 : 1, limit = timeoutMs > 0 ? Math.min(timeoutMs, MAX_TIMEOUT_MS) : libraryRead ? LIBRARY_READ_MS : TIMEOUT_MS;
    let last;
    for (let i = 0; i < tries; i++) {
      if (i) await this.wait(RETRY_MS[i - 1]);
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), limit);
      try {
        const res = await this.fetchFn(base + path, { method, signal: ctl.signal,
          headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined });
        let data = null;
        try { data = await res.json(); } catch { /* empty or not JSON */ }
        if (res.ok) return data;
        const msg = (data && typeof data.error === 'string' ? data.error : 'Enterprise answered ' + res.status).slice(0, 200);
        last = errorFor(res.status, msg, data);
        if (last.errorClass === 'AuthError') { if (!anonymous) await this.signOut(); throw last; }
        if (FINAL.has(last.errorClass)) throw last;
      } catch (e) {
        if (e instanceof BoardError && FINAL.has(e.errorClass)) throw e;
        last = e instanceof BoardError ? e : new BoardError(e && e.name === 'AbortError' ? 'TimeoutError' : 'UpstreamUnavailable',
          e && e.name === 'AbortError' ? `Enterprise took over ${limit / 1000} seconds` : 'Enterprise could not be reached');
      } finally { clearTimeout(timer); }
    }
    throw last;
  }
}

module.exports = { Enterprise, BoardError, checkBase, looksLikeToken, TOKEN_KEY };
