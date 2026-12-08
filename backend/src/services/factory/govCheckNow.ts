/**
 * govCheckNow (GV1.1, Gov Contracts process Release 1). Ali, 2026-12-08: after the day's ZIPs are uploaded, "run the check
 * then through the same tab and go ahead and identify which should be recommended for submission".
 *
 * The AI vetting already starts when a ZIP's extraction finishes (govExtractionJobService -> startGovAiVetting). What made
 * a bid wait a day was (a) seeing the result only in the next 7:30 email, and (b) an in-process run lost to a restart or
 * deploy, which only the daily catch-up re-ran. This does both halves on demand, for the bids just uploaded:
 *
 *   startCheckNow  for each bid: make sure its newest ZIP has a vetting row, then start any row that is queued or stuck
 *                  (running past STALE_MINUTES) and still has attempts left. Never re-runs a finished check.
 *   checkStatus    each bid's status and band (govBands) with reasons, title, agency and deadline.
 *
 * Idempotent: the start goes through govAiVetting.runVetting, whose claim is one atomic UPDATE, so pressing twice (or the
 * overnight catch-up racing it) runs each ZIP at most once. Never throws for one bad bid: each result carries its own
 * status; a bid whose read fails is `failed` with an error_class and the others are unaffected.
 * Not handled here: fetching ZIPs (manual by design) and the overnight catch-up (unchanged, it is the backup).
 */
import { QueryTypes } from 'sequelize';
import { bandFor, sortByBand, type GovBand } from './govBands';

export const KEY_RE = /^gws:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAX_KEYS = 50;

export type StartState = 'started' | 'checking' | 'done' | 'no_zip' | 'exhausted' | 'failed';
export interface StartResult { key: string; state: StartState; errorClass?: string }
export interface StatusRow {
  key: string; band: GovBand; label: string; reasons: string[]; verdict: string | null; coveragePct: number | null;
  title: string | null; agency: string | null; closeDate: string | null; daysLeft: number | null; errorClass?: string;
}

interface Deps {
  newestBundle(tenantId: string, key: string): Promise<{ sha256: string } | null>;
  vettingRow(tenantId: string, key: string, sha256: string): Promise<{ status: string; attempts: number; stale: boolean } | null>;
  ensureRow(k: { tenantId: string; qualificationKey: string; sha256: string }): Promise<void>;
  start(k: { tenantId: string; qualificationKey: string; sha256: string }): void;
  view(tenantId: string, key: string): Promise<Record<string, unknown> | null>;
  maxAttempts: number;
  today(): string;
}

function log(event: string, outcome: 'success' | 'failure' | 'partial', context: Record<string, unknown>, errorClass?: string): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: outcome === 'failure' ? 'error' : 'info', service: 'backend',
    event, outcome, ...(errorClass ? { error_class: errorClass } : {}), context }));
}
const errClass = (err: unknown): string => (err as Error)?.constructor?.name || 'Error';

/** The two rows realDeps reads, as Postgres returns them (attempts may arrive as a string from a bigint driver). */
interface BundleShaRow { sha256: string }
interface VettingStateRow { status: string; attempts: number | string; stale: boolean | null }

async function realDeps(): Promise<Deps> {
  const { sequelize } = await import('../../config/database');
  const vet = await import('./govAiVetting');
  const { centralToday } = await import('./opportunities/govOpportunitySweep');
  return {
    async newestBundle(tenantId, key) {
      const rows = await sequelize.query<BundleShaRow>(
        `SELECT sha256 FROM gov_source_bundles WHERE tenant_id = :tenantId AND qualification_key = :key ORDER BY created_at DESC LIMIT 1`,
        { replacements: { tenantId, key }, type: QueryTypes.SELECT });
      return rows[0] ? { sha256: String(rows[0].sha256) } : null;
    },
    async vettingRow(tenantId, key, sha256) {
      const rows = await sequelize.query<VettingStateRow>(
        `SELECT status, attempts, (status = 'running' AND updated_at < NOW() - make_interval(mins => :stale)) AS stale
           FROM gov_ai_vettings WHERE tenant_id = :tenantId AND qualification_key = :key AND sha256 = :sha256 LIMIT 1`,
        { replacements: { tenantId, key, sha256, stale: vet.STALE_MINUTES }, type: QueryTypes.SELECT });
      return rows[0] ? { status: String(rows[0].status), attempts: Number(rows[0].attempts), stale: rows[0].stale === true } : null;
    },
    ensureRow: vet.ensureVettingRow,
    start: vet.startGovAiVetting,
    view: vet.loadAiVettingView,
    maxAttempts: vet.MAX_ATTEMPTS,
    today: centralToday,
  };
}

