import React from 'react';
import { dualAxisLayout } from './dualAxis';
import type { ChartData } from './cardPerformanceViewTypes';

interface Props {
  data: ChartData;
  barName: string;
  lineName: string;
  height?: number;
  /** One sentence for screen readers; the legend under the chart is always visible, never hover-only. */
  summary: string;
}

/** Bars (left axis, blue) and a line (right axis, orange) on one time line; the viewBox scales it to the panel's width. */
export default function DualAxisChart({ data, barName, lineName, height = 170, summary }: Props) {
  const g = dualAxisLayout({ labels: data.labels, bars: data.bars, line: data.line, lineMax: data.lineMax, height });
  return (
    <>
      <svg viewBox={`0 0 ${g.width} ${g.height}`} width="100%" role="img" aria-label={summary} className="cperf-chart">
        {g.gridY.map((y) => <line key={`g${y}`} x1={g.plot.left} x2={g.plot.right} y1={y} y2={y} stroke="#eef1f4" />)}
        {g.leftTicks.map((t) => <text key={`l${t.y}`} x={g.plot.left - 5} y={t.y} fontSize="9" textAnchor="end" fill="#17566D">{t.text}</text>)}
        {g.rightTicks.map((t) => <text key={`r${t.y}`} x={g.plot.right + 5} y={t.y} fontSize="9" fill="#c26a00">{t.text}</text>)}
        {g.bars.map((b, i) => <rect key={`b${i}`} x={b.x} y={b.y} width={b.width} height={b.height} rx="2" fill="#7fb6cf" />)}
        {g.labels.map((l, i) => <text key={`x${i}`} x={l.x} y={g.labelY} fontSize="9" textAnchor="middle" fill="#4a5d6b">{l.text}</text>)}
        {g.segments.map((seg, i) => (
          <polyline key={`s${i}`} fill="none" stroke="#e07b00" strokeWidth="2.2" points={seg.map((p) => `${p.x},${p.y}`).join(' ')} />
        ))}
        {g.points.map((p, i) => <circle key={`p${i}`} cx={p.x} cy={p.y} r="2.6" fill="#e07b00" />)}
      </svg>
      <div className="cperf-legend2">
        <span><i style={{ background: '#7fb6cf' }} />{barName} (left axis)</span>
        <span><i style={{ background: '#e07b00', height: 3 }} />{lineName} (right axis)</span>
      </div>
    </>
  );
}
