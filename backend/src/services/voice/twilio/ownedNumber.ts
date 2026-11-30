/**
 * Read ONE Twilio number we already own, by its SID (VS2.5; shared by the voice:numbers:register script and
 * the AB2.2 console). GET only, 10 s timeout, no retry: a person retries. Nobody types the number; the
 * full number is used to store it and never shown or logged (last4 for display).
 *
 * Failure classes: NumberNotOwned (404 from Twilio), UpstreamUnavailable (any other non-2xx, or a timeout,
 * surfaced as AbortError), ContractViolation (no E.164 number in a 2xx body).
 */
import type { TwilioCredentials } from './twilioCredentials';

export const last4 = (e164: string): string => `***${e164.slice(-4)}`;

export interface OwnedNumber { sid: string; e164: string; voice: boolean }

export async function fetchOwnedNumber(creds: TwilioCredentials, sid: string, fetchImpl: typeof fetch = fetch): Promise<OwnedNumber> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${creds.accountSid}/IncomingPhoneNumbers/${encodeURIComponent(sid)}.json`, {
      headers: { Authorization: 'Basic ' + Buffer.from(`${creds.apiKeySid}:${creds.apiKeySecret}`).toString('base64') }, signal: ctl.signal,
    });
    if (res.status === 404) throw Object.assign(new Error('number not on this account'), { name: 'NumberNotOwned' });
    if (!res.ok) throw Object.assign(new Error(`twilio status ${res.status}`), { name: 'UpstreamUnavailable' });
    const body = (await res.json()) as { sid?: string; phone_number?: string; capabilities?: { voice?: boolean } };
    if (!body.phone_number || !/^\+[1-9]\d{6,14}$/.test(body.phone_number)) throw Object.assign(new Error('no E.164 number in response'), { name: 'ContractViolation' });
    return { sid, e164: body.phone_number, voice: body.capabilities?.voice === true };
  } finally {
    clearTimeout(t);
  }
}
