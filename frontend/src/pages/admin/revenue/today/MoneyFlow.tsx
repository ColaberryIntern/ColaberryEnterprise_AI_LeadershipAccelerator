import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import type { RevenueSummary } from '../revenueSummary';
import { barHeight, moneyFlow } from './todayModel';

/**
 * RV2.4: how money flows right now, from the summary (RV2.1) only. Bars are log-scaled so 18,000 visitors and
 * $40,000 fit one picture; a stage nobody measured sits at the floor and says Not measured. Each stage opens its
 * section. Only stages the viewer's sections cover are drawn.
 */
export default function MoneyFlow({ summary, hrefs }: { summary: RevenueSummary; hrefs: Record<string, string> }): React.ReactElement | null {
  const { stages, kept, feeder, leak } = moneyFlow(summary, hrefs);
  if (!stages.length) return null;
  const max = Math.max(1, ...stages.map((s) => s.magnitude ?? 0));
  return (
    <SectionCard title="How money flows right now" subtitle="Open any stage. Bar height is on a log scale, so visitors and dollars fit one picture.">
      <ol className="rev-map" data-testid="rev-money-flow">
        {stages.map((s) => (
          <li key={s.key} className="rev-stage">
            <Link to={s.href} className={`rev-stage-link${s.measured ? '' : ' unmeasured'}`} data-testid={`rev-stage-${s.key}`}>
              <span className="rev-stage-bar" style={{ height: `${barHeight(s.magnitude, max)}px` }} aria-hidden="true" />
              <span className="rev-flow-k">{s.label}</span>
              <span className="rev-flow-v">{s.value}</span>
              <span className="rev-flow-s">{s.sub}</span>
            </Link>
            {s.key === 'collected' && kept && <span className="rev-conv" data-testid="rev-kept">{kept}</span>}
          </li>
        ))}
      </ol>
      {(feeder || leak) && (
        <div className="rev-feeder">
          {feeder && <p className="mb-1" data-testid="rev-feeder"><span className="badge text-bg-info me-2">Feeds in</span>{feeder}</p>}
          {leak && <p className="mb-0" data-testid="rev-leak"><span className="badge text-bg-danger me-2">Leaks out</span>{leak}</p>}
        </div>
      )}
    </SectionCard>
  );
}
