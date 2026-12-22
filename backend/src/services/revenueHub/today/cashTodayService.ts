/**
 * RV2.4: the cash half of the Today screen, the month against its target and the last 12 weeks.
 *
 * Reads the same payments source as RV2.1's cash fields (getRevenuePayments) and applies the same
 * rule (todayMath), so every cash number on Today traces to RV2.1. Revenue section only: the route
 * refuses anyone else before this runs.
 *
 * Failure modes: each read has a timeout (TimeoutError). If the payments read fails the whole call
 * fails (the route answers 500; the card and chart say Unavailable), because a month or a chart
 * built without payments would be a made-up zero. If only the target read fails, the cash still
 * returns and the target shows as unknown (`targetDollars: null`, `targetUnavailable: true`).
 * Pure reads, so a repeat call the same day returns the same body.
 */
import { getRevenuePayments, type RevenueTransaction } from '../../revenuePaymentsService';
import { classifyError } from '../../../utils/errorClassifier';
import { withTimeout } from '../../../utils/withTimeout';
import { cashInWindow, TIMEZONE } from '../revenueHubMath';
import { centralMonth, centralWeeks, targetProgress, weeklyCash, type TargetProgress, type WeekCash } from './todayMath';
import { readTarget } from './targetStore';

export const CASH_SOURCE = 'Revenue payments (PaySimple memberships and Open House deposits, by the Cash screen rule)';

export interface CashTodaySources {
  payments: () => Promise<readonly RevenueTransaction[]>;
  target: () => Promise<number | null>;
}

export const CASH_TODAY_SOURCES: CashTodaySources = {
  payments: async () => (await getRevenuePayments()).transactions,
  target: () => readTarget(),
};

export interface CashToday {
  timezone: string;
  source: string;
  month: { label: string; start: string; end: string; daysLeft: number; collectedCents: number; netCents: number };
  targetDollars: number | null;
  targetUnavailable: boolean;
  progress: TargetProgress;
  weeks: WeekCash[];
}

export async function buildCashToday(opts: {
  now?: Date;
  sources?: CashTodaySources;
  timeoutMs?: number;
  log?: (event: string, ctx: Record<string, unknown>) => void;
} = {}): Promise<CashToday> {
  const now = opts.now ?? new Date();
  const sources = opts.sources ?? CASH_TODAY_SOURCES;
  const ms = opts.timeoutMs ?? 8000;
  const log = opts.log ?? (() => undefined);

  const [payments, target] = await Promise.allSettled([
    withTimeout(sources.payments(), ms, 'revenue payments'),
    withTimeout(sources.target(), ms, 'cash target'),
  ]);
  if (payments.status === 'rejected') throw payments.reason;
  if (target.status === 'rejected') log('revenue_hub_target_read_failed', { error_class: classifyError(target.reason) });

  const rows = payments.value;
  const month = centralMonth(now);
  const cash = cashInWindow(rows, month);
  const targetDollars = target.status === 'fulfilled' ? target.value : null;
  return {
    timezone: TIMEZONE,
    source: CASH_SOURCE,
    month: { label: month.label, start: month.start.toISOString(), end: month.end.toISOString(), daysLeft: month.daysLeft, collectedCents: cash.collected, netCents: cash.net },
    targetDollars,
    targetUnavailable: target.status === 'rejected',
    progress: targetProgress(cash.net, targetDollars, month.daysLeft),
    weeks: weeklyCash(rows, centralWeeks(now, 12)),
  };
}