/** Validate the requested keys: 1..MAX_KEYS, each gws:<uuid>, duplicates folded. Returns null when invalid. */
export function parseKeys(raw: unknown): string[] | null {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null;
  if (!list) return null;
  const keys = [...new Set(list.map((k) => String(k).trim().toLowerCase()).filter(Boolean))];
  if (keys.length < 1 || keys.length > MAX_KEYS || !keys.every((k) => KEY_RE.test(k))) return null;
  return keys;
}

/** Start the check for these bids now. One result per key, in the order given. */
export async function startCheckNow(tenantId: string, keys: readonly string[], deps?: Deps): Promise<StartResult[]> {
  const d = deps ?? await realDeps();
  const out: StartResult[] = [];
  for (const key of keys) {
    try {
      const bundle = await d.newestBundle(tenantId, key);
      if (!bundle) { out.push({ key, state: 'no_zip' }); continue; }
      const k = { tenantId, qualificationKey: key, sha256: bundle.sha256 };
      let row = await d.vettingRow(tenantId, key, bundle.sha256);
      if (!row) { await d.ensureRow(k); row = { status: 'queued', attempts: 0, stale: false }; }
      if (row.status === 'completed') { out.push({ key, state: 'done' }); continue; }
      if (row.attempts >= d.maxAttempts) { out.push({ key, state: 'exhausted' }); continue; }
      if (row.status === 'queued' || row.stale) { d.start(k); out.push({ key, state: 'started' }); continue; }
      out.push({ key, state: 'checking' }); // running and fresh: someone else's run is in flight
    } catch (err) {
      log('gov_check_now_start_failed', 'failure', { key, message: (err as Error)?.message }, errClass(err));
      out.push({ key, state: 'failed', errorClass: errClass(err) });
    }
  }
  log('gov_check_now_started', 'success', { count: keys.length, started: out.filter((r) => r.state === 'started').length });
  return out;
}

const daysBetween = (from: string, to: string | null): number | null => {
  if (!to) return null;
  const a = Date.parse(from + 'T00:00:00Z'), b = Date.parse(String(to).slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : null;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Each bid's status and band, sorted Recommended, Maybe, Pass, Checking, No ZIP (soonest deadline first). */
export async function checkStatus(tenantId: string, keys: readonly string[], deps?: Deps): Promise<StatusRow[]> {
  const d = deps ?? await realDeps();
  const today = d.today();
  const rows: StatusRow[] = [];
  for (const key of keys) {
    try {
      const [bundle, view] = await Promise.all([d.newestBundle(tenantId, key), d.view(tenantId, key)]);
      const opp = (view?.opportunity ?? {}) as Record<string, unknown>;
      const b = bandFor({
        status: str(view?.status), verdict: str(view?.verdict), reason: str(view?.reason), quote: str(view?.quote),
        coveragePct: typeof view?.coveragePct === 'number' ? (view.coveragePct as number) : null, errorClass: str(view?.errorClass),
        hasZip: !!bundle,
      });
      const closeDate = str(opp.closeDate) ?? str(opp.close_date) ?? str(opp.proposalDueDate);
      rows.push({ key, band: b.band, label: b.label, reasons: b.reasons, verdict: str(view?.verdict),
        coveragePct: typeof view?.coveragePct === 'number' ? (view.coveragePct as number) : null,
        title: str(opp.title), agency: str(opp.agency), closeDate, daysLeft: daysBetween(today, closeDate) });
    } catch (err) {
      log('gov_check_now_status_failed', 'failure', { key, message: (err as Error)?.message }, errClass(err));
      rows.push({ key, band: 'checking', label: 'Checking', reasons: ['Could not read this bid just now; try again.'], verdict: null,
        coveragePct: null, title: null, agency: null, closeDate: null, daysLeft: null, errorClass: errClass(err) });
    }
  }
  return sortByBand(rows);
}
