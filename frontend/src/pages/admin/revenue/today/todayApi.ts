import { useCallback, useEffect, useState } from 'react';
import api from '../../../../utils/api';

/**
 * RV2.4: the client side of the two Today endpoints beyond the summary.
 *   GET /api/admin/revenue-hub/attention   (RV2.3) the Needs-attention queue
 *   GET /api/admin/revenue-hub/cash-today  (RV2.4) the month against its target and the last 12 weeks
 *   PUT /api/admin/revenue-hub/target      (RV2.4) set or clear the target, owner and admin only
 * The types mirror the backend contracts; todayContract.test.ts keeps paths, rules and lenses in step.
 */
export const ATTENTION_PATH = '/api/admin/revenue-hub/attention';
export const CASH_TODAY_PATH = '/api/admin/revenue-hub/cash-today';
export const TARGET_PATH = '/api/admin/revenue-hub/target';
export const TARGET_MAX_DOLLARS = 100_000_000;

export const LENS_KEYS = ['traffic', 'leads', 'pipeline', 'enterprise', 'cash', 'refunds', 'room'] as const;
export type Lens = typeof LENS_KEYS[number];

export interface AttentionItem {
  rule: string;
  lens: Lens | null;
  when: 'today' | 'week';
  title: string;
  why: string;
  sources: string[];
  href: string;
  moneyAtStake: number | null;
}

export type TargetProgress =
  | { state: 'unset' }
  | { state: 'met'; targetCents: number; netCents: number }
  | { state: 'short'; targetCents: number; netCents: number; gapCents: number; perDayCents: number };

export interface WeekCash { start: string; end: string; label: string; membershipsCents: number; depositsCents: number; refundsCents: number }

export interface CashToday {
  timezone: string;
  source: string;
  month: { label: string; start: string; end: string; daysLeft: number; collectedCents: number; netCents: number };
  targetDollars: number | null;
  targetUnavailable: boolean;
  progress: TargetProgress;
  weeks: WeekCash[];
  mayEdit: boolean;
}

export type Load<T> = { status: 'off' } | { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error' } | { status: 'denied' };

function useGet<T>(path: string, enabled: boolean): [Load<T>, () => void] {
  const [state, setState] = useState<Load<T>>(enabled ? { status: 'loading' } : { status: 'off' });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) { setState({ status: 'off' }); return undefined; }
    let live = true;
    setState((s) => (s.status === 'ready' ? s : { status: 'loading' }));
    api.get<T>(path, { timeout: 20000 })
      .then((res) => { if (live) setState({ status: 'ready', data: res.data }); })
      .catch((err: { response?: { status?: number } }) => {
        if (live) setState(err?.response?.status === 403 ? { status: 'denied' } : { status: 'error' });
      });
    return () => { live = false; };
  }, [path, enabled, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return [state, reload];
}

export const useAttention = (enabled: boolean) => useGet<{ items: AttentionItem[] }>(ATTENTION_PATH, enabled)[0];
export const useCashToday = (enabled: boolean) => useGet<CashToday>(CASH_TODAY_PATH, enabled);

/** Whole dollars 0 to 100,000,000, or null to clear; the same rule the server enforces with 400. */
export function parseTarget(text: string): { ok: true; dollars: number | null } | { ok: false; error: string } {
  const t = text.trim().replace(/[$,\s]/g, '');
  if (t === '') return { ok: true, dollars: null };
  if (!/^\d+$/.test(t)) return { ok: false, error: 'Whole dollars only, for example 75000.' };
  const n = Number(t);
  if (n > TARGET_MAX_DOLLARS) return { ok: false, error: 'At most $100,000,000.' };
  return { ok: true, dollars: n };
}

export async function saveTarget(dollars: number | null): Promise<void> {
  await api.put(TARGET_PATH, { dollars }, { timeout: 20000 });
}
