/**
 * Agent Builder R3: the ONLY way Voice Studio sends call data to an outside address (custom webhook tools,
 * AB3.1; post-call webhooks, AB3.3). Owner decision 2026-11-29: only hosts listed in VOICE_WEBHOOK_ALLOWED_HOSTS.
 *
 * Every request:
 *   - is HTTPS, to a host on the allowlist (exact host match, case-insensitive), default port only;
 *   - resolves the host and refuses if ANY address is private, loopback, link-local, CGNAT, multicast,
 *     reserved or cloud metadata. The check runs inside the connection's own DNS lookup, so the address that
 *     is checked is the address that is dialed (no DNS-rebinding gap between check and connect);
 *   - is signed: X-Colaberry-Timestamp and X-Colaberry-Signature = hex HMAC-SHA256 of "<timestamp>.<body>"
 *     with the hook's own secret, so the receiver can verify it came from us and was not replayed;
 *   - follows NO redirect (a 3xx is a failure), times out, and reads at most 16 KB of the reply.
 * One attempt. Retries, if any, belong to the caller (tools: none; post-call: capped with a dead letter).
 *
 * Failure classes: NotAllowed (scheme, host, port), PrivateAddress, TimeoutError, RedirectRefused,
 * UpstreamStatus (non-2xx), ResponseTooLarge, UpstreamUnavailable (connection error).
 */
import { createHmac } from 'crypto';
import { isIP } from 'net';
import type { LookupAddress } from 'dns';

export const MAX_RESPONSE_BYTES = 16 * 1024;

export class EgressError extends Error {
  constructor(public readonly errorClass: string, message: string) { super(message); this.name = errorClass; }
}

export function allowedHosts(raw: string | undefined): Set<string> {
  return new Set((raw ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));
}

/** A URL we may send to: https, an allowlisted host, the default port, no credentials. Pure. */
export function checkUrl(url: string, allow: ReadonlySet<string>): URL {
  let u: URL;
  try { u = new URL(url); } catch { throw new EgressError('NotAllowed', 'not a URL'); }
  if (u.protocol !== 'https:') throw new EgressError('NotAllowed', 'https only');
  if (u.username || u.password) throw new EgressError('NotAllowed', 'no credentials in the URL');
  if (u.port && u.port !== '443') throw new EgressError('NotAllowed', 'default port only');
  if (isIP(u.hostname.replace(/^\[|\]$/g, ''))) throw new EgressError('NotAllowed', 'a host name, not an address');
  if (!allow.has(u.hostname.toLowerCase())) throw new EgressError('NotAllowed', 'host is not on the owner allowlist');
  return u;
}

/** IPv4 dotted quad to 4 bytes, or null. Pure. */
function v4Bytes(a: string): number[] | null {
  if (isIP(a) !== 4) return null;
  return a.split('.').map(Number);
}

/** Any IPv6 text form (compressed, expanded, embedded dotted IPv4, zone id) to 16 bytes, or null. Pure. */
export function v6Bytes(addr: string): number[] | null {
  const a = addr.split('%')[0].toLowerCase();
  if (isIP(a) !== 6) return null;
  let text = a;
  const dotted = text.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const b = v4Bytes(dotted[2]);
    if (!b) return null;
    text = `${dotted[1]}${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`;
  }
  const [head, tail] = text.includes('::') ? text.split('::') : [text, null];
  const h = head ? head.split(':') : [];
  const t = tail === null ? [] : (tail ? tail.split(':') : []);
  const groups = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  if (groups.length !== 8) return null;
  return groups.flatMap((g) => { const n = parseInt(g, 16); return [(n >> 8) & 0xff, n & 0xff]; });
}

function blockedV4(b: number[]): boolean {
  const [a, c] = b;
  return a === 0 || a === 10 || a === 127 || (a === 169 && c === 254) || (a === 172 && c >= 16 && c <= 31) || (a === 192 && c === 168)
    || (a === 100 && c >= 64 && c <= 127) || (a === 192 && c === 0) || (a === 198 && (c === 18 || c === 19))
    || (a === 192 && c === 0 && b[2] === 2) || (a === 198 && c === 51 && b[2] === 100) || (a === 203 && c === 0 && b[2] === 113) || a >= 224;
}

