/**
 * Claude Academy badge LINKS as completion proof.
 *
 * WHY THIS EXISTS: an uploaded certificate image or PDF can be edited - the
 * recipient name on it is just pixels - and Swati raised that twice. A badge
 * link lives on Anthropic's own domain, so a student cannot forge the page it
 * points at. The link is therefore better evidence than the file, which is the
 * whole point of accepting it.
 *
 * WHICH LINK, AND WHY IT IS `/verify/` AND NOT `/badges/`: Claude Academy has
 * two different badge URLs, and only one of them is any use to a reviewer.
 *
 *   - `/badges/<badgeId>`   the learner's OWN badge page. Behind their session.
 *                           Nobody else can open it, so storing one gives the
 *                           reviewer a link that fails for them.
 *   - `/verify/<verifyCode>` the PUBLIC authenticity page. Academy's own
 *                           description of it is "Check the authenticity of a
 *                           Claude Academy completion badge", and the badge
 *                           page promises, in Anthropic's words, that "anyone
 *                           with the link can see this badge, including your
 *                           name, and confirm it's yours".
 *
 * The student gets the second one from the "Copy link" button under "Badge
 * actions" on their badge page; the same URL is what Academy's "Add to
 * LinkedIn" button sends as the credential URL. So `/verify/<code>` is the only
 * form accepted here, and a pasted `/badges/<id>` is rejected with a message
 * naming that button, rather than stored as proof the reviewer cannot open.
 *
 * NOT EVERY BADGE HAS ONE. Academy only produces a public link when the badge
 * is not private; for a private course it says "this badge is from a private
 * course, so it has no public link". Those students have no link to paste, so
 * the certificate upload has to keep working alongside this. A link is an
 * additional way to prove completion, never a replacement for the file.
 *
 * URL SAFETY: this validates an EXACT host rather than blocklisting bad ones.
 * `academy.claude.com` is the only accepted host, so loopback, private ranges,
 * cloud-metadata addresses (169.254.169.254) and every other SSRF target are
 * excluded by construction rather than by a list that has to stay complete.
 * Query strings and fragments are dropped, which also removes the tracking
 * parameters described below.
 *
 * WE DO NOT FETCH THE LINK, and nothing stored or shown claims otherwise:
 * `verification: 'unverified_link'` says so explicitly, following the same
 * convention as claudeStudioService. The verify page renders its contents in
 * the browser from an RPC rather than in the HTML, so a plain server-side GET
 * returns the same empty shell for a real code and a made-up one and would
 * prove nothing. Reading it for real means calling that RPC, which is a
 * separate change with its own evidence.
 *
 * REAL-WORLD INPUT: badge links reaching us through email are rewritten by the
 * mail client. Links found in this system's own stored mail had been mangled to
 * `academy.claude.com/badges/&source=gmail&ust=...`, with the id stripped out
 * entirely. A student who copies the link out of their email will therefore
 * paste something that looks right and identifies no badge. That case gets its
 * own error message telling them where to copy the link from instead, because
 * "invalid link" would send them back to the same email to do the same thing.
 */

/** The only host a badge link can live on. Exact match, not a suffix match. */
export const ACADEMY_BADGE_HOST = 'academy.claude.com';

/** The public, reviewer-openable path. `/badges/` is the private one. */
export const ACADEMY_VERIFY_PATH = 'verify';

/** Marks stored proof whose destination we have NOT inspected. */
export const UNVERIFIED_LINK = 'unverified_link' as const;

/** Generous enough for a real link, short enough to reject pasted junk. */
const MAX_URL = 2048;

/**
 * Verify-code bounds. Anthropic's code format is not documented to us, so these
 * are deliberately loose - they reject empty and obviously-wrong input without
 * pretending to know the exact format.
 */
const MIN_CODE = 8;
const MAX_CODE = 256;

/** Tracking parameters seen appended to badge links by mail clients. */
const MAIL_TRACKING_KEYS = ['source', 'ust', 'usg', 'utm_source', 'utm_medium', 'utm_campaign'];

/**
 * Where a student finds the link we actually want. Taken from Academy's own
 * button labels so we never tell a student to press something that is not
 * there.
 */
const WHERE_TO_COPY =
  'Open your badge on Claude Academy and press "Copy link" under "Badge actions".';

const err = (message: string, status = 400) => Object.assign(new Error(message), { status });

/**
 * PURE - validate a pasted Claude Academy badge link and return it normalized
 * (scheme + host + `/verify/<code>`, with any query string and fragment
 * removed). Throws a student-readable 400 otherwise.
 *
 * Never fetches. See the module comment for why.
 */
export function validateAcademyBadgeUrl(raw: string): string {
  const value = String(raw ?? '').trim();
  if (!value) throw err('Paste your badge link to continue.');
  if (value.length > MAX_URL) throw err('That link is too long to be a badge link.');

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw err('That is not a valid link. Paste the whole thing, starting with https://');
  }

  if (url.protocol !== 'https:') {
    throw err('A badge link must start with https://');
  }
  if (url.username || url.password) {
    throw err('That link has a username or password in it. Paste the plain badge link instead.');
  }

  if (url.hostname.toLowerCase() !== ACADEMY_BADGE_HOST) {
    throw err(
      `A badge link has to be on ${ACADEMY_BADGE_HOST}. ` + WHERE_TO_COPY
    );
  }

  // Path must be exactly /verify/<code>, with nothing nested underneath.
  const segments = url.pathname.split('/').filter((s) => s.length > 0);
  const head = (segments[0] || '').toLowerCase();

  // The private-page case, and the single most likely thing a student pastes:
  // they copy the address bar while looking at their own badge. Worth its own
  // message, because the link is not wrong so much as not shareable.
  if (head === 'badges' || head === 'certificates') {
    throw err(
      'That is your own badge page, which only you can sign in and see. ' +
        'We need the public link that proves it to someone else. ' +
        WHERE_TO_COPY
    );
  }

  if (segments.length !== 2 || head !== ACADEMY_VERIFY_PATH) {
    throw err('That is a Claude Academy link but not a badge link. ' + WHERE_TO_COPY);
  }

  const code = decodeURIComponent(segments[1]);

  // The mail-client case: the code is gone and tracking junk took its place.
  if (looksLikeMailTracking(code, url)) {
    throw err(
      'That link came from your email and the badge code was stripped out of it. ' +
        WHERE_TO_COPY
    );
  }

  if (code.length < MIN_CODE) throw err('That badge link is missing the part that identifies the badge.');
  if (code.length > MAX_CODE) throw err('That badge link does not look like a real one.');
  if (!/^[A-Za-z0-9._~-]+$/.test(code)) {
    throw err('That badge link has characters in it that a badge link does not use.');
  }

  // Normalized: drops the query string and the fragment, and so drops tracking.
  return `https://${ACADEMY_BADGE_HOST}/${ACADEMY_VERIFY_PATH}/${segments[1]}`;
}

/**
 * PURE - true when what sits where the verify code belongs is really a mail
 * client's tracking parameters. Checked before the charset rule so the student
 * gets the message that tells them what to do instead.
 */
function looksLikeMailTracking(code: string, url: URL): boolean {
  if (code.startsWith('&') || code.startsWith('?')) return true;
  const lower = code.toLowerCase();
  if (MAIL_TRACKING_KEYS.some((k) => lower.startsWith(k + '=') || lower.includes('&' + k + '='))) return true;
  // `/verify/?source=gmail` parses as an empty code with a query string.
  if (!code && MAIL_TRACKING_KEYS.some((k) => url.searchParams.has(k))) return true;
  return false;
}
