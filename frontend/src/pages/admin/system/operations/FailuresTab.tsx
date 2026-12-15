/**
 * Failures — what broke?
 *
 * View-only, by request (BC 10587657626): a person reads each failure (job, time, error
 * text, run reference) and labels its cause by hand. There is no resolve, retry or export
 * control on this tab, not even a disabled one, because none was asked for.
 *
 * It lists three records the platform already keeps, merged newest first: failed agent runs,
 * dead-lettered jobs, and the campaign errors the Intelligence page's Errors tab shows. The
 * backend does every judgement; this page only renders.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Card, Empty, Pill, RowMain } from './OperationsChrome';
import {
  FailureItem, FailureSource, FailuresPage, getFailures,
} from '../../../../services/platformOperationsApi';

const SOURCE_LABEL: Record<FailureSource, string> = {
  agent_run: 'Agent run',
  dead_letter: 'Dead letter',
  campaign_error: 'Campaign error',
};

const DAY_OPTIONS = [1, 7, 30, 90];

/** Absolute time in Central, because a hand label needs a time that does not drift on reload. */
export function centralTime(iso: string): string {
  return `${new Date(iso).toLocaleString('en-US', {
    timeZone: 'America/Chicago', year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
  })} CT`;
}

function status(item: FailureItem): { tone: 'bad' | 'off'; label: string } {
  if (item.resolved === true) return { tone: 'off', label: 'Resolved' };
  if (item.resolved === false) return { tone: 'bad', label: 'Open' };
  return { tone: 'bad', label: 'Failed' };
}

function FailureRow({ item }: { item: FailureItem }) {
  const s = status(item);
  return (
    <div className="ops-row ops-row--stacked" data-testid="failure-row">
      <div className="ops-row" style={{ border: 0, padding: 0 }}>
        <RowMain
          title={item.job}
          sub={(
            <>
              {centralTime(item.at)} · {SOURCE_LABEL[item.source]}
              {item.error_class ? ` · ${item.error_class}` : ''}
              {item.run_ref ? <> · run <span title="Cite this to point a label at this failure">{item.run_ref}</span></> : null}
            </>
          )}
        />
        <Pill tone={s.tone} label={s.label} />
      </div>
      <pre className="ops-failure-text">
        {item.error_text}
        {item.error_text_truncated ? '\n[cut here: the message is longer than this page carries]' : ''}
      </pre>
      {item.detail && <div className="ops-row-sub">{item.detail}</div>}
      {item.stack_trace && (
        <details className="ops-failure-stack">
          <summary>Stack trace</summary>
          <pre className="ops-failure-text">{item.stack_trace}</pre>
        </details>
      )}
    </div>
  );
}

export default function FailuresTab() {
  const [days, setDays] = useState(30);
  const [source, setSource] = useState<FailureSource | 'all'>('all');
  const [page, setPage] = useState<FailuresPage | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    getFailures({ days, source })
      .then((p) => { setPage(p); setFailure(null); })
      .catch((e) => {
        // An empty list after a failed read would say "nothing broke". Say the read failed.
        const msg = e?.response?.data?.error || e?.message || 'The request did not complete.';
        setFailure(String(msg));
        setPage(null);
      })
      .finally(() => setLoading(false));
  }, [days, source]);

  useEffect(load, [load]);

  const filters = (
    <div className="ops-filters">
      <label>
        Window
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Window in days">
          {DAY_OPTIONS.map((d) => <option key={d} value={d}>last {d} {d === 1 ? 'day' : 'days'}</option>)}
        </select>
      </label>
      <label>
        Source
        <select
          value={source}
          onChange={(e) => setSource(e.target.value as FailureSource | 'all')}
          aria-label="Failure source"
        >
          <option value="all">All sources</option>
          {(Object.keys(SOURCE_LABEL) as FailureSource[]).map((k) => (
            <option key={k} value={k}>{SOURCE_LABEL[k]}s</option>
          ))}
        </select>
      </label>
      <button type="button" className="ops-btn" onClick={load} disabled={loading}>
        {loading ? 'Reading…' : 'Refresh'}
      </button>
    </div>
  );

  if (failure) {
    return (
      <>
        {filters}
        <div className="ops-failed">
          <h2>This page cannot tell you what broke</h2>
          <p className="ops-note">{failure}</p>
          <div className="ops-actions">
            <button type="button" className="ops-btn ops-btn--primary" onClick={load}>Try again</button>
          </div>
        </div>
      </>
    );
  }

  if (!page) return <>{filters}<Empty>Reading the failure records…</Empty></>;

  const c = page.counts;
  const total = (source === 'all' ? c.agent_run + c.dead_letter + c.campaign_error : c[source]);

  return (
    <>
      {filters}
      <p className="ops-note">
        In the last {page.days} {page.days === 1 ? 'day' : 'days'}: {c.agent_run} failed agent runs,{' '}
        {c.dead_letter} dead-lettered jobs, {c.campaign_error} campaign errors.{' '}
        {page.items.length < total
          ? `Showing the newest ${page.items.length} of ${total}; narrow the window or source to see others.`
          : `Showing all ${total}.`}
      </p>
      <div className="ops-grid">
        <Card
          title="Failures"
          basis={`newest first · last ${page.days} ${page.days === 1 ? 'day' : 'days'}`}
          note="Read-only. Each failure shows the job, when it happened (Central), the error text and the run reference to cite in a label."
          width="wide"
        >
          {page.items.length === 0
            ? <Empty>No failures were recorded in this window.</Empty>
            : page.items.map((i) => <FailureRow key={`${i.source}:${i.id}`} item={i} />)}
        </Card>
      </div>
    </>
  );
}
