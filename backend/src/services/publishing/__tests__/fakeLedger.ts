import { decideLastMark, LEDGER_EVENT_TYPES, type LedgerEventRow, type PublishLedger } from '../publishLedger';

/**
 * An in-memory publish ledger that decides exactly as the database one does (same
 * `decideLastMark`), so adapter tests exercise the real retry rules without a database.
 */
export function memoryLedger(now: () => Date = () => new Date('2026-12-30T15:00:00Z')) {
  const rows: Array<LedgerEventRow & { jobId: string }> = [];
  let seq = 0;
  const ledger: PublishLedger = {
    async last(jobId) {
      return decideLastMark(rows.filter((r) => r.jobId === jobId));
    },
    async record(jobId, _provider, mark) {
      rows.push({
        jobId,
        seq: ++seq,
        eventType: LEDGER_EVENT_TYPES[mark.kind],
        occurredAt: now(),
        payload: mark.kind === 'created' ? { external_id: mark.externalId, ...(mark.detail ?? {}) } : {},
      });
    },
  };
  /** What the queue's Retry button writes. */
  const manualRetry = (jobId: string) => { rows.push({ jobId, seq: ++seq, eventType: 'manual_retry', occurredAt: now(), payload: {} }); };
  return { ledger, rows, manualRetry };
}
