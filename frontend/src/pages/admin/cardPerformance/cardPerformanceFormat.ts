/**
 * Card performance: conditional formatting rules and number formatting. Pure, no React.
 *
 * RULES is the one table the page colors by (matches the approved preview, sample_report2.py): at or above `good` is
 * on target (green), at or above `watch` is watch (amber), below is act (red). Missing data is neutral, never red.
 * Color is never the only signal: every toned cell still shows its number, the rules legend prints the thresholds,
 * and TONE_LABEL gives the word for screen readers.
 */
import type { KpiChange, RoiStatus } from '../../../services/cardPerformanceApi';

export type Tone = 'g' | 'a' | 'r' | 'n';
export type RuleMetric = 'lead_rate' | 'lead_to_customer' | 'roi';

export const RULES: Record<RuleMetric, { good: number; watch: number }> = {
  lead_rate: { good: 15, watch: 5 },
  lead_to_customer: { good: 20, watch: 10 },
  roi: { good: 3, watch: 1 },
};

export const TONE_LABEL: Record<Tone, string> = { g: 'On target', a: 'Watch', r: 'Act', n: 'No rule or no data' };

export function toneOf(metric: RuleMetric, value: number | null | undefined): Tone {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'n';
  const { good, watch } = RULES[metric];
  if (value >= good) return 'g';
  return value >= watch ? 'a' : 'r';
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Whole dollars from cents ("$38,500"); null stays null so the caller picks the honest words. */
export function money(cents: number | null | undefined): string | null {
  if (cents === null || cents === undefined) return null;
  return usd.format(Math.round(cents / 100));
}

/** Dollars and cents, for "$16.90 back for every $1 spent". */
export function moneyExact(dollars: number): string {
  return usdCents.format(dollars);
}

export function pct(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'n/a';
  return `${Math.round(value)}%`;
}

export function count(n: number): string {
  return n.toLocaleString('en-US');
}

/** ROI as the table shows it: a ratio ("16.9x"), or the reason there is none. */
export function roiText(roi: number | null, status: RoiStatus): string {
  if (status === 'ok' && roi !== null) return `${roi.toFixed(1)}x`;
  if (status === 'add_cost') return 'Add cost';
  if (status === 'no_cost') return 'no cost';
  return 'No revenue data yet';
}

export type ChangeDir = 'up' | 'down' | 'flat' | 'none';
export interface ChangeView { dir: ChangeDir; text: string }

/** "38% vs prior 30 days" style text for a KPI change; flat and missing data say so in words, with no arrow. */
export function changeText(change: KpiChange | undefined, suffix: string): ChangeView {
  if (!change || change.direction === 'none') return { dir: 'none', text: 'no earlier data' };
  if (change.direction === 'flat') return { dir: 'flat', text: `no change ${suffix}` };
  if (change.change_pct === null) return { dir: change.direction, text: `new ${suffix}` };
  return { dir: change.direction, text: `${Math.abs(change.change_pct)}% ${suffix}` };
}

/** "Dec 9" from an ISO date (YYYY-MM-DD) without a timezone shift. */
export function shortDate(iso: string | null): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "Dec 30, 8:14 AM" in Central time, for timestamps. */
export function centralTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
}
