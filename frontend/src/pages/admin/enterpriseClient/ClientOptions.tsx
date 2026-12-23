import React from 'react';
import ClientActions from './ClientActions';
import type { ClientDetail } from './clientTypes';

/**
 * The Pilot options tab (2026-12-22 redesign): the options side by side, each with its hours-back bar on
 * one shared scale so they compare at a glance, then the steps only a person takes (options email,
 * proposal, close), unchanged.
 */
type Option = NonNullable<ClientDetail['pilotOptions']>[number];

function OptionCard({ o, n, max, hoursYear }: { o: Option; n: number; max: number; hoursYear: number | null }): React.ReactElement {
  const roi = o.roi;
  const hasHours = roi && roi.hours_low !== null && roi.hours_high !== null && max > 0;
  return (
    <article className="ecp-opt" data-testid="option">
      <div className="ecp-opt__top">
        <span className="ecp-rank">{n + 1}</span>
        <span className={`ecp-svc ecp-svc--${o.service.toLowerCase()}`}>{o.service}</span>
        {n === 0 ? <span className="ecp-rec">Recommended</span> : null}
      </div>
      <h3>{o.title}</h3>
      <div>{o.what_it_does}</div>
      {roi ? (
        <div className="ecp-roi">
          <div className="ecp-roi__row">
            <span className="text-muted">Hours back a year (internal)</span>
            <b>{hasHours ? `${roi.hours_low!.toLocaleString('en-US')} to ${roi.hours_high!.toLocaleString('en-US')}` : 'No hours given'}</b>
          </div>
          {hasHours ? (
            <div className="ecp-bar" aria-hidden="true">
              <span style={{ left: `${(roi.hours_low! / max) * 100}%`, width: `${Math.max(1, ((roi.hours_high! - roi.hours_low!) / max) * 100)}%` }} />
            </div>
          ) : null}
          <div className="small text-muted">{roi.share_low} to {roi.share_high}%{hoursYear ? ` of the ${hoursYear.toLocaleString('en-US')} hours they spend today` : ''}</div>
        </div>
      ) : null}
      <dl className="mb-0">
        <dt>Why it fits</dt><dd>{o.why_this_fits}</dd>
        <dt>Success looks like</dt><dd>{o.success_measure}</dd>
        <dt>First step</dt><dd>{o.first_step}</dd>
      </dl>
    </article>
  );
}

export default function ClientOptions({ c, reload }: { c: ClientDetail; reload: () => Promise<void> }): React.ReactElement {
  const opts = c.pilotOptions || [];
  const max = Math.max(0, ...opts.map((o) => o.roi?.hours_high || 0));
  return (
    <div data-testid="tab-options">
      {opts.length ? (
        <div className="ecp-opts" data-testid="options">
          {opts.map((o, n) => <OptionCard key={n} o={o} n={n} max={max} hoursYear={c.hoursPerYear} />)}
        </div>
      ) : (
        <p className="small text-muted">Pilot options appear here once the research is done.</p>
      )}
      <ClientActions c={c} reload={reload} />
    </div>
  );
}
