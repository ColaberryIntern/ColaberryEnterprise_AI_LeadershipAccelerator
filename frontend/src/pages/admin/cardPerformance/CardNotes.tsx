import React from 'react';
import type { CardPerformance } from '../../../services/cardPerformanceApi';
import { count } from './cardPerformanceFormat';

/** "Where we are today (real numbers)": always live data, so it is never tagged Sample, even in the sample preview. */
export function TodayPanel({ report }: { report: CardPerformance }) {
  const days = report.window.days;
  return (
    <section className="cperf-panel" aria-label="Where we are today (real numbers)">
      <h2>Where we are today (real numbers)</h2>
      <div className="cperf-today">
        <div><b>{count(report.kpis.visits)}</b>outside visits, last {days} days</div>
        <div><b>{count(report.kpis.contacts_shared)}</b>outside contacts</div>
        <div><b>{count(report.excluded.internal_sessions)}</b>build and test visits left out</div>
        <div><b>{count(report.excluded.scanner_sessions)}</b>scanner visits excluded</div>
        <div><b>{count(report.excluded.internal_contacts)}</b>Colaberry contacts left out</div>
      </div>
    </section>
  );
}

/** What the numbers cannot say. Plain copy, no data, so it is never sample; the definitions come from the backend. */
export function CannotTellPanel({ report }: { report: CardPerformance | null }) {
  return (
    <section className="cperf-panel cperf-gaps" aria-label="What this cannot tell you">
      <h2>What this cannot tell you</h2>
      <ul>
        <li>Who a visitor is, unless they share their details. The card sets no cookie and runs no tracker, so &quot;unique devices&quot; counts card sessions, not people.</li>
        <li>Calls booked outside the card. Booked calls are not tracked yet.</li>
        <li>Visits from our own team (signed in to the admin when they opened the card) and contacts at colaberry.com or colaberry.ai. Both are left out and counted on their own.</li>
        <li>Visits from email security scanners, which open every link in an email within seconds of it being sent, and from known bots. A burst of different card links opened from one connection within seconds is a scanner, not a person; those visits are left out and counted as scanner visits.</li>
        <li>Revenue for a source with no cost entered, or ROI before any customer has a recorded payment. Those cells say so instead of showing a number.</li>
      </ul>
      {report && (
        <>
          <p className="cperf-muted cperf-small"><b>Customer:</b> {report.definitions.customer}</p>
          <p className="cperf-muted cperf-small"><b>Revenue:</b> {report.definitions.revenue}</p>
        </>
      )}
    </section>
  );
}
