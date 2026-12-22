import React, { useCallback, useEffect, useState } from 'react';
import * as resultsApi from '../../../../services/brandResultsApi';
import type { Line, NumberKey, ResultRow, Results } from '../../../../services/brandResultsApi';
import { errorText } from './queueView';
import PostTags from './PostTags';
import ResultsImport from './ResultsImport';

/**
 * Results (BE7.3): what each post and video brought. Clicks are people on the brand's own links. A sign-up is counted once,
 * for the last post or video the person came from. The Monday email counts the same rows for one week.
 */

const COUNTS: Array<[keyof Line, string]> = [['clicks', 'Clicks'], ['sign_ups', 'Sign-ups'], ['booked', 'Booked calls']];

function Counts({ line, testId }: { line: Line; testId?: string }) {
  return (
    <dl className="be-counts mb-0" data-testid={testId}>
      {COUNTS.map(([k, label]) => <div key={k}><dt>{label}</dt><dd>{line[k].toLocaleString('en-US')}</dd></div>)}
    </dl>
  );
}

function TypeNumbers({ row, busy, onSave }: { row: ResultRow; busy: boolean; onSave: (n: Partial<Record<NumberKey, number>>) => void }) {
  const [typed, setTyped] = useState<Partial<Record<NumberKey, string>>>({});
  const given = Object.entries(typed).filter(([, v]) => (v ?? '').trim() !== '') as Array<[NumberKey, string]>;
  const valid = given.length > 0 && given.every(([, v]) => /^\d{1,9}$/.test(v.replace(/,/g, '').trim()));
  return (
    <form className="border-top pt-2 mt-2" data-testid={`type-${row.id}`}
      onSubmit={(e) => { e.preventDefault(); if (valid) onSave(Object.fromEntries(given.map(([k, v]) => [k, Number(v.replace(/,/g, '').trim())]))); }}>
      <p className="small text-secondary mb-2">Type the totals you see on {row.kind === 'post' ? 'LinkedIn' : 'YouTube'} today. Leave out what you don't have.</p>
      <div className="be-cells mb-2">
        {resultsApi.TYPED[row.kind].map(([k, label]) => (
          <label key={k} className="small">{label}
            <input className="form-control be-tap" inputMode="numeric" value={typed[k] ?? ''} data-key={k} onChange={(e) => setTyped((t) => ({ ...t, [k]: e.target.value }))} />
          </label>
        ))}
      </div>
      {given.length > 0 && !valid && <div className="small text-danger mb-2" role="alert">Use whole numbers only.</div>}
      <button type="submit" className="btn btn-primary be-tap" disabled={busy || !valid}>Save numbers</button>
    </form>
  );
}

export default function ResultsPanel({ brandId }: { brandId: string }) {
  const [data, setData] = useState<Results | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try { setData(await resultsApi.getResults(brandId)); setLoadError(null); }
    catch (err) { setLoadError(errorText(err, 'Could not load the results.')); }
  }, [brandId]);
  useEffect(() => { setData(null); refresh(); }, [refresh]);

  const save = async (row: ResultRow, numbers: Partial<Record<NumberKey, number>>) => {
    setBusy(true); setError(null);
    try { await resultsApi.saveNumbers(brandId, row, numbers); setOpen(null); await refresh(); }
    catch (err) { setError(errorText(err, 'That did not save. Try again.')); }
    finally { setBusy(false); }
  };

  if (loadError && !data) {
    return (
      <section role="tabpanel" data-testid="results-panel">
        <div className="alert alert-danger small d-flex align-items-center gap-2" role="alert">
          <span>{loadError}</span><button type="button" className="btn btn-sm btn-outline-dark ms-auto be-tap" onClick={refresh}>Try again</button>
        </div>
      </section>
    );
  }
  if (!data) return <section role="tabpanel" data-testid="results-panel"><div className="small text-secondary" role="status">Loading the results…</div></section>;

  const others: Array<[string, string, Line]> = [
    ['profile', 'Your LinkedIn profile link', data.profile], ['direct', 'Direct or unknown', data.direct], ['gone', 'Posts no longer live', data.gone],
  ];
  return (
    <section role="tabpanel" data-testid="results-panel">
      <div className="card be-post mb-3"><Counts line={data.totals} testId="results-totals" />
        <div className="small text-secondary mt-2">Everything since the first post. A sign-up counts once, for the last post or video the person came from.</div></div>
      {loadError && <div className="small text-danger mb-2" role="alert">{loadError} The numbers below may be old.</div>}
      {data.rows.length === 0 && <p className="text-secondary small">No post or video is live yet.</p>}
      {data.rows.map((r) => (
        <article key={`${r.kind}-${r.id}`} className="card be-post mb-2" data-testid={`result-${r.id}`}>
          <div className="small text-secondary">{r.kind === 'post' ? 'Post' : 'Video'}, {new Date(r.published_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Chicago' })}</div>
          <h2 className="h6 mb-2 text-break">{r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a> : r.title}</h2>
          <Counts line={r} />
          {r.first_for > 0 && <div className="small text-secondary mt-1">The first post {r.first_for === 1 ? '1 person' : `${r.first_for} people`} who signed up came from.</div>}
          <div className="small mt-2" data-testid={`numbers-${r.id}`}>{resultsApi.numbersLine(r.numbers, r.kind)}</div>
          {r.kind === 'post' && <PostTags brandId={brandId} row={r} choices={data.tag_choices} onSaved={refresh} />}
          <button type="button" className="btn btn-sm btn-outline-secondary be-tap mt-2 align-self-start" aria-expanded={open === r.id} onClick={() => { setError(null); setOpen(open === r.id ? null : r.id); }}>
            {open === r.id ? 'Close' : 'Type numbers'}
          </button>
          {open === r.id && <TypeNumbers row={r} busy={busy} onSave={(n) => save(r, n)} />}
          {open === r.id && error && <div className="small text-danger mt-2" role="alert">{error}</div>}
        </article>
      ))}
      {others.filter(([, , l]) => l.clicks + l.sign_ups + l.booked > 0).map(([k, label, l]) => (
        <div key={k} className="card be-post mb-2" data-testid={`result-${k}`}><div className="h6 mb-2">{label}</div><Counts line={l} /></div>
      ))}
      <ResultsImport brandId={brandId} posts={data.rows.filter((r) => r.kind === 'post')} onSaved={refresh} />
    </section>
  );
}
