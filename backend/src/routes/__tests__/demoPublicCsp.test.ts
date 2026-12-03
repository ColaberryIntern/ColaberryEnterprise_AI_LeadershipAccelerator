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

describe('the nginx precondition, pinned so the comment cannot go stale', () => {
  const conf = fs.readFileSync(NGINX_CONF, 'utf8');

  it('CONTROL: the config was actually read', () => {
    // A path typo would give an empty string, and every assertion below would
    // then pass or fail for the wrong reason.
    expect(conf.length).toBeGreaterThan(5000);
    expect(conf).toContain('location /api/');
  });

  it('has no location for the public demo route, so it still inherits the server CSP', () => {
    /*
     * THIS IS THE RATCHET. While it passes, the route inherits
     * `security-headers.conf` from the server block and production sends two CSP
     * headers, which is what the comment in `demoRoutes.ts` describes.
     *
     * When the escalated fix lands it adds `location ^~ /api/public/demo/` to
     * this file and this assertion FAILS. That is deliberate: the comment then
     * claims a live breakage that has been fixed, and a failing test is the only
     * thing that reliably makes someone go and correct it.
     *
     * The earlier version of this guard asserted strings inside
     * `security-headers.conf` instead. That file is shared with
     * `nginx/hire-refactored.conf` and keeps those strings for ever, so the
     * assertion would have survived its own fix and pinned a stale premise.
     */
    expect(conf).not.toMatch(/location[^\n]*\/api\/public\/demo/);
  });

  it('still includes the shared security headers at server level', () => {
    expect(conf).toContain('include /etc/nginx/security-headers.conf;');
  });
});
