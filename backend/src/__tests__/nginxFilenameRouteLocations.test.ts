import * as fs from 'fs';
import * as path from 'path';
import { locations, proxiesToBackend, winner } from './helpers/nginxLocations';

/**
 * A backend route that serves a FILENAME must have a `^~` location, or nginx answers it
 * from the static root.
 *
 * WHY THIS EXISTS. In nginx a regex location beats a prefix location unless the prefix
 * carries `^~`. `nginx.conf` declares `location ~* \.vtt$` and
 * `location ~* \.(mp4|webm|m4a)$` (plus an image set), so ANY backend path ending in one of
 * those extensions is captured by the regex and answered `try_files $uri =404` out of the
 * static root, with a `public` cache header, before the proxy is ever considered.
 *
 * This has already cost one production incident: `/m/` shipped as a plain prefix location
 * and the public host 404'd every signed image on 2026-09-15, while the backend route
 * answered correctly when reached directly. `/m/` was then given `^~`.
 *
 * It nearly cost a second. `/bm/` (signed replay playback, added 2026-10-04) shipped with no
 * nginx location at all; an independent verifier caught it before the first deploy. Nothing
 * in the build, `nginx -t`, or any test would have failed - the breakage is purely a
 * consequence of location-matching precedence.
 *
 * So this suite is driven by the ROUTES, not by the config: it discovers every public
 * non-`/api` prefix the backend registers and requires each to be classified. A new public
 * file route therefore fails here until someone decides, in writing, whether it needs `^~`.
 */

const ROUTES_DIR = path.resolve(__dirname, '..', 'routes');
const NGINX = path.resolve(__dirname, '..', '..', '..', 'nginx', 'nginx.conf');

/**
 * Prefixes whose final path segment is a FILENAME, so a request under them can end in an
 * extension a regex location claims. These must carry `^~`.
 */
const FILENAME_BEARING: Record<string, string> = {
  '/m/': 'mediaFetchRoutes - /m/:brand/:file, e.g. /m/<brand>/<sha256>.png',
  '/bm/': 'broadcastMediaRoutes - /bm/broadcast/:occurrenceId/:asset, e.g. .../replay.mp4',
};

/**
 * Prefixes that need `^~` for exactly the same precedence reason as the media routes above,
 * but which are NOT media.
 *
 * This bucket exists because the original two conflated two independent properties: "a regex
 * location can steal this path" and "this path is seeked". `/lp/` has the first and not the
 * second — a landing-page slug may contain a dot, so the static-file regex can claim it, but
 * nothing under `/lp/` is ever range-requested, and `proxy_buffering off` on an HTML page
 * would be a cost with no benefit. Filing it under EXTENSIONLESS instead would have been
 * false (its slugs are precisely the ones that carry dots) and would have asserted only that
 * SOME location exists, which is the weaker claim that let `/m/` 404 in production.
 */
const GUARDED_NON_STREAMING: Record<string, string> = {
  '/lp/': 'publicLandingPageRoutes - /lp/:brand/:slug, where a slug may contain a dot',
};

/**
 * Prefixes whose segments are slugs, tags or codes and never carry an extension. They still
 * need a location so they reach the backend at all, but `^~` is not load-bearing for them.
 */
const EXTENSIONLESS: Record<string, string> = {
  // NOT "the whole JSON API", which is what this said until 2026-12-14 and was the reason
  // the walkthrough's 404 got past this suite. The /api namespace does serve files; the
  // sub-prefixes that do are in FILENAME_BEARING_API below, and each needs its own `^~`.
  // `/api/` itself must stay an unguarded prefix - see the assertion at the bottom.
  '/api/': 'the JSON API, minus the file-serving sub-prefixes listed in FILENAME_BEARING_API',
  '/health/': 'healthRoutes - /health/full',
  '/i/': 'openclawShortLinkRoutes - /i/:tag',
  '/qr/': 'qrRedirectRoutes - /qr/:slug',
  '/r/': 'trackedLinkRedirectRoutes - /r/:shortCode',
};

/**
 * Sub-prefixes INSIDE /api that serve filenames, each of which needs its own `^~`.
 *
 * This bucket exists because the discovery below reads only non-/api prefixes, so an /api
 * route that serves a file was invisible to this suite. That blind spot cost the platform
 * walkthrough its video on 2026-12-14: `GET /api/platform-view/<token>/walkthrough/video.mp4`
 * was answered out of the static root, the Watch button opened a player that could not load,
 * and nothing here failed. Listing these by hand is the honest fix, because a path like
 * `<token>/walkthrough/video.mp4` is assembled by a serve map rather than written as a route
 * literal, so no regex over `routes/` can find it.
 *
 * The value is an example request path. It is not decoration: the assertions below run
 * nginx's selection order against it, which is the claim that matters.
 */
const FILENAME_BEARING_API: Record<string, string> = {
  '/api/platform-view/':
    '/api/platform-view/<token>/walkthrough/video.mp4 and /captions.vtt, served by platformBuildRoutes',
};

