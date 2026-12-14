/**
 * A GoHighLevel v2 credential: the token AND the location it is scoped to.
 *
 * WHY THIS MODULE EXISTS. Under API v1 a credential was a single string. The key was a JWT
 * whose payload named the sub-account, so `location_id` could be read back out of the key
 * itself and nothing else had to be stored. API v2 authenticates with a Private Integration
 * Token, which is NOT a JWT and declares nothing. Every v2 contact request needs the location
 * supplied by the caller, so a v2 credential is a PAIR and cannot be passed around as a string.
 *
 * That is the one place the v1 retirement forces a real design change rather than a host swap.
 *
 * WHERE THE PAIR COMES FROM.
 *   ghl_v2_token_<account>      required. Created by a human in that GHL sub-account.
 *   ghl_v2_location_<account>   optional. When absent, the location is read from the LEGACY
 *                               `ghl_api_key_<account>` JWT, which we still hold on file.
 *
 * The legacy fallback is deliberate. We already know every provisioned account's location,
 * because the v1 key declares it, so asking a human to retype it would add a transcription
 * error for no information. It also means provisioning an account for v2 is ONE value to paste,
 * not two.
 *
 * FAIL CLOSED. A missing token, or a location we cannot establish, resolves to a non-ready
 * status and callers must not send. The alternative - falling back to the default account -
 * would write a lead into Agent Cory AI, which is the wrong CRM and sits in front of an
 * outbound dialer. That is the property that makes several brands safe in one platform, and
 * it is the same rule `leads/ghlAccountRouting.ts` has always followed.
 *
 * The token is never logged and never returned to a caller that only needs the location.
 */
import { getSetting, getSettingsByKeys } from '../settingsService';

export interface GhlCredential {
  /** The v2 Private Integration Token. Never logged, never serialized. */
  token: string;
  /** The sub-account this token is scoped to. v2 requires it on the request. */
  locationId: string;
  /** Stable identifier for logs and activity rows, e.g. 'default'. */
  accountKey: string;
}

/** Marker for "the historical single account" so routes can name it explicitly. */
export const DEFAULT_ACCOUNT = 'default';

export type GhlCredentialOutcome =
  | { status: 'ready'; credential: GhlCredential }
  /** No v2 token on file for this account. It has not been provisioned yet. */
  | { status: 'no_token'; accountKey: string; settingKey: string }
  /**
   * A token IS on file but we cannot say which sub-account it belongs to, so we do not
   * know where a write would land. Withhold rather than guess.
   */
  | { status: 'no_location'; accountKey: string; settingKey: string };

/** The v2 token for an account lives in `ghl_v2_token_<account>`. */
export function v2TokenSettingFor(accountKey: string): string {
  return accountKey === DEFAULT_ACCOUNT ? 'ghl_v2_token' : `ghl_v2_token_${accountKey}`;
}

/** The explicit location override lives in `ghl_v2_location_<account>`. */
export function v2LocationSettingFor(accountKey: string): string {
  return accountKey === DEFAULT_ACCOUNT ? 'ghl_v2_location' : `ghl_v2_location_${accountKey}`;
}

/** The legacy v1 key, kept on file as the location fallback. */
export function legacyKeySettingFor(accountKey: string): string {
  return accountKey === DEFAULT_ACCOUNT ? 'ghl_api_key' : `ghl_api_key_${accountKey}`;
}

/** A GHL location id as it appears in a URL: the ids in use are 20 to 22 URL-safe characters. */
const LOCATION_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * The location a LEGACY v1 API key is scoped to, from its own JWT payload.
 *
 * Kept after the v1 retirement because the key remains the cheapest correct source for an
 * already-provisioned account's location. Returns null for anything that is not a readable
 * JWT carrying a usable `location_id`, because a malformed key must produce no location
 * rather than a location to nowhere.
 */
export function locationIdFromApiKey(apiKey: string | null | undefined): string | null {
  if (!apiKey) return null;
  const parts = String(apiKey).split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8')) as Record<string, unknown>;
    const loc = payload.location_id;
    if (typeof loc !== 'string' || !LOCATION_ID.test(loc)) return null;
    return loc;
  } catch {
    return null;
  }
}

function trimmedSetting(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

/**
 * The location for an account: the explicit setting first, then the legacy key's own claim.
 *
 * Exported because the admin UI needs to show an operator which sub-account a brand's links
 * and writes will go to, and it must be the SAME answer the transport uses. Returns only the
 * location, never the token.
 */
export async function resolveGhlLocation(accountKey: string): Promise<string | null> {
  return locationFrom(
    await getSetting(v2LocationSettingFor(accountKey)),
    await getSetting(legacyKeySettingFor(accountKey)),
  );
}

/**
 * The precedence rule itself, over values already read.
 *
 * Extracted so the one-at-a-time and batched resolvers cannot drift apart. A divergence here
 * would be silent: two code paths would answer different sub-accounts for the same account, and
 * the only symptom would be a link opening an empty record.
 */
function locationFrom(explicitRaw: unknown, legacyRaw: unknown): string | null {
  const explicit = trimmedSetting(explicitRaw);
  if (explicit && LOCATION_ID.test(explicit)) return explicit;
  // An explicit setting that is PRESENT but malformed is not silently replaced by the legacy
  // key: an operator who typed a location meant that account, and quietly using a different
  // one would write to a sub-account nobody chose.
  if (explicit) return null;
  return locationIdFromApiKey(trimmedSetting(legacyRaw));
}

/**
 * Locations for SEVERAL accounts in one settings query.
 *
 * WHY. `resolveGhlLocation` costs one or two queries per account, and the contact-link resolver
 * needs a location per lead; a 500-lead list has at most a handful of distinct accounts but would
 * otherwise pay per row. This reads every key those accounts could need at once and then applies
 * the identical precedence through `locationFrom`.
 *
 * Returns an entry for EVERY account asked for, `null` where no location can be established, so
 * a caller can tell "resolved to nothing" from "never asked".
 *
 * Only the location is read. No token is fetched, and none is needed: a contact URL is made of a
 * location and a contact id. Gating a read-only link on a WRITE credential is what left every
 * server-resolved CRM link dead between the v2 deploy and the tokens being created.
 */
export async function resolveGhlLocationsFor(
  accountKeys: readonly string[],
): Promise<Map<string, string | null>> {
  const keys = [...new Set(accountKeys)];
  const out = new Map<string, string | null>();
  if (keys.length === 0) return out;

  const settings = await getSettingsByKeys(
    keys.flatMap((k) => [v2LocationSettingFor(k), legacyKeySettingFor(k)]),
  );
  for (const k of keys) {
    out.set(k, locationFrom(settings[v2LocationSettingFor(k)], settings[legacyKeySettingFor(k)]));
  }
  return out;
}

/**
 * Resolve the token-and-location pair for one account.
 *
 * Callers must branch on `status` and send only on `'ready'`.
 */
export async function resolveGhlCredential(accountKey: string): Promise<GhlCredentialOutcome> {
  const tokenSetting = v2TokenSettingFor(accountKey);
  const token = trimmedSetting(await getSetting(tokenSetting));
  if (!token) return { status: 'no_token', accountKey, settingKey: tokenSetting };

  const locationId = await resolveGhlLocation(accountKey);
  if (!locationId) {
    return { status: 'no_location', accountKey, settingKey: v2LocationSettingFor(accountKey) };
  }

  return { status: 'ready', credential: { token, locationId, accountKey } };
}
