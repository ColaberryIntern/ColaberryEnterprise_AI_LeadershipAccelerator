import { Op } from 'sequelize';
import { ChannelAccount, ConnectorCredential } from '../../models';
import { redactedJson } from '../security/secretRedaction';
import { getAccessToken } from './channelAccountService';
import { LINKEDIN_USERINFO_URL } from './linkedInOAuth';
import {
  classifyStatus,
  expiryVerdict,
  isScannable,
  nextStatus,
  type AccountLike,
  type HealthVerdict,
} from './channelHealth';

/**
 * channelHealthService - the scheduled check that answers "can we still publish to this?"
 * BEFORE someone tries to, and writes the answer down.
 *
 * The three columns marketing_channel_accounts has carried since September -
 * last_health_check_at, last_health_ok, last_health_error_class - were NULL on every row until
 * this landed, because the only writer was getAccessToken's undecryptable-credential branch.
 * This service is the writer they were designed for.
 *
 * IDEMPOTENT by construction: a run records the state of the world at `now` and writes no
 * history, so running it twice in a row leaves exactly the state one run leaves. It sends no
 * email, creates nothing, and makes at most one read-only request per account.
 *
 * SAFE BY DESIGN, two ways that matter:
 *   - The probe is a READ. A health check must never touch the brand's public feed, so there
 *     is no write-probe here even though a write is the only way to be completely certain.
 *   - A provider outage does not mark accounts dead. Only AuthError, ScopeDenied, TokenExpired
 *     and CredentialMissing may change an account's status; 429 and 5xx are recorded and
 *     otherwise ignored. See channelHealth.isAccountFault.
 *
 * FAILURE PATH (CLAUDE.md Failure-First):
 *   What if it fails?   One account's failure is caught and recorded; the scan continues to the
 *                       next account. A whole-scan failure is logged and the next tick retries.
 *   Does it retry?      No. The scan itself IS the retry, every 6 hours. Retrying a 401 inside
 *                       one tick cannot change the answer, and retrying a 429 makes it worse.
 *   Recovery path?      The Overview banner already surfaces an unhealthy account to the
 *                       operator; the remedy is a human reconnect. There is nothing to
 *                       dead-letter because nothing is queued.
 */

const SERVICE = 'marketing-channel-health';

/** Every outbound call gets one. A health check that hangs is worse than one that fails. */
export const PROBE_TIMEOUT_MS = 10_000;

export interface HealthHttpResponse {
  status: number;
}

/** Injected so the scan is testable without a network. Mirrors linkedInOAuth's OAuthHttp. */
export type HealthHttp = (input: {
  url: string;
  headers: Record<string, string>;
  timeoutMs: number;
}) => Promise<HealthHttpResponse>;

/**
 * Where to ask each provider "is this token still good?".
 *
 * Only providers with a live publishing adapter appear here. A provider absent from this map is
 * judged on its stored expiry alone, which is honest: we record what we actually know rather
 * than inventing a check we did not run.
 */
const PROBE_URLS: Record<string, string> = {
  linkedin_member: LINKEDIN_USERINFO_URL,
};

function log(
  level: 'info' | 'warn' | 'error',
  event: string,
  context: Record<string, unknown>,
  outcome = 'success',
): void {
  console[level](redactedJson({
    timestamp: new Date().toISOString(),
    level,
    service: SERVICE,
    event,
    outcome,
    context,
  }));
}

/** The default transport: one GET, one timeout, no retry, no body read. */
export const defaultHealthHttp: HealthHttp = async ({ url, headers, timeoutMs }) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    return { status: res.status };
  } finally {
    clearTimeout(timer);
  }
};

export interface AccountScanResult {
  accountId: string;
  provider: string;
  ok: boolean;
  errorClass: string | null;
  /** Whether the check actually reached the provider, or stopped at the stored expiry. */
  probed: boolean;
  statusChangedTo: string | null;
  durationMs: number;
}

export interface ScanSummary {
  checked: number;
  healthy: number;
  unhealthy: number;
  statusChanges: number;
  results: AccountScanResult[];
}

/**
 * Ask the provider. Never throws: a thrown transport error is a verdict too, and one dead
 * network must not abort the rest of the scan.
 */
