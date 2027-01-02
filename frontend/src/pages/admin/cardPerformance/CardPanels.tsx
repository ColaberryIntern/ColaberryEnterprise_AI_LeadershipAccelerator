import React from 'react';
import CostEditor from './CostEditor';
import { TONE_LABEL, type Tone } from './cardPerformanceFormat';
import type { BarRow, Cell, CloudWord, EventLine, KpiTile, PersonLine, SourceLine, ViewMode, VisitLine } from './cardPerformanceViewTypes';

/** A panel; in sample mode it gets the dashed orange border and a visible "Sample data" tag (a real element, not CSS content). */
export function Panel({ mode, title, children, className = '' }: { mode: ViewMode; title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`cperf-panel ${mode === 'sample' ? 'cperf-sample' : ''} ${className}`} aria-label={title}>
      {mode === 'sample' && <span className="cperf-sample-tag">Sample data</span>}
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** The tone word for screen readers; sighted readers get the number itself plus the printed thresholds. */
function ToneWord({ tone }: { tone: Tone }) {
  return tone === 'n' ? null : <span className="visually-hidden"> ({TONE_LABEL[tone]})</span>;
}

function ToneTd({ cell }: { cell: Cell }) {
  return <td className={`n ${cell.tone === 'n' ? '' : cell.tone}`}>{cell.text}<ToneWord tone={cell.tone} /></td>;
}

const ARROW: Record<string, string> = { up: '\u25B2 ', down: '\u25BC ' };

export function KpiGrid({ tiles, mode }: { tiles: KpiTile[]; mode: ViewMode }) {
  return (
    <div className="cperf-kgrid">
      {tiles.map((t) => (
        <div key={t.key} className={`cperf-k2 ${t.tone} ${mode === 'sample' ? 'cperf-sample' : ''}`} data-testid={`kpi-${t.key}`}>
          {mode === 'sample' && <span className="cperf-sample-tag">Sample data</span>}
          <div className="top">
            <span className="kl">{t.label}</span>
            <span className={`chg ${t.change.dir === 'up' ? 'up' : t.change.dir === 'down' ? 'dn' : 'flat'}`}>{ARROW[t.change.dir] ?? ''}{t.change.text}</span>
          </div>
          <div className="kv">{t.value}<ToneWord tone={t.tone} /></div>
          <ul>{t.subs.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

export function RulesLegend() {
  return (
    <div className="cperf-rules">
      <span><b style={{ background: '#3aa35a' }} />On target</span>
      <span><b style={{ background: '#e0a21b' }} />Watch</span>
      <span><b style={{ background: '#d0453a' }} />Act</span>
      <span>Lead rate 15% / 5% · Lead to customer 20% / 10% · ROI 3x / 1x</span>
    </div>
  );
}

export function Bars({ rows, color = '#17566D', empty }: { rows: BarRow[]; color?: string; empty: string }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (!rows.length || max === 0) return <p className="cperf-muted cperf-small">{empty}</p>;
  return (
    <>
      {rows.map((r) => (
        <div className="cperf-fr" key={`${r.label}-${r.muted ?? ''}`}>
          <span>{r.label}{r.muted && <span className="cperf-muted"> ({r.muted})</span>}</span>
          <span className="fb"><i style={{ width: `${((100 * r.value) / max).toFixed(1)}%`, background: color }} /></span>
          <b>{r.value}</b>
        </div>
      ))}
    </>
  );
}

const orNone = (text: string) => (text ? text : <span className="cperf-muted">none</span>);

function SourceTr({ s, onSetCost, total, packCols }: { s: SourceLine; onSetCost?: (id: string, cents: number) => Promise<void>; total?: boolean; packCols: boolean }) {
  return (
    <tr className={total ? 'tot' : undefined}>
      <td>{s.name}</td>
      {packCols && <><td>{total ? '' : orNone(s.pack)}</td><td>{total ? '' : orNone(s.partner)}</td></>}
      <td className="n">{s.visits}</td><td className="n">{s.leads}</td>
      <ToneTd cell={s.leadRate} /><ToneTd cell={s.toCustomer} /><td className="n">{s.revenue}</td>
      <td className={`n ${s.roi.tone === 'n' ? '' : s.roi.tone}`}>
        {s.id && onSetCost && s.roi.text === 'Add cost' ? null : <>{s.roi.text}<ToneWord tone={s.roi.tone} /></>}
        {s.id && onSetCost && <> <CostEditor sourceName={s.name} costCents={s.costCents} onSave={(c) => onSetCost(s.id as string, c)} /></>}
      </td>
    </tr>
  );
}

export function SourceTable({ rows, total, onSetCost }: { rows: SourceLine[]; total: SourceLine | null; onSetCost?: (id: string, cents: number) => Promise<void> }) {
  if (!rows.length) return <p className="cperf-muted cperf-small">No sources have visits in this window.</p>;
  // SP2.3: the Pack and Partner columns appear once any source lands on a pack or belongs to a partner.
  const packCols = rows.some((s) => s.pack || s.partner);
  return (
    <div className="cperf-scroll">
      <table className="cperf-f">
        <thead><tr><th>Source</th>{packCols && <><th>Pack</th><th>Partner</th></>}<th className="n">Visits</th><th className="n">Leads</th><th className="n">Lead rate</th><th className="n">To cust.</th><th className="n">Revenue</th><th className="n">ROI</th></tr></thead>
        <tbody>
          {rows.map((s) => <SourceTr key={s.id ?? s.name} s={s} onSetCost={onSetCost} packCols={packCols} />)}
          {total && <SourceTr s={total} total packCols={packCols} />}
        </tbody>
      </table>
    </div>
  );
}

export function EventTable({ rows }: { rows: EventLine[] }) {
  if (!rows.length) return <p className="cperf-muted cperf-small">No events or runs in this window. Add one from the card's capture page.</p>;
  return (
    <div className="cperf-scroll">
      <table className="cperf-f">
        <thead><tr><th>Event or run</th><th>Kind</th><th className="n">Visits</th><th className="n">Leads</th><th className="n">Cust.</th><th className="n">To cust.</th><th className="n">Revenue</th><th className="n">Cost</th><th className="n">ROI</th></tr></thead>
        <tbody>
          {rows.map((e) => (
            <tr key={`${e.name}-${e.when}`}>
              <td><b>{e.name}</b>{e.when && <><br /><span className="cperf-muted">{e.when}</span></>}</td>
              <td><span className={`cperf-kind ${e.kind === 'Run' ? 'run' : ''}`}>{e.kind}</span></td>
              <td className="n">{e.visits}</td><td className="n">{e.leads}</td><td className="n">{e.customers}</td>
              <ToneTd cell={e.toCustomer} /><td className="n">{e.revenue}</td><td className="n">{e.cost}</td><ToneTd cell={e.roi} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CLOUD_COLORS = ['#17566D', '#2b8fb8', '#0b1a26', '#4f9bbd'];

/** Word size 11 to 28px by count, as the preview draws it; every word also says its count for screen readers. */
export function IndustryCloud({ words }: { words: CloudWord[] }) {
  const max = Math.max(0, ...words.map((w) => w.count));
  if (!words.length || max === 0) return <p className="cperf-muted cperf-small">No industries yet. They come from what visitors tell the AI.</p>;
  return (
    <div className="cperf-cloud">
      {words.map((w, i) => (
        <span key={w.label} style={{ fontSize: `${Math.round(11 + (17 * w.count) / max)}px`, color: CLOUD_COLORS[i % 4] }}>
          {w.label}<span className="visually-hidden"> ({w.count})</span>
        </span>
      ))}
    </div>
  );
}

export function LeadsTable({ rows, mode }: { rows: PersonLine[]; mode: ViewMode }) {
  if (!rows.length) return <p className="cperf-muted cperf-small">No outside leads in this window.</p>;
  return (
    <div className="cperf-scroll">
      <table>
        <thead><tr><th>Who</th><th>Came from</th><th>Industry</th><th>Status</th><th><span className="visually-hidden">Data</span></th></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.key}>
              <td><b>{p.who}</b>{p.detail && <><br /><span className="cperf-muted">{p.detail}</span></>}</td>
              <td>{p.from}</td><td>{p.industry}</td><td>{p.status}</td>
              <td>{mode === 'sample' && <span className="cperf-pill smp">Sample</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function VisitsTable({ rows }: { rows: VisitLine[] }) {
  if (!rows.length) return <p className="cperf-muted cperf-small">No outside visits in this window.</p>;
  return (
    <div className="cperf-scroll">
      <table>
        <thead><tr><th>When (CT)</th><th>From</th><th>What they did</th></tr></thead>
        <tbody>{rows.map((v) => <tr key={v.key}><td>{v.when}</td><td>{v.from}</td><td>{v.actions}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
