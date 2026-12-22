/**
 * RV2.3: the Needs-attention queue for one viewer.
 *
 * Failure-first (CLAUDE.md):
 *  1. Each rule reads its own source under a timeout. A source that throws or hangs drops ONLY its
 *     rule, and the queue gains one "could not check" item naming every rule that could not run,
 *     so an empty queue can never be mistaken for "all clear".
 *  2. No retry inside the request; the next page load asks again.
 *  3. Every failure is logged with its error_class and rule.
 *  4. Not handled: the process dying mid-request (Express answers 5xx).
 *
 * Rules the viewer's sections do not cover never run, so they cannot leak through an error either.
 * Order: today before this week, then money at stake (largest first, unknown last), then the
 * spec's rule order. Nothing in an item depends on the wall clock beyond `now`'s Central day.
 */
import { classifyError } from '../../../utils/errorClassifier';
import { withTimeout } from '../../../utils/withTimeout';
import { RULE_KEYS, THRESHOLDS, visibleRules, type RuleKey, type Thresholds } from './attentionConfig';
import * as R from './attentionRules';
import type { AttentionItem } from './attentionRules';
import { ATTENTION_SOURCES, type AttentionSources, type RuleInputs } from './attentionSources';

export const ATTENTION_TIMEOUT_MS = 8000;

export type LogFn = (level: 'info' | 'warn', event: string, context: Record<string, unknown>) => void;
const defaultLog: LogFn = (level, event, context) => {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, ...context }));
};

type Evaluate = { [K in RuleKey]: (rows: RuleInputs[K], now: Date, t: Thresholds) => AttentionItem | null };
const EVALUATE: Evaluate = {
  proposalOwed: R.proposalOwed,
  paymentFailed: R.paymentFailed,
  refundStuck: R.refundStuck,
  stallingDeals: R.stallingDeals,
  highIntentUntouched: R.highIntentUntouched,
  waitingForReview: R.waitingForReview,
  leakyPage: R.leakyPage,
  renewalsDue: R.renewalsDue,
  cannotBeMeasured: (rows) => R.cannotBeMeasured(rows),
};

const RULE_LABEL: Record<RuleKey, string> = {
  proposalOwed: 'Proposal owed', paymentFailed: 'Recurring payment failed', refundStuck: 'Refund stuck',
  stallingDeals: 'Stalling deals', highIntentUntouched: 'High intent, untouched', waitingForReview: 'Waiting for review',
  leakyPage: 'Leaky page', renewalsDue: 'Renewals due', cannotBeMeasured: 'Cannot be measured yet',
};

/** Today first; then money at stake, largest first, unknown last; then the spec's rule order. */
export function orderItems(items: readonly AttentionItem[]): AttentionItem[] {
  const rank = (r: AttentionItem['rule']) => (r === 'couldNotCheck' ? RULE_KEYS.length : RULE_KEYS.indexOf(r));
  return [...items].sort((a, b) =>
    (a.when === b.when ? 0 : a.when === 'today' ? -1 : 1)
    || (b.moneyAtStake ?? -1) - (a.moneyAtStake ?? -1)
    || rank(a.rule) - rank(b.rule));
}

export function couldNotCheck(failed: ReadonlyArray<{ rule: RuleKey; errorClass: string }>): AttentionItem {
  return {
    rule: 'couldNotCheck', lens: null, when: 'today',
    title: `Could not check ${failed.length === 1 ? '1 rule' : `${failed.length} rules`}`,
    why: `${failed.map((f) => `${RULE_LABEL[f.rule]} (${f.errorClass})`).join(', ')}: the source did not answer, so these are not known to be clear.`,
    sources: [], href: '/admin/revenue', moneyAtStake: null,
  };
}

export interface AttentionInput {
  sections: readonly string[];
  now?: Date;
  sources?: AttentionSources;
  thresholds?: Thresholds;
  timeoutMs?: number;
  log?: LogFn;
  correlationId?: string;
}

export async function buildAttention(input: AttentionInput): Promise<{ items: AttentionItem[] }> {
  const now = input.now ?? new Date();
  const sources = input.sources ?? ATTENTION_SOURCES;
  const t = input.thresholds ?? THRESHOLDS;
  const log = input.log ?? defaultLog;
  const rules = visibleRules(input.sections);
  const started = Date.now();

  const results = await Promise.all(rules.map(async (rule) => {
    const t0 = Date.now();
    try {
      const rows = await withTimeout(sources[rule](now) as Promise<never>, input.timeoutMs ?? ATTENTION_TIMEOUT_MS, `attention source ${rule}`);
      return { rule, item: (EVALUATE[rule] as (r: unknown, n: Date, th: Thresholds) => AttentionItem | null)(rows, now, t) };
    } catch (err) {
      const errorClass = classifyError(err);
      log('warn', 'revenue_hub_attention_source_failed', {
        correlation_id: input.correlationId, outcome: 'failure', error_class: errorClass, duration_ms: Date.now() - t0, context: { rule },
      });
      return { rule, failed: errorClass };
    }
  }));

  const items = results.flatMap((r) => ('item' in r && r.item ? [r.item] : []));
  const failed = results.flatMap((r) => ('failed' in r && r.failed ? [{ rule: r.rule, errorClass: r.failed }] : []));
  if (failed.length) items.push(couldNotCheck(failed));

  log('info', 'revenue_hub_attention', {
    correlation_id: input.correlationId, duration_ms: Date.now() - started,
    outcome: failed.length === 0 ? 'success' : failed.length === rules.length ? 'failure' : 'partial',
    context: { rules: rules.length, failed: failed.length, items: items.length },
  });
  return { items: orderItems(items) };
}