async function probe(
  accountId: string,
  provider: string,
  http: HealthHttp,
): Promise<HealthVerdict> {
  const url = PROBE_URLS[provider];
  if (!url) {
    return {
      ok: true,
      errorClass: null,
      detail: 'The stored token has not expired. This provider has no live adapter to ask.',
    };
  }

  let token: string;
  try {
    // getAccessToken marks the account needs_reconnect itself when the credential will not
    // open, and that is the correct outcome, so its verdict is adopted rather than retried.
    token = await getAccessToken(accountId);
  } catch (err) {
    const errorClass = (err as { errorClass?: string }).errorClass ?? 'CredentialUnreadable';
    return { ok: false, errorClass, detail: 'The stored credential could not be read.' };
  }

  try {
    const res = await http({
      url,
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    return classifyStatus(res.status);
  } catch (err) {
    const aborted = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return aborted
      ? { ok: false, errorClass: 'TimeoutError', detail: 'The provider did not answer in time. The account itself may be fine.' }
      : { ok: false, errorClass: 'NetworkError', detail: 'The provider could not be reached. The account itself may be fine.' };
  }
}

async function scanOne(
  account: ChannelAccount,
  credentials: ConnectorCredential[],
  now: Date,
  http: HealthHttp,
  correlationId: string,
): Promise<AccountScanResult> {
  const started = Date.now();
  const shape: AccountLike = {
    id: account.id,
    provider: account.provider,
    status: account.status,
    revoked_at: account.revoked_at,
    credentials: credentials.map((c) => ({
      credential_type: c.credential_type,
      token_expires_at: c.token_expires_at,
    })),
  };

  const stored = expiryVerdict(shape, now);
  const verdict = stored ?? await probe(account.id, account.provider, http);
  const changeTo = nextStatus(account.status, verdict);

  // The whole point of this service: these three columns get written on EVERY check, pass or
  // fail, so "when did anyone last look at this?" always has an answer.
  await account.update({
    last_health_check_at: now,
    last_health_ok: verdict.ok,
    last_health_error_class: verdict.errorClass,
    ...(changeTo ? { status: changeTo as ChannelAccount['status'] } : {}),
  });

  const durationMs = Date.now() - started;
  log(
    verdict.ok ? 'info' : 'warn',
    'channel_health_checked',
    {
      correlation_id: correlationId,
      account_id: account.id,
      provider: account.provider,
      probed: stored === null,
      error_class: verdict.errorClass,
      status_changed_to: changeTo,
      detail: verdict.detail,
      duration_ms: durationMs,
    },
    verdict.ok ? 'success' : 'failure',
  );

  return {
    accountId: account.id,
    provider: account.provider,
    ok: verdict.ok,
    errorClass: verdict.errorClass,
    probed: stored === null,
    statusChangedTo: changeTo,
    durationMs,
  };
}

export interface ScanOptions {
  now?: Date;
  http?: HealthHttp;
  correlationId?: string;
}

/**
 * Check every account worth checking and write down what was found.
 *
 * Sequential on purpose. There are three accounts today and tens at the most plausible scale,
 * so the concurrency is not worth the risk of hitting a provider's rate limit with a burst and
 * then recording a 429 against accounts that are perfectly healthy.
 */
export async function runChannelHealthScan(options: ScanOptions = {}): Promise<ScanSummary> {
  const now = options.now ?? new Date();
  const http = options.http ?? defaultHealthHttp;
  const correlationId = options.correlationId ?? (globalThis.crypto?.randomUUID?.() ?? `scan-${now.getTime()}`);
  const started = Date.now();

  const accounts = await ChannelAccount.findAll({
    where: { status: { [Op.notIn]: ['revoked', 'needs_selection'] }, revoked_at: null },
  });
  const scannable = accounts.filter((a) => isScannable({
    id: a.id,
    provider: a.provider,
    status: a.status,
    revoked_at: a.revoked_at,
    credentials: [],
  }));

  const results: AccountScanResult[] = [];
  for (const account of scannable) {
    const credentials = await ConnectorCredential.findAll({ where: { channel_account_id: account.id } });
    try {
      results.push(await scanOne(account, credentials, now, http, correlationId));
    } catch (err) {
      // One account's failure must not end the scan. Recorded, then on to the next.
      log('error', 'channel_health_check_failed', {
        correlation_id: correlationId,
        account_id: account.id,
        provider: account.provider,
        error_class: (err as Error)?.name ?? 'Error',
        message: (err as Error)?.message,
      }, 'failure');
    }
  }

  const summary: ScanSummary = {
    checked: results.length,
    healthy: results.filter((r) => r.ok).length,
    unhealthy: results.filter((r) => !r.ok).length,
    statusChanges: results.filter((r) => r.statusChangedTo !== null).length,
    results,
  };

  log('info', 'channel_health_scan_complete', {
    correlation_id: correlationId,
    checked: summary.checked,
    healthy: summary.healthy,
    unhealthy: summary.unhealthy,
    status_changes: summary.statusChanges,
    duration_ms: Date.now() - started,
  }, summary.unhealthy > 0 ? 'partial' : 'success');

  return summary;
}
