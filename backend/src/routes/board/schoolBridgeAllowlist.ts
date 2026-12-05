/**
 * The SYNAPSE School portal bridge allowlist (SE1.2-SE1.5, CC-20261205-sch1): the ONLY portal routes a school board may
 * reach, each as METHOD + a pattern of literal segments and named params. Pure: no Express, no I/O, fully tested.
 *
 * Matching is on the canonical path only (plan audit cycle 2): the raw path must be lower-case ASCII segments, no empty
 * segment (`//`), no trailing slash, no percent-encoding at all (so no %2F, %2E or %5C), no dot segment. A param must
 * match its own pattern. The forwarded URL is REBUILT from the pattern with encodeURIComponent on each param; the raw
 * tail is never forwarded.
 *
 * NEVER add a route that mints a credential or a session (POST /api/portal/handoff mints a phone session;
 * POST /api/portal/synapse/handoff/:id mints the SYNAPSE code). A test asserts both stay unreachable.
 */
export type BridgeMethod = 'GET' | 'POST';
export interface BridgeRoute { method: BridgeMethod; pattern: string }

const PARAMS: Record<string, RegExp> = {
  cardId: /^[A-Za-z0-9_-]{1,80}$/,
  projectId: /^[A-Za-z0-9_-]{1,80}$/,
  sessionId: /^[A-Za-z0-9_-]{1,80}$/,
  roomId: /^[A-Za-z0-9_-]{1,80}$/,
  postId: /^[A-Za-z0-9_-]{1,80}$/,
  eventId: /^[A-Za-z0-9_-]{1,80}$/,
  weekNum: /^\d{1,2}$/,
};

/** SE1.2 Course. SE1.3-SE1.5 append their routes here, each with a reach test. */
export const BRIDGE_ROUTES: readonly BridgeRoute[] = [
  { method: 'GET', pattern: '/api/portal/classroom' },
  { method: 'POST', pattern: '/api/portal/classroom/cards/:cardId/complete' },
  { method: 'GET', pattern: '/api/portal/classroom/week/:weekNum' },
  { method: 'GET', pattern: '/api/portal/runtime/cards/:cardId' },
  { method: 'POST', pattern: '/api/portal/runtime/cards/:cardId/watch' },
  { method: 'GET', pattern: '/api/portal/runtime/cards/:cardId/watch' },
  { method: 'GET', pattern: '/api/portal/runtime/cards/:cardId/assessment' },
  { method: 'POST', pattern: '/api/portal/runtime/cards/:cardId/assessment' },
  { method: 'GET', pattern: '/api/portal/runtime/cards/:cardId/survey' },
  { method: 'POST', pattern: '/api/portal/runtime/cards/:cardId/survey' },
  { method: 'GET', pattern: '/api/portal/runtime/cards/:cardId/reflection' },
  { method: 'GET', pattern: '/api/portal/runtime/cards/:cardId/certificate' },
  { method: 'POST', pattern: '/api/portal/runtime/cards/:cardId/certificate' },
  { method: 'POST', pattern: '/api/portal/runtime/cards/:cardId/complete' },
];

/** Routes that mint credentials: refused even if someone adds them to BRIDGE_ROUTES by mistake. */
export const NEVER_BRIDGED: readonly RegExp[] = [/^\/api\/portal\/handoff(\/|$)/, /^\/api\/portal\/synapse\//, /^\/api\/portal\/(login|verify|magic-link|auth)(\/|$)/];

const CANONICAL = /^(\/[a-z0-9_-]+)+$/i;

/**
 * The portal path to dispatch to, or null. `tail` is what follows /api/board/school/portal (e.g. "/api/portal/classroom"),
 * exactly as it arrived (still percent-encoded): anything not canonical is refused before matching.
 */
export function matchBridge(method: string, tail: string, routes: readonly BridgeRoute[] = BRIDGE_ROUTES): string | null {
  if (method !== 'GET' && method !== 'POST') return null;
  if (typeof tail !== 'string' || tail.length > 300 || !CANONICAL.test(tail)) return null;
  const segs = tail.split('/').slice(1);
  for (const r of routes) {
    if (r.method !== method) continue;
    const pat = r.pattern.split('/').slice(1);
    if (pat.length !== segs.length) continue;
    const out: string[] = [];
    let ok = true;
    for (let i = 0; i < pat.length && ok; i++) {
      if (pat[i].startsWith(':')) {
        const re = PARAMS[pat[i].slice(1)];
        ok = !!re && re.test(segs[i]);
        if (ok) out.push(encodeURIComponent(segs[i]));
      } else {
        ok = pat[i] === segs[i]; // literal segments are case-SENSITIVE: /API/Portal/... is refused, not normalized
        if (ok) out.push(pat[i]);
      }
    }
    if (!ok) continue;
    const target = '/' + out.join('/');
    if (NEVER_BRIDGED.some((n) => n.test(target))) return null;
    return target;
  }
  return null;
}
