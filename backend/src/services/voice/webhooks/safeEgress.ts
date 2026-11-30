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

/** Is this resolved address one we must never reach? Pure. */
export function isBlockedAddress(addr: string): boolean {
  const v = isIP(addr);
  if (v === 4) {
    const [a, b] = addr.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = addr.toLowerCase();
    if (x === '::' || x === '::1') return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x) || x.startsWith('64:ff9b') || x.startsWith('2001:db8');
  }
  return true; // not an address at all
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
