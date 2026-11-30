/**
 * AB3.4: the short-lived Twilio Access Token a console admin's browser uses to place ONE test call through
 * our TwiML App. Built here with node:crypto (HS256), the format Twilio documents for Access Tokens, so the
 * backend takes no new dependency. Pure: every input is passed in, so tests can decode and check it.
 *
 * What the token can do: make an OUTGOING call through exactly one TwiML App (VOICE_BROWSER_CALL_APP_SID),
 * whose Voice URL is our signed /api/webhook/voice/twilio/browser route. Incoming calls are not granted.
 * The identity is a hash of the admin, never an email, so nothing personal reaches Twilio.
 * It is signed with the API key secret, which never leaves the server; the token is returned once, not stored.
 */
import { createHash, createHmac } from 'crypto';

export const BROWSER_TOKEN_TTL_SECONDS = 300;
export const IDENTITY_PREFIX = 'vsadmin_';

export interface BrowserTokenInput {
  accountSid: string; apiKeySid: string; apiKeySecret: string; appSid: string;
  identity: string; ttlSeconds?: number; nowMs?: number;
}

const b64url = (v: string | Buffer): string => Buffer.from(v).toString('base64url');

/** A stable, non-reversible identity for an admin: the caller id Twilio reports is client:<identity>. */
export function browserIdentity(operatorId: string): string {
  return `${IDENTITY_PREFIX}${createHash('sha256').update(`voice-studio-browser:${operatorId}`).digest('hex').slice(0, 16)}`;
}

export function mintBrowserAccessToken(i: BrowserTokenInput): { token: string; expiresAt: string } {
  const iat = Math.floor((i.nowMs ?? Date.now()) / 1000);
  const exp = iat + (i.ttlSeconds ?? BROWSER_TOKEN_TTL_SECONDS);
  const header = { cty: 'twilio-fpa;v=1', typ: 'JWT', alg: 'HS256' };
  const payload = {
    jti: `${i.apiKeySid}-${iat}`, iss: i.apiKeySid, sub: i.accountSid, iat, exp,
    grants: { identity: i.identity, voice: { incoming: { allow: false }, outgoing: { application_sid: i.appSid } } },
  };
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = createHmac('sha256', i.apiKeySecret).update(body).digest('base64url');
  return { token: `${body}.${sig}`, expiresAt: new Date(exp * 1000).toISOString() };
}
