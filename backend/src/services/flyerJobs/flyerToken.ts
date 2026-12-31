import { createHash, randomBytes } from 'crypto';

/**
 * The tasker's private job link (FJ1): /flyer/<token>. 32 random bytes, base64url (43 characters, no padding). Only the
 * SHA-256 hex of the token is stored, so a database read cannot rebuild a working link; the admin sees the link once,
 * when the job is created.
 *
 * isFlyerToken is the shape check every public route runs first: anything that is not exactly 43 base64url characters is
 * a 404 without a database read.
 */
export const FLYER_TOKEN_BYTES = 32;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function mintFlyerToken(bytes: (n: number) => Buffer = randomBytes): string {
  return bytes(FLYER_TOKEN_BYTES).toString('base64url');
}

export function isFlyerToken(raw: unknown): raw is string {
  return typeof raw === 'string' && TOKEN_SHAPE.test(raw);
}

export function hashFlyerToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** The tasker's link. `base` is the public site (env.publicAppUrl). */
export function flyerJobUrl(token: string, base: string): string {
  return `${base.replace(/\/+$/, '')}/flyer/${token}`;
}
