import React, { useMemo } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import type { SummaryState } from '../revenueSummary';
import { screenHref, type SectionKey } from '../screens';
import AttentionQueue from './AttentionQueue';
import CashWeeksChart from './CashWeeksChart';
import MoneyFlow from './MoneyFlow';
import OldTabMap from './OldTabMap';
import TargetCard from './TargetCard';
import { useAttention, useCashToday, type AttentionItem, type Load } from './todayApi';
import { buildBriefing, centralHour, kpiTiles } from './todayModel';
import './today.css';

/**
 * RV2.4: the Today screen (design V['']): the briefing, the monthly net-cash target, the money-flow picture, KPI
 * tiles, the lenses and Needs-attention queue, the 12-week cash chart and the old-tab map. Every number comes from
 * the summary (RV2.1), the attention list (RV2.3) or the cash-today endpoint, which applies RV2.1's cash rule.
 * Nothing here sends a message or moves money. Ask Cory answers come in RV5.1.
 */
export interface TodayContext { summary: SummaryState; held: readonly SectionKey[]; apiEnabled: boolean }

function Briefing({ state }: { state: Load<{ items: AttentionItem[] }> }): React.ReactElement | null {
  if (state.status === 'off' || state.status === 'denied') return null;
  const hour = centralHour(new Date());
  if (state.status !== 'ready') {
    return (
      <section className="rev-hero" data-testid="rev-briefing">
        <div className="rev-flow-k">Briefing</div>
        <p className="mb-0">{state.status === 'loading' ? 'Loading' : 'The briefing is unavailable because the attention list did not load.'}</p>
      </section>
    );
  }
  const b = buildBriefing(state.data.items, hour);
  return (
    <section className="rev-hero" data-testid="rev-briefing">
      <div className="rev-flow-k">Briefing</div>
      <p className="rev-hero-lead" data-testid="rev-briefing-lead">{b.greeting} {b.lead}</p>
      {b.note && <p className="mb-2" data-testid="rev-briefing-note">{b.note}</p>}
      <p className="rev-hero-s mb-2">{b.footer}</p>
      {b.start && <Link to={b.start.href} className="btn btn-light btn-sm" data-testid="rev-briefing-start">Start here</Link>}
    </section>
  );
}

export function TodayView({ summary, held, apiEnabled }: TodayContext): React.ReactElement {
  const attention = useAttention(apiEnabled);
  const [cash, reloadCash] = useCashToday(apiEnabled && held.includes('revenue'));
  const hrefs = useMemo(() => ({
    traffic: screenHref('traffic', held), leads: screenHref('leads', held), pipeline: screenHref('pipelineForecast', held),
    enterprise: screenHref('enterprise', held), cash: screenHref('cash', held), cashSubscriptions: screenHref('cashSubscriptions', held),
    cashPayments: screenHref('cashPayments', held),
  }), [held]);
  const data = summary.status === 'ready' ? summary.data : null;
  const tiles = data ? kpiTiles(data, attention.status === 'ready' ? attention.data.items : null, hrefs) : [];
  return (
    <div className="rev-today" data-testid="rev-today">
      <div className="rev-today-row">
        <Briefing state={attention} />
        <TargetCard state={cash} reload={reloadCash} />
      </div>
      {data && <MoneyFlow summary={data} hrefs={hrefs} />}
      {summary.status === 'error' && <p className="rev-muted" data-testid="rev-summary-unavailable">The revenue numbers did not load. Each section still shows its own.</p>}
      {tiles.length > 0 && (
        <div className="rev-tiles" data-testid="rev-tiles">
          {tiles.map((t) => (
            <Link key={t.key} to={t.href} className={`rev-tile ${t.tone}`} data-testid={`rev-tile-${t.key}`}>
              <span className="rev-flow-k">{t.label}</span>
              <span className="rev-tile-v">{t.value}</span>
              <span className="rev-flow-s">{t.sub}</span>
            </Link>
          ))}
        </div>
      )}
      <AttentionQueue state={attention} held={held} />
      <CashWeeksChart state={cash} paymentsHref={hrefs.cashPayments} />
      <OldTabMap held={held} />
    </div>
  );
}

/** The route element: reads what the Revenue shell already loaded, so the summary is fetched once per page. */
export default function TodayPage(): React.ReactElement {
  return <TodayView {...useOutletContext<TodayContext>()} />;
}
