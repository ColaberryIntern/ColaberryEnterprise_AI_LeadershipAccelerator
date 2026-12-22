import { useEffect, useState } from 'react';
import api from '../../../utils/api';

/**
 * RV2.2: the client side of GET /api/admin/revenue-hub/summary (RV2.1). The types mirror
 * backend/src/services/revenueHub/revenueHubSummary.ts; revenueSummaryContract.test.ts keeps the
 * field keys and the admitted roles in step with the backend files.
 */
export const SUMMARY_PATH = '/api/admin/revenue-hub/summary';

export const SUMMARY_FIELD_KEYS = [
  'visitors30d', 'leadsTotal', 'queuePending', 'pipelineOpen', 'pipelineWeighted', 'enterpriseInFlight',
  'enterpriseSigned', 'cashCollected30d', 'cashNet30d', 'mrr', 'activeSubscribers', 'bookedAnnualized',
] as const;
export type SummaryFieldKey = typeof SUMMARY_FIELD_KEYS[number];

export interface Measured { value: number; unit: 'count' | 'usd_cents'; source: string; pulledAt: string }
export interface NotMeasured { notMeasured: string }
export type SummaryField = Measured | NotMeasured;

export interface RevenueSummary {
  brand: string | null;
  window: { start: string; end: string; days: number; timezone: string };
  fields: Partial<Record<SummaryFieldKey, SummaryField>>;
  unscoped: SummaryFieldKey[];
}

/**
 * The admin roles the endpoint's requireAdmin admits (backend ADMIN_ROLES). Any other login, the
 * legacy `sales` rep, would be refused with a 403 that carries no section code, which the api
 * interceptor turns into a red toast on every Revenue page. So the strip does not ask for them.
 */
export const SUMMARY_ADMIN_ROLES: readonly string[] = ['admin', 'super_admin'];

export type SummaryState =
  | { status: 'off' }
  | { status: 'loading' }
  | { status: 'ready'; data: RevenueSummary }
  | { status: 'error' }
  | { status: 'denied' };

export const isMeasured = (f: SummaryField | undefined): f is Measured => !!f && 'value' in f;

/**
 * Load the summary once per shell mount (and again when the brand changes), not on every route
 * change inside the workspace: the strip's numbers do not depend on which screen is open.
 */
export function useRevenueSummary(enabled: boolean, brand: string | null = null): SummaryState {
  const [state, setState] = useState<SummaryState>(enabled ? { status: 'loading' } : { status: 'off' });
  useEffect(() => {
    if (!enabled) { setState({ status: 'off' }); return undefined; }
    let live = true;
    setState({ status: 'loading' });
    api.get<RevenueSummary>(SUMMARY_PATH, { params: brand ? { brand } : undefined, timeout: 20000 })
      .then((res) => { if (live) setState({ status: 'ready', data: res.data }); })
      .catch((err: { response?: { status?: number } }) => {
        if (live) setState(err?.response?.status === 403 ? { status: 'denied' } : { status: 'error' });
      });
    return () => { live = false; };
  }, [enabled, brand]);
  return state;
}
