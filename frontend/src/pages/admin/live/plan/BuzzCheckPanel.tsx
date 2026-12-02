import React, { useState } from 'react';
import { runBuzzCheck, type BuzzPart, type BuzzResult } from '../../../../services/weeklyLiveBuzzApi';
import BuzzWatchList from './BuzzWatchList';

/**
 * Buzz check for a trend Short (Ali, 2026-12-02). Two parts, both must pass: people are talking about the
 * topic right now, and people are watching jokes LIKE ours about it. The proof is picked by title and
 * description, so a person opens the links before anything is scripted.
 */
const MAX_QUERIES = 3;
const lines = (s: string, sep: RegExp) => s.split(sep).map((x) => x.trim()).filter((x) => x.length >= 2);
const fmt = (n: number | null) => (n === null ? 'hidden' : n.toLocaleString('en-US'));

function Part({ title, rule, part, testId }: { title: string; rule: string; part: BuzzPart; testId: string }): React.ReactElement {
  return (
    <div className={`clp-buzz-part ${part.pass ? 'is-pass' : 'is-fail'}`} data-testid={testId}>
      <h3 className="clp-buzz-h">{part.pass ? 'Passed' : 'Not yet'}: {title}</h3>
      <p className="cls-hint">{rule} Found {part.meeting} of 3.</p>
      <ol className="clp-list">
        {part.proof.map((v) => (
          <li key={v.id} className="clp-buzz-video">
            <a href={v.url} target="_blank" rel="noopener noreferrer">{v.title}</a>
            <span className="cls-hint"> {v.channel}, {fmt(v.views)} views, {v.ageDays} days old</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function BuzzCheckPanel(): React.ReactElement {
  const [topic, setTopic] = useState('');
  const [names, setNames] = useState('');
  const [queries, setQueries] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BuzzResult | null>(null);
  const [checked, setChecked] = useState<{ topic: string; names: string[]; likeOursQueries: string[] } | null>(null);
  const q = lines(queries, /\n/).slice(0, MAX_QUERIES);
  const ready = topic.trim().length >= 2 && q.length > 0 && !busy;

  const run = async () => {
    setBusy(true); setError(null);
    const req = { topic: topic.trim(), names: lines(names, /,/).slice(0, 5), likeOursQueries: q };
    try { setResult(await runBuzzCheck(req)); setChecked(req); } catch (e) {
      setError((e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'The buzz check could not run. Try again later.');
    } finally { setBusy(false); }
  };

  return (
    <section className="cls-card" aria-labelledby="buzz-title" data-testid="buzz-panel">
      <h2 className="cls-card-title" id="buzz-title">Buzz check for a trend Short</h2>
      <p className="cls-hint">Both parts must pass before a parody Short is scripted: people are talking about the topic in the last 3 days, and jokes like ours about it got real views in the last 14 days.</p>
      <div className="cls-field">
        <label className="cls-label" htmlFor="buzz-topic">Topic</label>
        <input id="buzz-topic" className="cls-input" maxLength={80} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="avengers doomsday" data-testid="buzz-topic" />
      </div>
      <div className="cls-field">
        <label className="cls-label" htmlFor="buzz-names">Other names it goes by</label>
        <input id="buzz-names" className="cls-input" maxLength={300} value={names} onChange={(e) => setNames(e.target.value)} placeholder="doomsday, avengers 5" aria-describedby="buzz-names-hint" data-testid="buzz-names" />
        <p className="cls-hint" id="buzz-names-hint">Separate with commas. A video only counts when its title names the topic.</p>
      </div>
      <div className="cls-field">
        <label className="cls-label" htmlFor="buzz-queries">Searches for jokes like ours</label>
        <textarea id="buzz-queries" className="cls-input" rows={3} maxLength={300} value={queries} onChange={(e) => setQueries(e.target.value)} placeholder={'avengers doomsday parody\navengers doomsday skit'} aria-describedby="buzz-queries-hint" data-testid="buzz-queries" />
        <p className="cls-hint" id="buzz-queries-hint">One per line, up to {MAX_QUERIES}. Each check uses part of the day's shared YouTube allowance.</p>
      </div>
      <button type="button" className="cls-btn cls-btn-primary" disabled={!ready} onClick={run} data-testid="buzz-run">{busy ? 'Checking YouTube' : 'Run the buzz check'}</button>
      {error && <p className="cls-note cls-note-error" role="alert" data-testid="buzz-error">{error}</p>}
      {result && (
        <div role="status" aria-live="polite" data-testid="buzz-result">
          <p className={`cls-note ${result.pass ? '' : 'cls-note-warn'}`} data-testid="buzz-verdict"><strong>{result.pass ? 'Passed' : 'Did not pass'}: {result.topicName}.</strong> {result.reason}</p>
          <div className="clp-two">
            <Part title="people are talking about it" rule={`Videos naming the topic, last ${result.topic.days} days, 100,000+ views each.`} part={result.topic} testId="buzz-topic-part" />
            <Part title="jokes like ours" rule={`Parodies, skits or jokes naming the topic, last ${result.likeOurs.days} days, 100,000+ views each.`} part={result.likeOurs} testId="buzz-like-part" />
          </div>
          <p className="cls-hint" data-testid="buzz-human">{result.humanCheck}</p>
        </div>
      )}
      <BuzzWatchList check={result ? checked : null} />
    </section>
  );
}
