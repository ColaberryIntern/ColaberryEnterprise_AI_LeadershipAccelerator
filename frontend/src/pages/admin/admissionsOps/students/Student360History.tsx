import React, { useMemo, useState } from 'react';
import { SectionCard } from '../../../../components/admin/shell';
import type { HistoryEvent } from '../../../../services/admissionsOpsStudent360Api';
import { centralTime } from '../today/todayFormat';
import { SOURCE_NAME } from './StudentsTable';

/** One history across systems, newest first, filterable by source (AO4.2). The filter only hides; it never re-sorts. */
export function sourcesOf(events: HistoryEvent[]): Array<{ system: string; count: number }> {
  const n = new Map<string, number>();
  for (const e of events) n.set(e.system, (n.get(e.system) ?? 0) + 1);
  return [...n.entries()].map(([system, count]) => ({ system, count })).sort((a, b) => a.system.localeCompare(b.system));
}

export default function Student360History({ events }: { events: HistoryEvent[] }): React.ReactElement {
  const [only, setOnly] = useState<string | null>(null);
  const sources = useMemo(() => sourcesOf(events), [events]);
  const shown = only ? events.filter((e) => e.system === only) : events;
  const chip = (key: string | null, text: string) => (
    <button key={key ?? 'all'} type="button" className={`btn btn-sm ${only === key ? 'btn-primary' : 'btn-outline-secondary'}`}
      aria-pressed={only === key} onClick={() => setOnly(key)} data-testid={`history-filter-${key ?? 'all'}`}>{text}</button>
  );
  return (
    <SectionCard title="History" subtitle="Every system's events in one list, newest first." icon="history-line">
      {events.length > 0 && (
        <div className="d-flex flex-wrap gap-2 mb-3" role="group" aria-label="Filter history by source">
          {chip(null, `All (${events.length})`)}
          {sources.map((s) => chip(s.system, `${SOURCE_NAME[s.system] ?? s.system} (${s.count})`))}
        </div>
      )}
      {shown.length === 0 ? <p className="ops-muted mb-0" data-testid="history-empty">No events from the systems that answered.</p> : (
        <ul className="list-unstyled mb-0" data-testid="history-list">
          {shown.map((e, i) => (
            <li key={`${e.system}-${e.at}-${i}`} className="ops-360-event" data-testid="history-event" data-system={e.system}>
              <span className="ops-muted small">{centralTime(e.at)}, {SOURCE_NAME[e.system] ?? e.system}</span>
              <span className="d-block">{e.summary}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