/** Every `/<prefix>/` a router registers outside the /api namespace. */
function discoveredPrefixes(): string[] {
  const found = new Set<string>();
  for (const file of fs.readdirSync(ROUTES_DIR).filter((f) => f.endsWith('.ts'))) {
    const src = fs.readFileSync(path.join(ROUTES_DIR, file), 'utf8');
    for (const m of src.matchAll(/router\.(?:get|post|put|patch|delete)\(\s*'(\/[a-z0-9-]+)\//g)) {
      found.add(`${m[1]}/`);
    }
  }
  return [...found].sort();
}

const nginxConf = fs.readFileSync(NGINX, 'utf8');

/** `location ^~ /bm/ {` — the prefix form that outranks a regex. */
function hasGuardedLocation(prefix: string): boolean {
  const bare = prefix.replace(/\/$/, '');
  return new RegExp(`location\\s+\\^~\\s+${bare}/?\\s*\\{`).test(nginxConf);
}

/** Any location at all for this prefix, guarded or not. */
function hasAnyLocation(prefix: string): boolean {
  const bare = prefix.replace(/\/$/, '');
  return new RegExp(`location\\s+(?:\\^~\\s+)?${bare}/?\\s*\\{`).test(nginxConf);
}

describe('the discovery itself is working', () => {
  // A green run over an empty list proves nothing. These two assertions are the positive
  // control for every assertion below.
  it('finds the public route prefixes', () => {
    const found = discoveredPrefixes();
    expect(found.length).toBeGreaterThanOrEqual(5);
    expect(found).toContain('/m/');
    expect(found).toContain('/bm/');
  });

  it('finds the regex locations that make `^~` necessary', () => {
    // If these ever disappear, the `^~` requirement below becomes vacuous and this suite
    // should be re-read rather than quietly kept passing.
    expect(nginxConf).toMatch(/location\s+~\*\s+\\\.\(mp4\|webm\|m4a\)\$/);
    expect(nginxConf).toMatch(/location\s+~\*\s+\\\.vtt\$/);
  });
});

describe('every public route prefix is classified', () => {
  it('leaves no prefix undecided — a new public file route must choose', () => {
    const undecided = discoveredPrefixes().filter(
      (p) => !(p in FILENAME_BEARING) && !(p in GUARDED_NON_STREAMING) && !(p in EXTENSIONLESS),
    );
    // If this fails, add the prefix to FILENAME_BEARING (media, needs `^~` AND streaming),
    // GUARDED_NON_STREAMING (needs `^~`, never seeked) or EXTENSIONLESS, with a one-line
    // reason. Do not delete the assertion.
    expect(undecided).toEqual([]);
  });

  it('classifies nothing that no longer exists', () => {
    const found = new Set(discoveredPrefixes());
    const stale = [
      ...Object.keys(FILENAME_BEARING), ...Object.keys(GUARDED_NON_STREAMING), ...Object.keys(EXTENSIONLESS),
    ].filter((p) => !found.has(p));
    expect(stale).toEqual([]);
  });
});

describe('filename-bearing prefixes carry `^~`', () => {
  for (const [prefix, why] of Object.entries(FILENAME_BEARING)) {
    it(`${prefix} has a \`^~\` location — ${why}`, () => {
      expect(hasGuardedLocation(prefix)).toBe(true);
    });

    it(`${prefix} proxies to the backend`, () => {
      const bare = prefix.replace(/\/$/, '');
      const block = new RegExp(
        `location\\s+\\^~\\s+${bare}/?\\s*\\{([^}]*)\\}`,
      ).exec(nginxConf);
      expect(block).not.toBeNull();
      expect(block![1]).toMatch(/proxy_pass\s+http:\/\/accelerator-backend:3001\s*;/);
    });

    it(`${prefix} streams instead of spooling — a seek must not wait on a temp file`, () => {
      const bare = prefix.replace(/\/$/, '');
      const block = new RegExp(`location\\s+\\^~\\s+${bare}/?\\s*\\{([^}]*)\\}`).exec(nginxConf);
      expect(block![1]).toMatch(/proxy_buffering\s+off\s*;/);
      expect(block![1]).toMatch(/proxy_max_temp_file_size\s+0\s*;/);
    });
  }
});

describe('guarded non-streaming prefixes carry `^~` and proxy', () => {
  for (const [prefix, why] of Object.entries(GUARDED_NON_STREAMING)) {
    it(`${prefix} has a \`^~\` location — ${why}`, () => {
      expect(hasGuardedLocation(prefix)).toBe(true);
    });

    it(`${prefix} proxies to the backend`, () => {
      const bare = prefix.replace(/\/$/, '');
      const block = new RegExp(`location\\s+\\^~\\s+${bare}/?\\s*\\{([^}]*)\\}`).exec(nginxConf);
      expect(block).not.toBeNull();
      expect(block![1]).toMatch(/proxy_pass\s+http:\/\/accelerator-backend:3001\s*;/);
    });
  }
});

describe('extensionless prefixes still reach the backend', () => {
  for (const [prefix, why] of Object.entries(EXTENSIONLESS)) {
    it(`${prefix} has a location — ${why}`, () => {
      expect(hasAnyLocation(prefix)).toBe(true);
    });
  }
});

/**
 * The /api sub-prefixes, checked by running nginx's selection order rather than by asking
 * whether a `^~` block exists somewhere. For a TOP-LEVEL prefix those two questions have
 * the same answer, which is why the suites above get away with the cheaper one. For a
 * sub-prefix they do not: `/api/platform-view/` has to beat both the extension regexes AND
 * the shorter `/api/` prefix, and only the selection order answers that.
 */
describe('file-serving /api sub-prefixes win their own paths', () => {
  const LOCS = locations(nginxConf);

  // A green run over an empty parse proves nothing.
  it('parsed the config at all', () => {
    expect(LOCS.length).toBeGreaterThan(20);
    expect(LOCS.some((l) => l.op === '~*' && /mp4/.test(l.pattern))).toBe(true);
  });

  /**
   * The helper's quoted-pattern branch, which nothing above exercises: a `^~` prefix wins
   * before any regex is evaluated, so these assertions stay green even when quoted patterns
   * are parsed as `undefined`. That matters because `new RegExp(undefined)` is `/(?:)/`,
   * which matches EVERY path, so a silent failure here does not degrade the model, it
   * inverts it. nginx needs the quotes precisely because these patterns contain braces.
   */
  it('reads quoted regex patterns whole, braces included', () => {
    const quoted = LOCS.filter((l) => l.op === '~' && l.pattern.startsWith('^/api/'));
    expect(quoted.length).toBeGreaterThan(5);
    expect(quoted.every((l) => typeof l.pattern === 'string' && l.pattern.endsWith('$'))).toBe(true);
    expect(quoted.some((l) => l.pattern.includes('{36}'))).toBe(true);
  });

  // Deliberately NOT shaped like a real signed token. Location matching cares only that
  // this is one path segment, so realism buys nothing here, while a base64 `eyJ...` string
  // is flagged as a possible leaked JWT by the secret scanner on every commit that touches
  // this file. The dot is kept because the real token carries one.
  const TOKEN = 'view-token-placeholder.not-a-real-signature';

  for (const [prefix, why] of Object.entries(FILENAME_BEARING_API)) {
    const paths = [
      `${prefix}${TOKEN}/`,
      `${prefix}${TOKEN}/demo/`,
      `${prefix}${TOKEN}/product-demo/`,
      `${prefix}${TOKEN}/walkthrough/`,
      `${prefix}${TOKEN}/walkthrough/video.mp4`,
      `${prefix}${TOKEN}/walkthrough/captions.vtt`,
      `${prefix}${TOKEN}/__platform/storage-shim.js`,
    ];

    it.each(paths)(`%s is served by ${prefix} and reaches the backend`, (p) => {
      const w = winner(p, LOCS);
      expect(w?.pattern).toBe(prefix);
      expect(w?.op).toBe('^~');
      expect(proxiesToBackend(w)).toBe(true);
    });

    it(`${prefix} streams instead of spooling - ${why}`, () => {
      const w = winner(`${prefix}${TOKEN}/walkthrough/video.mp4`, LOCS);
      expect(w!.body).toMatch(/proxy_buffering\s+off\s*;/);
      expect(w!.body).toMatch(/proxy_max_temp_file_size\s+0\s*;/);
    });
  }

  /**
   * The tempting wrong fix. Putting `^~` on `/api/` itself would also stop the extension
   * regexes stealing the media, and would simultaneously outrank the ~30 regex locations
   * that raise client_max_body_size per upload, silently restoring nginx's 1 MB default for
   * every one of them. nginxUploadLimits.contract.test.ts would catch the consequence; this
   * catches the cause, which is the cheaper place to find it.
   */
  it('/api/ itself stays an unguarded prefix, or every raised upload limit dies with it', () => {
    const api = LOCS.filter((l) => l.pattern === '/api/');
    expect(api).toHaveLength(1);
    expect(api[0].op).toBe('prefix');
  });

  /**
   * A positive control for the MODEL, not for the config: a check that only ever reports
   * success cannot be trusted to report failure. On a config shaped like this one but with
   * the guard downgraded to a plain prefix, the extension regex must win.
   */
  it('the model reports the hijack when the guard is absent', () => {
    const unguarded = `
      http { server {
        location /api/ { proxy_pass http://accelerator-backend:3001; }
        location /api/platform-view/ { proxy_pass http://accelerator-backend:3001; }
        location ~* \\.(mp4|webm|m4a)$ { try_files $uri =404; }
      } }`;
    const locs = locations(unguarded);
    const stolen = winner(`/api/platform-view/${TOKEN}/walkthrough/video.mp4`, locs);
    expect(stolen?.op).toBe('~*');
    expect(proxiesToBackend(stolen)).toBe(false);

    // and with `^~` restored, the same path goes back to the application
    const guarded = unguarded.replace('location /api/platform-view/', 'location ^~ /api/platform-view/');
    const kept = winner(`/api/platform-view/${TOKEN}/walkthrough/video.mp4`, locations(guarded));
    expect(kept?.op).toBe('^~');
    expect(proxiesToBackend(kept)).toBe(true);
  });
});
