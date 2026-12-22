/**
 * RV2.1: compose the Revenue summary for one viewer.
 *
 * Failure-first (CLAUDE.md):
 *  1. A source that throws or exceeds its timeout fails ALONE: its fields become
 *     `{ notMeasured: reason }` and every other field still returns. A page never shows a zero
 *     for a number nobody measured.
 *  2. No retry here. The page asks again on its next load; a retry inside one request would only
 *     stack load on a source that is already slow.
 *  3. Recovery is the next request; each failure is logged with its error_class and the source.
 *  4. Handled: a source throwing, hanging, or returning a non-number. Not handled: the process
 *     itself dying mid-request (the caller gets a 5xx from Express, as for any route).
 *
 * Sources whose fields the viewer cannot see are never called, so a leads-only viewer costs two
 * queries, not eight, and a section they lack cannot leak through an error message.
 */
import { classifyError } from '../../utils/errorClassifier';
import { withTimeout } from '../../utils/withTimeout';
import type { BrandKey } from '../revenueFlow/revenueBrandVocabulary';
import { FIELDS, visibleFields, type FieldKey, type SourceKey, type Unit } from './revenueHubFields';
import { centralWindow, TIMEZONE, WINDOW_DAYS } from './revenueHubMath';
import { SOURCES, type NotMeasured, type Source } from './revenueHubSources';

export const SOURCE_TIMEOUT_MS = 8000;

export interface Measured { value: number; unit: Unit; source: string; pulledAt: string }
export type FieldValue = Measured | NotMeasured;

export interface RevenueHubSummary {
  brand: BrandKey | null;
  window: { start: string; end: string; days: number; timezone: string };
  fields: Partial<Record<FieldKey, FieldValue>>;
  /** Fields returned for every brand because their data has no brand (only when a brand was asked for). */
  unscoped: FieldKey[];
}

export type LogFn = (level: 'info' | 'warn', event: string, context: Record<string, unknown>) => void;

export interface SummaryInput {
  sections: readonly string[];
  brand: BrandKey | null;
  now?: Date;
  sources?: Record<SourceKey, Source>;
  timeoutMs?: number;
  log?: LogFn;
  correlationId?: string;
}

const defaultLog: LogFn = (level, event, context) => {
  // Structured JSON to stdout, the repo's logging convention for routes and services.
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, ...context }));
};

function notOwned(owner: BrandKey, brand: BrandKey): NotMeasured {
  return { notMeasured: `This number belongs to ${owner}; no ${brand} share is recorded` };
}

export async function buildRevenueHubSummary(input: SummaryInput): Promise<RevenueHubSummary> {
  const now = input.now ?? new Date();
  const sources = input.sources ?? SOURCES;
  const timeoutMs = input.timeoutMs ?? SOURCE_TIMEOUT_MS;
  const log = input.log ?? defaultLog;
  const brand = input.brand;
  const window = centralWindow(now);
  const visible = visibleFields(input.sections);
  const fields: Partial<Record<FieldKey, FieldValue>> = {};

  // Fields a brand filter rules out are answered without calling their source.
  const pending = visible.filter((k) => {
    const rule = FIELDS[k].brand;
    if (brand && rule.kind === 'owner' && rule.brand !== brand) {
      fields[k] = notOwned(rule.brand, brand);
      return false;
    }
    return true;
  });

  const needed = [...new Set(pending.map((k) => FIELDS[k].source))];
  const started = Date.now();
  const settled = await Promise.all(needed.map(async (key) => {
    const t0 = Date.now();
    try {
      const result = await withTimeout(sources[key]({ now, window, brand }), timeoutMs, `revenue-hub source ${key}`);
      return { key, ok: true as const, result, pulledAt: new Date().toISOString() };
    } catch (err) {
      const errorClass = classifyError(err);
      log('warn', 'revenue_hub_source_failed', {
        correlation_id: input.correlationId, outcome: 'failure', error_class: errorClass,
        duration_ms: Date.now() - t0, context: { source: key },
      });
      return { key, ok: false as const, errorClass };
    }
  }));

  const bySource = new Map(settled.map((s) => [s.key, s]));
  for (const k of pending) {
    const spec = FIELDS[k];
    const s = bySource.get(spec.source)!;
    if (!s.ok) {
      fields[k] = { notMeasured: `Source unavailable (${s.errorClass})` };
      continue;
    }
    const v = s.result[k];
    if (typeof v === 'object' && v !== null) fields[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) fields[k] = { value: v, unit: spec.unit, source: spec.from, pulledAt: s.pulledAt };
    else fields[k] = { notMeasured: 'Source returned no usable value' };
  }

  const failed = settled.filter((s) => !s.ok).length;
  log('info', 'revenue_hub_summary', {
    correlation_id: input.correlationId, duration_ms: Date.now() - started,
    outcome: failed === 0 ? 'success' : failed === settled.length && failed > 0 ? 'failure' : 'partial',
    context: { sources: needed.length, failed, fields: visible.length, brand },
  });

  return {
    brand,
    window: { start: window.start.toISOString(), end: window.end.toISOString(), days: WINDOW_DAYS, timezone: TIMEZONE },
    fields,
    unscoped: brand ? visible.filter((k) => FIELDS[k].brand.kind === 'none') : [],
  };
}
