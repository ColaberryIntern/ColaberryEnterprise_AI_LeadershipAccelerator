import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import type { AuthPayload } from './authMiddleware';

/**
 * Is this Authorization header a valid admin bearer? The same check requireAdmin makes (jwt.verify with env.jwtSecret,
 * role admin or super_admin), but it never answers the request: a missing, malformed, expired or non-admin token is
 * simply `false`. For public routes that only want to know "is this one of us" (the /ali card marks such visits
 * internal) and must behave exactly as before for everyone else.
 *
 * Never logs the token or the verify error: a public route sees garbage headers all day, and the token is a secret.
 */
const ADMIN_ROLES = new Set(['admin', 'super_admin']);

export function isAdminBearer(header: string | undefined, secret: string = env.jwtSecret): boolean {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const token = header.slice('Bearer '.length).trim();
  if (!token || !secret) return false;
  try {
    const payload = jwt.verify(token, secret) as Partial<AuthPayload>;
    return typeof payload?.role === 'string' && ADMIN_ROLES.has(payload.role);
  } catch {
    // Expected for every expired, forged or foreign token: the answer is "not an admin", not an error.
    return false;
  }
}
