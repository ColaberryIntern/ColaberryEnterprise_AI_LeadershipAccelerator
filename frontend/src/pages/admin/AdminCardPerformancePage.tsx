import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CARD_PERFORMANCE_DAYS, getCardPerformance, setSourceCost, type CardPerformance, type CardPerformanceDays,
} from '../../services/cardPerformanceApi';
import { Bars, EventTable, IndustryCloud, KpiGrid, LeadsTable, Panel, RulesLegend, SourceTable, VisitsTable } from './cardPerformance/CardPanels';
import { CannotTellPanel, TodayPanel } from './cardPerformance/CardNotes';
import { PackTable, PartnerTable } from './cardPerformance/PackPanels';
import DualAxisChart from './cardPerformance/DualAxisChart';
import { centralTime } from './cardPerformance/cardPerformanceFormat';
import { SAMPLE_VIEW } from './cardPerformance/cardPerformanceSample';
import { toCardView } from './cardPerformance/cardPerformanceView';
import type { ViewMode } from './cardPerformance/cardPerformanceViewTypes';
import './cardPerformance/cardPerformance.css';

/**
 * Card performance (/admin/card-performance): how Ali's /ali business card performs, built to match the approved
 * preview. With no outside visits yet (and no source filter) it opens on the sample preview, every panel tagged
 * Sample; a toggle switches between sample and real. A view is entirely one or the other (see cardPerformanceViewTypes).
 */
const parseDays = (raw: string | null): CardPerformanceDays =>
  (CARD_PERFORMANCE_DAYS as readonly number[]).includes(Number(raw)) ? (Number(raw) as CardPerformanceDays) : 30;

function errorMessage(err: unknown): string {
  const res = (err as { response?: { status?: number; data?: { error_class?: string } } }).response;
  if (res?.status === 401) return 'Sign in again to see card performance.';
  if (res?.status === 403) return 'Your account does not have access to Synapse Connect.';
  if (res?.status === 400 && res.data?.error_class === 'UnknownSource') return 'That source does not exist. Pick another one.';
  return 'Could not load card performance. Try again.';
}

