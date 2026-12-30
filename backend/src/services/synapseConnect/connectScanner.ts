import crypto from 'crypto';
import { env } from '../../config/env';

/**
 * Email security scanners on the public card (Ali 2026-12-30, "go ahead and filter the scanner visits").
 *
 * When Ali sends an email, the recipient's mail gateway opens EVERY link in it within about a second: the signature
 * link (/ali?s=sig), a bare site link (/ali), the QR codes inside an attached PDF. Each open loads the card and opens a
 * session, so one email showed up as two to four "visits" on different sources, none of which ever tapped anything.
 * A person cannot open two different codes within seconds; a scanner does it every time.
 *
 * Two signals, both only ever turn is_scanner ON (nothing here un-flags a session):
 *  1. BURST. After a NEW session is inserted, every session from the same client key created in the last
 *     SCANNER_BURST_WINDOW_SECONDS is marked when those sessions span SCANNER_MIN_SOURCES or more distinct sources.
 *     Same code twice (a person reloading) is not a burst. Internal sessions never take part.
 *  2. USER AGENT. A request whose User-Agent matches BOT_USER_AGENT_PATTERN opens its session already marked.
 *
 * The client key is an HMAC-SHA256 of the client IP keyed with the server's JWT secret (the boardSessionService
 * pattern), truncated to 32 hex characters. The raw IP is never stored or logged. It is a grouping key, never an
 * authorization input: a spoofed X-Forwarded-For costs one mis-grouped visit, nothing more.
 *
 * Known limit: two people behind one office NAT who open two DIFFERENT codes within 10 seconds of each other would be
 * marked as a scanner burst. Rare, and the cost is two visits missing from a report, never a lost lead (a session
 * that answers or shares details still holds that data; the backfill never marks those).
 */
export const SCANNER_BURST_WINDOW_SECONDS = 10;
export const SCANNER_MIN_SOURCES = 2;
export const CLIENT_KEY_LENGTH = 32;

/** Link scanners, crawlers, unfurlers and scripted clients. One list, tested in connectScanner.test.ts. */
export const BOT_USER_AGENT_PATTERN =
  /bot|crawler|spider|preview|scanner|headless|python-requests|curl|wget|facebookexternalhit|slackbot|linkedinbot/i;

export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  return typeof userAgent === 'string' && BOT_USER_AGENT_PATTERN.test(userAgent);
}

/** HMAC of the client IP; null when there is no IP. Never returns or logs the IP itself. */
export function clientKeyOf(ip: string | null | undefined, secret: string = env.jwtSecret): string | null {
  if (typeof ip !== 'string' || ip.trim() === '') return null;
  return crypto.createHmac('sha256', String(secret)).update(`connect-client-key:${ip.trim().toLowerCase()}`).digest('hex').slice(0, CLIENT_KEY_LENGTH);
}

/** The fields burst detection reads. */
export interface BurstCandidate {
  id: string;
  field_lead_source_id: string;
  client_key: string | null;
  is_internal: boolean;
  created_at: Date;
}

/**
 * The ids a new session's burst marks (empty when it is not a burst). The TypeScript statement of BURST_SQL below,
 * used by the in-memory store, so the unit tier and the SQL apply the same rule.
 */
export function burstIds(rows: readonly BurstCandidate[], anchorId: string, clientKey: string): string[] {
  const anchor = rows.find((r) => r.id === anchorId && r.client_key === clientKey);
  if (!anchor) return [];
  const since = anchor.created_at.getTime() - SCANNER_BURST_WINDOW_SECONDS * 1000;
  const burst = rows.filter((r) => r.client_key === clientKey && !r.is_internal
    && r.created_at.getTime() >= since && r.created_at.getTime() <= anchor.created_at.getTime());
  const sources = new Set(burst.map((r) => r.field_lead_source_id));
  return sources.size >= SCANNER_MIN_SOURCES ? burst.map((r) => r.id) : [];
}

/**
 * One statement: anchor on the new session, gather its client key's non-internal sessions in the window, and mark the
 * ones not yet marked when the window spans enough distinct sources. Same input twice: the second run marks nothing
 * (is_scanner = false guard), the end state is the same. Returns the ids it newly marked.
 */
export const BURST_SQL = `WITH anchor AS (
  SELECT created_at FROM connect_sessions WHERE id = :id AND client_key = :clientKey
), burst AS (
  SELECT s.id, s.field_lead_source_id FROM connect_sessions s, anchor a
  WHERE s.client_key = :clientKey AND s.is_internal = false
    AND s.created_at >= a.created_at - make_interval(secs => :windowSeconds) AND s.created_at <= a.created_at
)
UPDATE connect_sessions u SET is_scanner = true, updated_at = NOW()
FROM burst b
WHERE u.id = b.id AND u.is_scanner = false
  AND (SELECT COUNT(DISTINCT field_lead_source_id) FROM burst) >= :minSources
RETURNING u.id::text AS id`;
