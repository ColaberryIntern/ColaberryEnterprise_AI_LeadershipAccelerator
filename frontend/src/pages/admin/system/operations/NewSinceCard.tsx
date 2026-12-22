/**
 * New since last look (board request 3c247412). Timers that became watched by nothing, and registry
 * jobs that went silent, since a date the reader picks, each with where it is and when it was first seen.
 *
 * The backend settles every date and every "on or before"; this card only renders them. Read only, like
 * the rest of the tab. The same list goes to Kes by email every Monday.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Card, Empty, Pill, RowMain } from './OperationsChrome';
import { CoverageChange, CoverageNewSince, getCoverageNewSince } from '../../../../services/platformOperationsApi';

/** Seven days before today in the reader's calendar, as YYYY-MM-DD: the same default the email uses. */
export function weekAgo(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function seen(c: CoverageChange): string {
  return c.first_seen_exact ? `first seen ${c.first_seen}` : `first seen on or before ${c.first_seen}`;
}

export default function NewSinceCard() {
  const [since, setSince] = useState(weekAgo());
  const [data, setData] = useState<CoverageNewSince | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const load = useCallback((d: string) => {
    getCoverageNewSince(d)
      .then((r) => { setData(r); setFailure(null); })
      .catch((e) => {
        // An empty panel would read as "nothing changed". Say the read failed instead.
        setFailure(String(e?.response?.data?.error || e?.message || 'The request did not complete.'));
        setData(null);
      });
  }, []);

  useEffect(() => { load(since); }, [load, since]);

  const changes = data ? data.new_unwatched.length + data.new_silent.length + data.recovered.length : 0;

  return (
    <Card
      title="New since last look"
      basis={data?.latest_snapshot ? `daily snapshots, latest ${data.latest_snapshot}` : 'daily snapshots'}
      note="What changed since the date you pick. Kes gets the same list by email every Monday."
      width="wide"
    >
      <div className="ops-filters">
        <label>
          Since
          <input type="date" value={since} onChange={(e) => e.target.value && setSince(e.target.value)} aria-label="Since date" />
        </label>
      </div>

      {failure && <p className="ops-note" role="alert">{failure}</p>}
      {!failure && !data && <Empty>Reading the snapshots…</Empty>}
      {data && !data.latest_snapshot && (
        <Empty>No snapshot has been taken yet. The first one runs at 5:40 AM Central; this panel fills in from then.</Empty>
      )}
      {data && data.latest_snapshot && (
        <>
          {data.tracking_since && data.tracking_since > data.since && (
            <p className="ops-note">Snapshots start on {data.tracking_since}, so nothing earlier can be known.</p>
          )}
          {data.missing_days.length > 0 && (
            <p className="ops-note">No snapshot on {data.missing_days.join(', ')}. First-seen dates near those days read &ldquo;on or before&rdquo;.</p>
          )}
          {changes === 0 && <Empty>Nothing new since {data.since}.</Empty>}
          {data.new_unwatched.map((c) => (
            <div className="ops-row" key={`t:${c.key}`}>
              <RowMain
                title={c.label === 'unnamed' ? '[untracked timer]' : c.label}
                sub={<>{c.location ?? 'location unknown'} · fires {c.schedule ?? 'on a computed schedule'} · {seen(c)}</>}
              />
              <Pill tone="warn" label="newly unwatched" />
            </div>
          ))}
          {data.new_silent.map((c) => (
            <div className="ops-row" key={`s:${c.key}`}>
              <RowMain title={c.label} sub={<>schedule {c.schedule ?? 'unknown'} · {seen(c)}</>} />
              <Pill tone="bad" label="newly silent" />
            </div>
          ))}
          {data.recovered.map((r) => (
            <div className="ops-row" key={`r:${r.kind}:${r.key}`}>
              <RowMain title={r.label === 'unnamed' ? '[untracked timer]' : r.label} sub={<>{r.location ? `${r.location} · ` : ''}last seen {r.last_seen}</>} />
              <Pill tone="ok" label="recovered" />
            </div>
          ))}
        </>
      )}
    </Card>
  );
}