export default function AdminCardPerformancePage() {
  const [params, setParams] = useSearchParams();
  const days = parseDays(params.get('days'));
  const source = params.get('source') || null;
  const [report, setReport] = useState<CardPerformance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<ViewMode | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setReport(await getCardPerformance(days, source));
    } catch (err) {
      setReport(null);
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [days, source]);

  useEffect(() => { load(); }, [load]);

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const noLiveVisits = report !== null && report.kpis.visits === 0 && !source;
  const mode: ViewMode = choice ?? (noLiveVisits ? 'sample' : 'real');
  const view = useMemo(() => (mode === 'sample' || !report ? SAMPLE_VIEW : toCardView(report)), [mode, report]);
  const sourceName = source ? report?.source_options.find((o) => o.slug === source)?.name ?? source : null;

  const saveCost = async (id: string, cents: number) => {
    await setSourceCost(id, cents);
    await load();
  };

  return (
    <div className="cperf">
      <header className="cperf-head">
        <div>
          <div className="eyebrow">Ali&apos;s card · {sourceName ? `${sourceName} · ` : ''}last {days} days vs the {days} before</div>
          <h1>How the card is performing</h1>
        </div>
        <div className="gen">{mode === 'sample' ? 'Preview with sample data' : report ? `Updated ${centralTime(report.generated_at)} CT` : ''}</div>
        <Link className="gen" to="/admin/card-performance/packs">Solution packs</Link>
      </header>

      <div className="cperf-controls">
        <div className="btn-group btn-group-sm" role="group" aria-label="Time window">
          {CARD_PERFORMANCE_DAYS.map((d) => (
            <button key={d} type="button" className={`btn ${d === days ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={d === days}
              onClick={() => setParam('days', d === 30 ? null : String(d))}>{d} days</button>
          ))}
        </div>
        <label className="cperf-select">
          <span>Source</span>
          <select className="form-select form-select-sm" value={source ?? ''} onChange={(e) => setParam('source', e.target.value || null)}
            disabled={!report && !source}>
            <option value="">All sources</option>
            {(report?.source_options ?? []).map((o) => <option key={o.slug} value={o.slug}>{o.name}</option>)}
          </select>
        </label>
        <div className="btn-group btn-group-sm" role="group" aria-label="Data shown">
          <button type="button" className={`btn ${mode === 'real' ? 'btn-dark' : 'btn-outline-dark'}`} aria-pressed={mode === 'real'}
            onClick={() => setChoice('real')} disabled={!report}>Real numbers</button>
          <button type="button" className={`btn ${mode === 'sample' ? 'btn-dark' : 'btn-outline-dark'}`} aria-pressed={mode === 'sample'}
            onClick={() => setChoice('sample')}>Sample preview</button>
        </div>
      </div>

      {loading && <p className="cperf-muted" role="status">Loading card performance...</p>}
      {error && (
        <div className="alert alert-danger d-flex justify-content-between align-items-center" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={load}>Try again</button>
        </div>
      )}

      {!loading && (report || choice === 'sample') && (
        <>
          {mode === 'sample' && (
            <div className="cperf-banner" role="note">
              {noLiveVisits
                ? <><b>No outside scans yet.</b> This preview shows how the page will look; every number below is sample data.</>
                : <><b>Sample preview.</b> Every number below is sample data. Switch to Real numbers for live data.</>}
            </div>
          )}
          <div className="cperf-takeaway">{view.takeaway}</div>
          <KpiGrid tiles={view.kpis} mode={mode} />
          <RulesLegend />
          <Panel mode={mode} title="Visits and lead rate, day by day">
            <DualAxisChart data={view.daily} barName="Visits" lineName="Lead rate %" summary="Visits per day as bars on the left axis, lead rate per day as a line on the right axis." />
            <p className="cperf-muted cperf-small">{view.dailyNote}</p>
          </Panel>
          <div className="cperf-two">
            <Panel mode={mode} title="From scan to customer"><Bars rows={view.funnel} empty="No outside visits in this window." /></Panel>
            <Panel mode={mode} title="By source">
              <SourceTable rows={view.sources} total={view.total} onSetCost={mode === 'real' ? saveCost : undefined} />
              <p className="cperf-muted cperf-small">Events show &quot;n/a&quot; lead rate: people you scan count as leads without a card visit.</p>
            </Panel>
          </div>

          <Panel mode={mode} title="By pack">
            <PackTable rows={view.packs} />
            <p className="cperf-muted cperf-small">A pack counts scans of its own codes plus card visits that opened it, so a card visit can show here and under its source.</p>
          </Panel>
          <Panel mode={mode} title="By partner">
            <PartnerTable rows={view.partners} />
            <p className="cperf-muted cperf-small">{view.commissionNote}</p>
          </Panel>

          <header className="cperf-head cperf-head2">
            <div><div className="eyebrow">Ali&apos;s card · what is working</div><h1>Events, runs and the people behind them</h1></div>
          </header>
          <Panel mode={mode} title="Events and runs"><EventTable rows={view.events} /></Panel>
          {view.events.length > 0 && (
            <Panel mode={mode} title="Leads vs. how many became customers, by event or run">
              <DualAxisChart data={view.eventChart} barName="Leads" lineName="Lead to customer %" height={118} summary="Leads per event or run as bars on the left axis, lead to customer rate as a line on the right axis." />
            </Panel>
          )}
          <div className="cperf-two">
            <Panel mode={mode} title="Industries of the people you meet"><IndustryCloud words={view.industries} /></Panel>
            <Panel mode={mode} title="AI ideas the card proposed most"><Bars rows={view.ideas} color="#2b8fb8" empty="No AI ideas shown yet." /></Panel>
          </div>
          <Panel mode={mode} title="Latest leads"><LeadsTable rows={view.people} mode={mode} /></Panel>
          <div className="cperf-two">
            <Panel mode={mode} title="What people do on the card"><Bars rows={view.actions} color="#2b8fb8" empty="No taps recorded yet." /></Panel>
            <Panel mode={mode} title="Latest visits with activity"><VisitsTable rows={view.visits} /></Panel>
          </div>
          {report && <TodayPanel report={report} />}
          <CannotTellPanel report={report} />
          {mode === 'sample' && <p className="cperf-foot">Sample preview. Names, companies, events and numbers in dashed boxes are invented for illustration.</p>}
        </>
      )}
    </div>
  );
}