/**
 * Is this resolved address one we must never reach? Pure. Works on BYTES, not text (AB3.1 attempt 2): every IPv6
 * spelling is expanded first, and an IPv4 address carried inside an IPv6 one (mapped ::ffff:0:0/96, translated
 * ::ffff:0:0:0/96, compatible ::/96, NAT64 64:ff9b::/96, 6to4 2002::/16) is checked as that IPv4 address.
 */
export function isBlockedAddress(addr: string): boolean {
  const four = v4Bytes(addr);
  if (four) return blockedV4(four);
  const b = v6Bytes(addr);
  if (!b) return true; // not an address at all
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4 = (at: number) => blockedV4(b.slice(at, at + 4));
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return v4(12);                           // ::ffff:a.b.c.d (mapped)
  if (zero(0, 8) && b[8] === 0xff && b[9] === 0xff && zero(10, 12)) return v4(12);              // ::ffff:0:a.b.c.d (translated)
  if (zero(0, 12)) return true;                                                                 // ::, ::1, ::a.b.c.d (compatible, deprecated)
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return zero(4, 12) ? v4(12) : true; // NAT64 64:ff9b::/96, 64:ff9b:1::/48
  if (b[0] === 0x20 && b[1] === 0x02) return v4(2);                                             // 6to4 2002:wwxx:yyzz::
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return true;            // Teredo 2001::/32 (hides an IPv4)
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true;            // documentation 2001:db8::/32
  if (b[0] === 0x01 && zero(1, 8)) return true;                                                 // discard 100::/64
  if ((b[0] & 0xfe) === 0xfc) return true;                                                      // unique local fc00::/7
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;                                     // link-local fe80::/10
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true;                                     // site-local fec0::/10 (deprecated)
  return b[0] === 0xff;                                                                         // multicast ff00::/8
}

export function sign(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

export interface EgressTransport {
  /** POST over HTTPS; `lookup` must be used for DNS so the address check applies to the dialed address. */
  post: (u: URL, headers: Record<string, string>, body: string, opts: { timeoutMs: number; lookup: LookupFn; maxBytes: number }) => Promise<{ status: number; body: string }>;
}
export type LookupFn = (host: string, options: object, cb: (err: Error | null, address: string | LookupAddress[], family?: number) => void) => void;

/** Wraps a real resolver: every address must pass isBlockedAddress, or the connection fails with PrivateAddress. */
export function guardedLookup(resolve: (host: string) => Promise<LookupAddress[]>): LookupFn {
  return (host, options, cb) => {
    resolve(host).then((addrs) => {
      if (addrs.length === 0 || addrs.some((a) => isBlockedAddress(a.address))) { cb(new EgressError('PrivateAddress', 'host resolves to a private or reserved address'), ''); return; }
      const all = (options as { all?: boolean }).all;
      if (all) cb(null, addrs); else cb(null, addrs[0].address, addrs[0].family);
    }, (e: Error) => cb(e, ''));
  };
}

export interface SendResult { status: number; body: string }

export async function sendSigned(
  url: string, payload: unknown, secret: string,
  d: { allow: ReadonlySet<string>; transport: EgressTransport; resolve: (host: string) => Promise<LookupAddress[]>; now: () => number; timeoutMs: number },
): Promise<SendResult> {
  const u = checkUrl(url, d.allow);
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(d.now() / 1000));
  const r = await d.transport.post(u, {
    'Content-Type': 'application/json', 'User-Agent': 'Colaberry-Voice-Studio', 'X-Colaberry-Timestamp': ts, 'X-Colaberry-Signature': sign(secret, ts, body),
  }, body, { timeoutMs: d.timeoutMs, lookup: guardedLookup(d.resolve), maxBytes: MAX_RESPONSE_BYTES });
  if (r.status >= 300 && r.status < 400) throw new EgressError('RedirectRefused', `redirect ${r.status} refused`);
  if (r.status < 200 || r.status >= 300) throw new EgressError('UpstreamStatus', `status ${r.status}`);
  return r;
}
