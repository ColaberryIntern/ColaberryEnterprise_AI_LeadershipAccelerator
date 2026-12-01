/**
 * PII redaction utilities (TBI audit P0-3).
 *
 * Two distinct jobs — do not confuse them:
 *
 *  - redactSensitive(text): strip HIGH-sensitivity identifiers (SSN, payment-card numbers)
 *    that must NEVER be sent to a third-party LLM / voice provider. Names, emails, and phone
 *    numbers are intentionally NOT stripped here — they are legitimate personalization inputs
 *    for outreach. Use this on prompts/payloads before they leave our systems.
 *
 *  - redactForLogs(text): mask common PII (email, phone) so it isn't written to logs/telemetry
 *    in the clear. Use this when emitting log lines or persisting context that may contain PII.
 *
 * These are deliberately conservative (low false-positive) regexes. They are a safety net, not
 * a substitute for not collecting sensitive data in the first place.
 */

const EMAIL_RE = /([A-Za-z0-9._%+-])([A-Za-z0-9._%+-]*)(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
// US-style phone: optional +1, 3-3-4 with common separators. Conservative to avoid masking IDs.
const PHONE_RE = /(\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
// 13-16 digit card-like sequences allowing single spaces/dashes BETWEEN digits only
// (starts and ends on a digit, so a trailing separator is never consumed).
const CC_RE = /\b\d(?:[ -]?\d){12,15}\b/g;

/**
 * RFC-4122 shape, any version: 8-4-4-4-12 hex. Used for ONE purpose — to stop `CC_RE` eating an
 * id — and never to redact anything.
 *
 * ## The bug this exists for
 *
 * `CC_RE` treats a hyphen as a card separator, and a UUID's first three groups are 8+4+4 = 16
 * characters. When they all happen to be digits the run matches, the digit count lands in the
 * 13-16 band, and the id is rewritten mid-string:
 *
 *   81505987-1294-4301-86a2-d85bf601df74  ->  [REDACTED-CARD]-86a2-d85bf601df74
 *
 * MEASURED, not estimated: 360 of 300,000 real `randomUUID()` values match. About 1 in 833, or
 * 0.12%. Arithmetic over the first three groups alone predicted 1 in 1,153; measuring found it
 * higher because the pattern also matches runs spanning the later groups, which is exactly why it
 * was measured.
 *
 * ## Why it matters beyond the test that found it
 *
 * It surfaced as a flaky CI failure (a required check, on a PR that touched none of this). But
 * `redactSensitive`'s own docblock says it runs on prompts and payloads "before they leave our
 * systems" to a third-party LLM or voice provider. So roughly one id in 833 was being silently
 * corrupted on the way out — a correlation id, a record reference, an id inside a prompt. The
 * redactor failed closed for privacy and open for correctness.
 *
 * ## Why this shape of fix
 *
 * `CC_RE` is deliberately left BROAD. Narrowing it to dodge UUIDs — say by requiring the first
 * separated group to be four digits — would also stop it seeing real card data written in an
 * unusual grouping, trading a false positive for a false negative on the thing it exists to
 * catch. Instead the pattern still finds every card-like run and this adds one explicit,
 * testable exclusion: a run that sits INSIDE a UUID is an id, not a card. The decision is in the
 * callback where it can be read, rather than hidden in regex punctuation.
 */
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/** Half-open [start, end) spans of every UUID in the text. Exported for its test. */
export function uuidSpans(text: string): Array<readonly [number, number]> {
  const out: Array<readonly [number, number]> = [];
  for (const m of text.matchAll(UUID_RE)) {
    if (typeof m.index === 'number') out.push([m.index, m.index + m[0].length] as const);
  }
  return out;
}

// Query parameters that carry a credential: magic-link tokens, signed URLs,
// one-time codes. Matched by NAME, so a masked URL still compares equal to
// another masked copy of the same URL (the 360 matches clicked links that way).
const URL_SECRET_PARAM_RE = /([?&](?:token|key|secret|sig|signature|auth|code|t)=)[^&#\s"'<>]+/gi;

/**
 * Blank every secret-looking query value in a URL, or in any text containing
 * URLs (an email body). Idempotent; a value already masked stays "***".
 */
export function maskUrlSecrets(value: string): string {
  if (!value) return value;
  return value.replace(URL_SECRET_PARAM_RE, '$1***');
}

/** Mask an email as first-char + *** + domain, e.g. "a***@example.com". */
export function maskEmail(email: string): string {
  return email.replace(EMAIL_RE, (_m, first: string, _rest: string, domain: string) => `${first}***${domain}`);
}

/** Mask a string for safe logging: emails and phone numbers are partially masked. */
export function redactForLogs(text: string): string {
  if (!text) return text;
  return text
    .replace(EMAIL_RE, (_m, first: string, _rest: string, domain: string) => `${first}***${domain}`)
    .replace(PHONE_RE, (m: string) => `***-***-${m.replace(/\D/g, '').slice(-4)}`);
}

/**
 * Strip high-sensitivity identifiers (SSN, payment cards) before sending text to a third-party
 * LLM or voice provider. Returns the text with those patterns replaced by tokens.
 */
export function redactSensitive(text: string): string {
  if (!text) return text;

  // SSN first, then cards. The UUID spans are computed on the POST-SSN string because
  // `String.replace` reports offsets into the string it is scanning, and an SSN replacement
  // changes every offset after it. `SSN_RE` cannot fire inside a UUID anyway (it needs 3-2-4
  // digit groups and a UUID's are 8-4-4-4-12), but relying on that would be relying on a
  // coincidence, and this way the two steps cannot interfere at all.
  const afterSsn = text.replace(SSN_RE, '[REDACTED-SSN]');
  const protectedSpans = uuidSpans(afterSsn);

  // `CC_RE` has no capture groups, so the callback's second argument is the match offset.
  return afterSsn.replace(CC_RE, (m: string, offset: number) => {
    // A digit run that sits INSIDE a UUID is an id, not a card. See UUID_RE's note: about 1 in
    // 833 ids were being rewritten mid-string, in production as well as in tests.
    const insideAnId = protectedSpans.some(([s, e]) => offset >= s && offset + m.length <= e);
    if (insideAnId) return m;

    // Only redact if it has 13-16 digits (CC_RE can match digit-runs with separators).
    const digits = m.replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 16 ? '[REDACTED-CARD]' : m;
  });
}

/** Shallow-redact string values of a flat object for logging. */
export function redactObjectForLogs<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = typeof v === 'string' ? redactForLogs(v) : v;
  }
  return out;
}
