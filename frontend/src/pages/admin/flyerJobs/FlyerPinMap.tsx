import React from 'react';
import type { Box } from '../../../services/flyerJobApi';
import { layoutPins, type Pin } from './pinLayout';

/**
 * Pin view of the verified drops (FJ1). A plain SVG: no map tiles, no maps service, no address lookup (Ali: "pins
 * only"). Each pin is a plain link to that point on openstreetmap.org, opened in a new tab.
 */
export default function FlyerPinMap({ pins, box }: { pins: Pin[]; box: Box }): React.ReactElement {
  const layout = layoutPins(pins, box);
  const scaleKm = layout.kmPerPx * 120 >= 1 ? Math.round(layout.kmPerPx * 120) : Math.round(layout.kmPerPx * 120 * 10) / 10;
  const scalePx = scaleKm / layout.kmPerPx;
  return (
    <figure className="fjm-map">
      <svg viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label={`${layout.pins.length} verified drops`}>
        <rect x="0" y="0" width={layout.width} height={layout.height} className="fjm-bg" />
        {layout.pins.length === 0 && <text x={layout.width / 2} y={layout.height / 2} textAnchor="middle" className="fjm-empty">No verified drops yet</text>}
        {layout.pins.map((p) => (
          <a key={p.id} href={p.osm} target="_blank" rel="noopener noreferrer">
            <title>{`${p.label}: ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`}</title>
            <circle cx={p.x} cy={p.y} r="9" className="fjm-pin" />
            <text x={p.x} y={p.y + 4} textAnchor="middle" className="fjm-pin-label">{p.label}</text>
          </a>
        ))}
        <g transform={`translate(12 ${layout.height - 14})`}>
          <line x1="0" y1="0" x2={scalePx} y2="0" className="fjm-scale" />
          <text x={scalePx + 6} y="4" className="fjm-scale-label">{scaleKm} km</text>
        </g>
      </svg>
      <figcaption>Verified drops only. Click a pin to open that spot on OpenStreetMap.</figcaption>
    </figure>
  );
}
