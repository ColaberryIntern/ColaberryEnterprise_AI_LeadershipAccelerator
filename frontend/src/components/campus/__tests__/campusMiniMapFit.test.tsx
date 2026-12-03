/**
 * Ali, 2026-12-03: "The campus map does not match the buildings. We added more but didn't update the map."
 * The side mini map drew every building through a fixed crop, so the ones near the edges fell off it while the list under it
 * named them all. These tests hold the map to the list: for every audience, every building the list shows is drawn, and
 * every one of them sits wholly inside the visible frame.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import CampusMiniMap, { sideViewBox, SIDE_PAD } from '../CampusMiniMap';
import { buildingsFor, type CampusAudience } from '../campusMap';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AUDIENCES: CampusAudience[] = ['member', 'explorer', 'business', 'staff'];

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('the side mini map fits every building (Ali 2026-12-03)', () => {
  it.each(AUDIENCES)('%s: every building block lies inside the frame, with room for its icon', (audience) => {
    const blocks = buildingsFor(audience).filter((b) => b.kind !== 'gate');
    const vb = sideViewBox(blocks);
    for (const b of blocks) {
      expect(b.pos.x - b.pos.w / 2).toBeGreaterThanOrEqual(vb.x);
      expect(b.pos.x + b.pos.w / 2).toBeLessThanOrEqual(vb.x + vb.w);
      expect(b.pos.y - b.pos.h).toBeGreaterThanOrEqual(vb.y);
      expect(b.pos.y + 34).toBeLessThanOrEqual(vb.y + vb.h); // the icon drawn under the block
    }
  });

  it('the frame is tight: each edge is exactly the outermost block plus the padding (no fixed crop)', () => {
    const blocks = buildingsFor('staff').filter((b) => b.kind !== 'gate');
    const vb = sideViewBox(blocks);
    expect(vb.x).toBe(Math.min(...blocks.map((b) => b.pos.x - b.pos.w / 2)) - SIDE_PAD);
    expect(vb.x + vb.w).toBe(Math.max(...blocks.map((b) => b.pos.x + b.pos.w / 2)) + SIDE_PAD);
  });

  it('a building added far out is still in the frame', () => {
    const blocks = [...buildingsFor('member'), { pos: { x: 1300, y: 900, w: 100, h: 60 } }];
    const vb = sideViewBox(blocks);
    expect(vb.x + vb.w).toBeGreaterThanOrEqual(1350);
    expect(vb.y + vb.h).toBeGreaterThanOrEqual(900);
  });

  it.each(AUDIENCES)('%s: draws one block per listed building, fitted (meet, not slice), with the frame as its shape', (audience) => {
    const buildings = buildingsFor(audience);
    act(() => { root.render(<CampusMiniMap variant="side" buildings={buildings} here="commons" />); });
    const svg = container.querySelector('[data-testid="cm-mini-side"]') as SVGSVGElement;
    const drawn = Array.from(svg.querySelectorAll('.cm-mini-b')).map((g) => g.getAttribute('data-building'));
    expect(drawn.sort()).toEqual(buildings.filter((b) => b.kind !== 'gate').map((b) => b.id).sort());
    expect(svg.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
    const vb = sideViewBox(buildings.filter((b) => b.kind !== 'gate'));
    expect(svg.getAttribute('viewBox')).toBe(`${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  });
});
