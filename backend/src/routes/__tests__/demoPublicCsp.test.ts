/**
 * The public demo route's Content-Security-Policy, and where the duplicate
 * header actually comes from.
 *
 * WHAT THIS PINS. The application sends exactly ONE CSP on this route even with
 * Helmet mounted ahead of it, because `res.set` replaces. Production shows TWO,
 * and the second is nginx's `add_header`, which appends. That distinction is not
 * academic: a session read the route's own comment, concluded Helmet was the
 * duplicate, and filed a defect against the wrong component. So the mechanism is
 * asserted here rather than described in prose that can go stale.
 *
 * WHAT IT CANNOT PIN. nginx is not in this process. No unit test can observe the
 * appended header, which is exactly why the duplicate survived this long. What
 * CAN be asserted is the precondition: no `location` block exists for this route,
 * so it still inherits the server-level include. That assertion flips the day the
 * escalated nginx fix lands, and the failure is the point - it forces the comment
 * in `demoRoutes.ts` to be rewritten instead of quietly describing a world that
 * has changed.
 *
 * TOKEN CHOICE MATTERS. The route rejects a malformed token before any database
 * round trip (`demoRoutes.ts`: length <= 128 and `^[A-Za-z0-9_-]+$`). A token with
 * dots fails that regex, so these tests never reach `Project.findOne`. The probe
 * token used against production, `zzqq-not-a-real-token`, PASSES the regex -
 * hyphens are allowed - and copying it here would pull the database into a unit
 * test.
 */
import express from 'express';
import fs from 'fs';
import helmet from 'helmet';
import path from 'path';
import request from 'supertest';

import demoRouter from '../demoRoutes';

/** Dotted, so the cheap guard rejects it before the dynamic model import. */
const BAD_TOKEN = 'zzqq.not.a.real.token';

/**
 * Mounted exactly as `server.ts` does it: `helmet()` at line 272, then
 * `app.use(demoRoutes)` at line 337 with NO path prefix, because the router
 * declares the full path itself (`router.get('/api/public/demo/:token')`).
 *
 * Mounting it under a prefix instead makes the real path
 * `/api/public/demo/api/public/demo/:token`, nothing matches, and Express's
 * finalhandler answers with its own `Content-Security-Policy: default-src
 * 'none'`. A test that only counted CSP headers would have passed against that
 * - one header, no duplicate - while exercising none of this route. The header
 * assertions below are what caught it.
 */
function app() {
  const a = express();
  a.use(helmet());
  a.use(demoRouter);
  return a;
}

const NGINX_CONF = path.join(__dirname, '..', '..', '..', '..', 'nginx', 'nginx.conf');

describe('the application sends exactly one CSP, so Helmet is not the duplicate', () => {
  it('returns one Content-Security-Policy header, and it is the route\'s own', async () => {
    const res = await request(app()).get(`/api/public/demo/${BAD_TOKEN}`);

    expect(res.status).toBe(404);
    const header = res.headers['content-security-policy'];
    // supertest collapses repeats into a comma-joined string, so a second header
    // would show up here rather than being invisible.
    expect(typeof header).toBe('string');
    expect(header).toContain("default-src 'self'");
    // Helmet's own policy has no frame-ancestors allow-list, so this proves the
    // route's header is the one that survived rather than Helmet's.
    expect(header).toContain('https://hire.refactored.ai');
    expect(header).not.toContain('connect.facebook.net'); // that is nginx's, added outside this process
  });

  it('serves the 404 body under the stricter script-src, not the nonce one', async () => {
    const res = await request(app()).get(`/api/public/demo/${BAD_TOKEN}`);
    const header = String(res.headers['content-security-policy']);
    expect(header).toContain("script-src 'none'");
    expect(header).not.toContain('nonce-');
  });

  it('carries the rest of the public-route headers', async () => {
    const res = await request(app()).get(`/api/public/demo/${BAD_TOKEN}`);
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.headers['cache-control']).toBe('no-store, max-age=0');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });

  it('sends NO X-Frame-Options, because Helmet set one and it blocks the embed', async () => {
    /*
     * `helmet()` is mounted ahead of the router in this app, exactly as in
     * `server.ts`, and it sets `X-Frame-Options: SAMEORIGIN`. This route never set
     * that header, so `res.set` never displaced it: it was going out alongside a
     * `frame-ancestors` list that names two other origins, and SAMEORIGIN forbids
     * cross-origin framing on its own. There is no value of XFO meaning "defer to
     * CSP", so `publicHeaders` removes it outright.
     *
     * If this assertion ever fails, the published case-study embed is broken again
     * and the CSP will look perfectly correct while it happens.
     */
    const res = await request(app()).get(`/api/public/demo/${BAD_TOKEN}`);
    expect(res.headers['x-frame-options']).toBeUndefined();
  });

  it('CONTROL: Helmet really is mounted, so the test above removed something real', async () => {
    // Without this, the assertion above would pass just as well against an app
    // where Helmet had never run and nothing needed removing.
    const bare = express();
    bare.use(helmet());
    bare.get('/probe', (_req, res) => res.send('ok'));
    const res = await request(bare).get('/probe');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('names all three frame-ancestors origins', async () => {
    const res = await request(app()).get(`/api/public/demo/${BAD_TOKEN}`);
    const header = String(res.headers['content-security-policy']);
    expect(header).toContain("frame-ancestors 'self'");
    expect(header).toContain('https://enterprise.colaberry.ai');
    expect(header).toContain('https://hire.refactored.ai');
  });

  it('CONTROL: an origin that is NOT allowed does not appear', async () => {
    // Without this, every assertion above could be passing against a policy
    // that happens to contain every string tested.
    const res = await request(app()).get(`/api/public/demo/${BAD_TOKEN}`);
    const header = String(res.headers['content-security-policy']);
    expect(header).not.toContain('https://zzqq-not-an-allowed-origin.example');
  });
});

/**
 * The demo's own nginx location, extracted by brace matching.
 *
 * Split on /\r?\n/ rather than '\n'. On a Windows checkout with
 * core.autocrlf=true every line ends with a carriage return, and four unrelated
 * suites in this repo fail locally for exactly that reason while passing in CI.
 * A guard that only works on one operating system is a guard people learn to
 * ignore.
 */
function demoLocationBlock(conf: string): string | null {
  const lines = conf.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s*location\s+\^~\s+\/api\/public\/demo\/\s*\{/.test(l));
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && /^\s*\}\s*$/.test(l));
  if (end === -1) return null;
  return lines.slice(start, end + 1).join('\n');
}

