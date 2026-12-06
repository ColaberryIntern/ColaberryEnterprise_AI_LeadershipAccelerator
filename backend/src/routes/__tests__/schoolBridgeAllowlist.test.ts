import fs from 'fs';
import path from 'path';
import { matchBridge, BRIDGE_ROUTES, NEVER_BRIDGED } from '../board/schoolBridgeAllowlist';

/** SE1.2 (CC-20261205-sch1): the portal bridge only ever reaches allowlisted portal routes, in canonical form. */
describe('matchBridge', () => {
  it('passes each allowlisted route through, rebuilt from its pattern', () => {
    expect(matchBridge('GET', '/api/portal/classroom')).toBe('/api/portal/classroom');
    expect(matchBridge('POST', '/api/portal/classroom/cards/card_42-a/complete')).toBe('/api/portal/classroom/cards/card_42-a/complete');
    expect(matchBridge('POST', '/api/portal/runtime/cards/abc/watch')).toBe('/api/portal/runtime/cards/abc/watch');
    expect(matchBridge('GET', '/api/portal/classroom/week/3')).toBe('/api/portal/classroom/week/3');
    expect(matchBridge('GET', '/api/portal/sbp/builds/p-1/stories/R0.1/prompt')).toBe('/api/portal/sbp/builds/p-1/stories/R0.1/prompt');
  });

  it('every allowlisted pattern is reachable with a valid sample (no dead entries)', () => {
    for (const r of BRIDGE_ROUTES) {
      const sample = r.pattern.replace(/:weekNum/g, '4').replace(/:[A-Za-z]+/g, 'x1');
      expect([r.pattern, matchBridge(r.method, sample)]).toEqual([r.pattern, sample]);
    }
  });

  it('refuses a method that does not match, and any method other than GET/POST', () => {
    expect(matchBridge('POST', '/api/portal/classroom')).toBeNull();
    expect(matchBridge('DELETE', '/api/portal/classroom')).toBeNull();
    expect(matchBridge('PUT', '/api/portal/runtime/cards/abc/watch')).toBeNull();
  });

  it('refuses anything off the allowlist, including billing and admin', () => {
    for (const p of ['/api/portal/billing', '/api/portal/classroom/projection', '/api/admin/users', '/api/portal/runtime/cards/abc/mentor']) {
      expect([p, matchBridge('GET', p)]).toEqual([p, null]);
    }
  });

  it('refuses non-canonical paths: encoding, traversal, empty segments, trailing slash, case, oversize, bad params', () => {
    const bad = [
      '/api/portal/sbp/builds/p-1/stories/../prompt', '/api/portal/sbp/builds/./stories/x/prompt', '/api/portal/sbp/builds/p-1/stories/a.b/../prompt',
      '/api/portal/classroom/', '//api/portal/classroom', '/api/portal//classroom', '/api/portal/classroom/../billing',
      '/api/portal/runtime/cards/..%2fbilling/watch', '/api/portal/runtime/cards/a%2Fb/watch', '/api/portal/runtime/cards/%2E%2E/watch',
      '/api/portal/runtime/cards/a%5Cb/watch', '/API/Portal/classroom', '/api/portal/classroom/week/123', '/api/portal/classroom/week/x',
      '/api/portal/runtime/cards/' + 'a'.repeat(81) + '/watch', '/api/portal/classroom?x=1', '', 'api/portal/classroom', '/' + 'a/'.repeat(200),
    ];
    for (const p of bad) expect([p, matchBridge('GET', p)]).toEqual([p, null]);
  });

  it('NEVER reaches a route that mints a credential, even if it were added to the allowlist by mistake', () => {
    const rogue = [
      { method: 'POST' as const, pattern: '/api/portal/handoff' },
      { method: 'POST' as const, pattern: '/api/portal/synapse/handoff/:sessionId' },
      { method: 'GET' as const, pattern: '/api/portal/verify' },
    ];
    expect(matchBridge('POST', '/api/portal/handoff', rogue)).toBeNull();
    expect(matchBridge('POST', '/api/portal/synapse/handoff/00000001-0000-4000-8000-000000000000', rogue)).toBeNull();
    expect(matchBridge('GET', '/api/portal/verify', rogue)).toBeNull();
    expect(matchBridge('POST', '/api/portal/handoff')).toBeNull(); // and not on the real list
    expect(BRIDGE_ROUTES.some((r) => NEVER_BRIDGED.some((n) => n.test(r.pattern)))).toBe(false);
  });

  it('SW4.6 Career tab: reaches exactly career-prep summary (GET) and interviews (POST); every other career-prep route and method is refused', () => {
    expect(matchBridge('GET', '/api/portal/career-prep/summary')).toBe('/api/portal/career-prep/summary');
    expect(matchBridge('POST', '/api/portal/career-prep/interviews')).toBe('/api/portal/career-prep/interviews');
    expect(matchBridge('POST', '/api/portal/career-prep/summary')).toBeNull();
    expect(matchBridge('GET', '/api/portal/career-prep/interviews')).toBeNull();
    for (const m of ['PATCH', 'PUT', 'DELETE']) expect([m, matchBridge(m, '/api/portal/career-prep/interviews')]).toEqual([m, null]);
    for (const [m, p] of [['GET', '/api/portal/career-prep/dashboard'], ['POST', '/api/portal/career-prep/cora'], ['POST', '/api/portal/career-prep/sessions'],
      ['GET', '/api/portal/career-prep/plans'], ['PATCH', '/api/portal/career-prep/interviews/abc'], ['POST', '/api/portal/career-prep/interviews/abc']]) {
      expect([m, p, matchBridge(m, p)]).toEqual([m, p, null]);
    }
  });
});

describe('every allowlisted route is a real portal route', () => {
  it("each METHOD + pattern is declared by a portal router under routes/ (a renamed portal route fails here, not in a student's SYNAPSE)", () => {
    const dir = path.join(__dirname, '..');
    // Whitespace removed, so `router.get(\n  '/api/...'` (careerPortfolioRoutes) matches like a one-liner.
    const src = fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      const prefix = /const P = '([^']+)'/.exec(text)?.[1]; // communityRoomsRoutes declares its paths as `${P}/...`
      return prefix ? text.split('${P}').join(prefix) : text;
    }).join(' ').replace(/\s+/g, '');
    const declared = (method: string, pattern: string) =>
      ["'", '`'].some((q) => src.includes(`router.${method.toLowerCase()}(${q}${pattern}${q}`));
    const missing = BRIDGE_ROUTES.filter((r) => !declared(r.method, r.pattern)).map((r) => `${r.method} ${r.pattern}`);
    expect(missing).toEqual([]);
    expect(declared('GET', '/api/portal/no-such-route')).toBe(false); // the check itself can fail
  });
});
