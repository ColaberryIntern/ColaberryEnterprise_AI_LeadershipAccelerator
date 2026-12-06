/**
 * The SYNAPSE School portal bridge allowlist (SE1.2-SE1.5, CC-20261205-sch1): the ONLY portal routes a school board may
 * reach, each as METHOD + a pattern of literal segments and named params. Pure: no Express, no I/O, fully tested.
 *
 * Matching is on the canonical path only (plan audit cycle 2): the raw path must be lower-case ASCII segments, no empty
 * segment (`//`), no trailing slash, no percent-encoding at all (so no %2F, %2E or %5C), no `.` or `..` segment (a dot
 * INSIDE a segment is fine: story ids look like R0.1). A param must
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
  id: /^[A-Za-z0-9_-]{1,80}$/,
  postId: /^[A-Za-z0-9_-]{1,80}$/,
  storyId: /^[A-Za-z0-9_.-]{1,80}$/,
  weekNum: /^\d{1,2}$/,
};

/** SE1.2 Course, SE1.3 Project, SE1.4 Connect, SE1.5 Campus; every entry is reach-tested. */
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
  // SE2.4: the Reflection tab saves through the same route as the portal's own Reflection card (ReflectionReview.tsx).
  // The generic /complete keeps written text only for evidence types, so without this a student's reflection is lost.
  { method: 'POST', pattern: '/api/portal/runtime/cards/:cardId/week-review/signals' },
  { method: 'GET', pattern: '/api/portal/runtime/cards/:cardId/certificate' },
  { method: 'POST', pattern: '/api/portal/runtime/cards/:cardId/certificate' },
  { method: 'POST', pattern: '/api/portal/runtime/cards/:cardId/complete' },
  // SE1.3 Project: the Student Build Pipeline wizard and the student's own repo status (portal ownership checks apply).
  { method: 'POST', pattern: '/api/portal/sbp/intake/questions' },
  { method: 'POST', pattern: '/api/portal/sbp/intake/extract' },
  { method: 'POST', pattern: '/api/portal/sbp/intake/preview' },
  // SE2.5: the ONLY sanctioned way to get a project id for a new build (projectRoutes.ts, resolveProjectForNewBuild:
  // reuses an untouched active project, else creates and activates one, serialized per student). Without it the
  // wizard could only build into the active project, the portal's known "new build merged into my old one" bug.
  { method: 'POST', pattern: '/api/portal/projects' },
  { method: 'POST', pattern: '/api/portal/sbp/builds' },
  { method: 'GET', pattern: '/api/portal/sbp/builds/:projectId' },
  { method: 'POST', pattern: '/api/portal/sbp/builds/:projectId/publish' },
  { method: 'POST', pattern: '/api/portal/sbp/builds/:projectId/retry' },
  { method: 'GET', pattern: '/api/portal/sbp/builds/:projectId/stories/:storyId/prompt' },
  { method: 'GET', pattern: '/api/portal/sbp/intake/:projectId/review' },
  { method: 'POST', pattern: '/api/portal/sbp/intake/:projectId/corrections' },
  { method: 'GET', pattern: '/api/portal/github/status' },
  // SE1.4 Connect: rooms, messages and video join (communityRoomsRoutes, COMMUNITY_ROOMS_ENABLED applies), presence,
  // the people panel, friends and DMs (participantRoutes). Room access is the portal's (cohort privacy, staff short-circuit).
  { method: 'GET', pattern: '/api/portal/community/home' },
  { method: 'GET', pattern: '/api/portal/community/people' },
  { method: 'GET', pattern: '/api/portal/community/rooms' },
  { method: 'GET', pattern: '/api/portal/community/rooms/:id' },
  { method: 'POST', pattern: '/api/portal/community/rooms/:id/join' },
  { method: 'POST', pattern: '/api/portal/community/rooms/:id/join-video' },
  { method: 'POST', pattern: '/api/portal/community/rooms/:id/presence' },
  { method: 'GET', pattern: '/api/portal/community/rooms/:id/messages' },
  { method: 'POST', pattern: '/api/portal/community/rooms/:id/messages' },
  { method: 'POST', pattern: '/api/portal/community/presence/ping' },
  { method: 'GET', pattern: '/api/portal/cohort/presence' },
  { method: 'GET', pattern: '/api/portal/people/panel' },
  { method: 'POST', pattern: '/api/portal/friends/request' },
  { method: 'POST', pattern: '/api/portal/friends/respond' },
  { method: 'POST', pattern: '/api/portal/dm/open' },
  { method: 'GET', pattern: '/api/portal/dm/conversations' },
  { method: 'GET', pattern: '/api/portal/dm/:roomId/messages' },
  { method: 'POST', pattern: '/api/portal/dm/:roomId/send' },
  { method: 'POST', pattern: '/api/portal/dm/:roomId/read' },
  // SE1.5 Campus: path + schedule (campusRoutes, campusWeekdaySessionsRoutes), events and RSVPs (participantRoutes open
  // house, communityRoomsRoutes bookings), the community feed (posts, comments, likes, report), the portfolio summary
  // (careerPortfolioRoutes, read only) and cert prep (certPrepRoutes.ts:76-267: start, answer, complete).
  { method: 'GET', pattern: '/api/portal/campus/my-progress' },
  { method: 'GET', pattern: '/api/portal/campus/weekday-sessions' },
  { method: 'GET', pattern: '/api/portal/events' },
  { method: 'POST', pattern: '/api/portal/open-house/:id/rsvp' },
  { method: 'GET', pattern: '/api/portal/community/rooms/:id/bookings' },
  { method: 'POST', pattern: '/api/portal/community/bookings/:id/rsvp' },
  { method: 'POST', pattern: '/api/portal/community/bookings/:id/join' },
  { method: 'GET', pattern: '/api/portal/community/posts' },
  { method: 'POST', pattern: '/api/portal/community/posts' },
  { method: 'GET', pattern: '/api/portal/community/posts/:postId' },
  { method: 'GET', pattern: '/api/portal/community/posts/:postId/comments' },
  { method: 'POST', pattern: '/api/portal/community/posts/:postId/comments' },
  { method: 'POST', pattern: '/api/portal/community/posts/:postId/like' },
  { method: 'POST', pattern: '/api/portal/community/posts/:postId/report' },
  { method: 'GET', pattern: '/api/portal/career/portfolio-page' },
  { method: 'GET', pattern: '/api/portal/cert-prep' },
  { method: 'GET', pattern: '/api/portal/cert-prep/domains' },
  { method: 'GET', pattern: '/api/portal/cert-prep/sessions' },
  { method: 'POST', pattern: '/api/portal/cert-prep/sessions' },
  { method: 'GET', pattern: '/api/portal/cert-prep/sessions/:sessionId' },
  { method: 'POST', pattern: '/api/portal/cert-prep/sessions/:sessionId/responses' },
  { method: 'POST', pattern: '/api/portal/cert-prep/sessions/:sessionId/complete' },
  // SW4.6 (CC-20261205-sch1): the SYNAPSE School Career tab. Your interviews (read) and Add an interview from a job
  // description (the portal writes the practice questions). Video attempts, phone mocks and plans stay on the website.
  { method: 'GET', pattern: '/api/portal/career-prep/summary' },
  { method: 'POST', pattern: '/api/portal/career-prep/interviews' },
];

/** Routes that mint credentials: refused even if someone adds them to BRIDGE_ROUTES by mistake. */
export const NEVER_BRIDGED: readonly RegExp[] = [/^\/api\/portal\/handoff(\/|$)/, /^\/api\/portal\/synapse\//, /^\/api\/portal\/(login|verify|magic-link|auth)(\/|$)/];

const CANONICAL = /^(\/[a-z0-9_.-]+)+$/i;
const DOT_SEGMENT = /(^|\/)\.{1,2}(\/|$)/;

/**
 * The portal path to dispatch to, or null. `tail` is what follows /api/board/school/portal (e.g. "/api/portal/classroom"),
 * exactly as it arrived (still percent-encoded): anything not canonical is refused before matching.
 */
export function matchBridge(method: string, tail: string, routes: readonly BridgeRoute[] = BRIDGE_ROUTES): string | null {
  if (method !== 'GET' && method !== 'POST') return null;
  if (typeof tail !== 'string' || tail.length > 300 || !CANONICAL.test(tail) || DOT_SEGMENT.test(tail)) return null;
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