describe('the demo route has its own nginx location, and it is the right shape', () => {
  const conf = fs.readFileSync(NGINX_CONF, 'utf8');

  it('CONTROL: the config was actually read', () => {
    // A path typo would give an empty string, and every assertion below would
    // then pass or fail for the wrong reason.
    expect(conf.length).toBeGreaterThan(5000);
    expect(conf).toContain('location /api/');
  });

  it('declares a location for the public demo route', () => {
    /*
     * This assertion is the inverse of the one it replaces. Until 2026-12-03 this
     * file asserted that NO such location existed, which was true and was the
     * reason production sent two CSP headers. That guard was built to fail the day
     * the fix landed, so that this comment and the one in `demoRoutes.ts` could not
     * keep describing a world that had changed. It did its job; this is the
     * rewrite it forced.
     */
    expect(demoLocationBlock(conf)).not.toBeNull();
  });

  it('does NOT include the shared security headers, which is the whole fix', () => {
    const block = demoLocationBlock(conf)!;
    expect(block).not.toContain('security-headers.conf');
  });

  it('declares its own add_header, or it would inherit the CSP it is trying to avoid', () => {
    /*
     * THE TRAP THIS PINS. nginx drops inherited add_header directives ONLY in a
     * block that declares at least one of its own. An empty location block would
     * therefore still inherit every server-level header, including the policy this
     * change exists to stop, while looking exactly like a fix. Someone tidying
     * "redundant" headers out of this block would silently restore the bug.
     */
    const block = demoLocationBlock(conf)!;
    expect(block).toMatch(/add_header\s+\S+/);
  });

  it('omits the three headers the route owns or must not carry', () => {
    const block = demoLocationBlock(conf)!;
    // The route sets its own, per response, with a nonce.
    expect(block).not.toMatch(/add_header\s+Content-Security-Policy/i);
    // The route sets no-referrer; the server value is weaker and, being last, won.
    expect(block).not.toMatch(/add_header\s+Referrer-Policy/i);
    // SAMEORIGIN forbids the cross-origin framing frame-ancestors exists to allow.
    expect(block).not.toMatch(/add_header\s+X-Frame-Options/i);
  });

  it('CONTROL: it does keep the headers that are not in conflict', () => {
    // Without this, the assertions above would also pass against a block that
    // declared no add_header at all, or against an empty string.
    const block = demoLocationBlock(conf)!;
    expect(block).toMatch(/add_header\s+X-Content-Type-Options/i);
    expect(block).toMatch(/add_header\s+Strict-Transport-Security/i);
  });

  it('still proxies to the backend, since a location does not inherit proxy settings', () => {
    // A location that omits proxy_pass does not fall back to the one in
    // `location /api/`. It stops serving, which is a 502 rather than a subtle bug.
    const block = demoLocationBlock(conf)!;
    expect(block).toContain('proxy_pass http://accelerator-backend:3001;');
    expect(block).toMatch(/proxy_set_header\s+Host/);
  });

  it('still includes the shared security headers at server level for everything else', () => {
    expect(conf).toContain('include /etc/nginx/security-headers.conf;');
  });
});
