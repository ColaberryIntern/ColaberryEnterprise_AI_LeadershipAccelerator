/**
 * Section backgrounds handed out in turn: a port of surfaces() in Aleem's tools/build.py.
 *
 * Inner pages share Home's section backgrounds. Each plain section takes the next surface in turn,
 * so no two neighbours match. A section keeps its own look if it is the hero, an island, already
 * has a surface class (lp-sf--none keeps it plain) or holds a sticky side column, which a clipped
 * background would break. A section that takes `berries` drops `b-section--alt`.
 *
 * Two forms, same rule and same order:
 *   surfaces(html)          the exact port, for markup held as a string (parity with build.py)
 *   surfaceClasses(list)    for JSX: give the sections of a page in order, get each one's className
 * Home is not passed through it (build.py skips index.html): Home's sections carry their own.
 */

export const SURFACES = ['dots', 'berries', 'grid', 'floor', 'rings'] as const;
export type Surface = typeof SURFACES[number];

/** build.py OWN_SURFACE, searched in a section's opening tag. */
const OWN_SURFACE = /lp-hero|lp-sf--|lp-island|data-theme=|id="(?:how|services|platform|proof|book|start)"/;
/** Markers of a sticky side column (or a wide table) anywhere inside the section. */
const STICKY_INSIDE = ['c-toc', 'c-filters', 'b-table-wrap'];
const OWN_IDS = new Set(['how', 'services', 'platform', 'proof', 'book', 'start']);

function withSurface(cls: string, surface: Surface): string {
  return `${surface === 'berries' ? cls.replace(' b-section--alt', '') : cls} lp-sf--${surface}`;
}

/** build.py surfaces(body), line for line. */
export function surfaces(body: string): string {
  const parts = body.split(/(?=<section class="b-section)/);
  let turn = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const m = part.match(/^<section class="(b-section[^"]*)"([^>]*)>/);
    if (!m || OWN_SURFACE.test(m[0]) || STICKY_INSIDE.some((s) => part.includes(s))) continue;
    const surface = SURFACES[turn % 5];
    parts[i] = `<section class="${withSurface(m[1], surface)}"${m[2]}>` + part.slice(m[0].length);
    turn += 1;
  }
  return parts.join('');
}

export interface SurfaceSection {
  /** The section's className as it would be written (must start with `b-section` to take a surface). */
  className: string;
  id?: string;
  /** The section carries a data-theme attribute (an island). */
  hasDataTheme?: boolean;
  /** The section holds a sticky side column or a wide table (c-toc, c-filters, b-table-wrap). */
  holdsStickyColumn?: boolean;
}

/** The same rule for JSX pages: returns each section's className, in the order given. */
export function surfaceClasses(sections: readonly SurfaceSection[]): string[] {
  let turn = 0;
  return sections.map((s) => {
    const own = !/^b-section/.test(s.className) || /lp-hero|lp-sf--|lp-island/.test(s.className)
      || !!s.hasDataTheme || (s.id !== undefined && OWN_IDS.has(s.id)) || !!s.holdsStickyColumn;
    if (own) return s.className;
    const surface = SURFACES[turn % 5];
    turn += 1;
    return withSurface(s.className, surface);
  });
}
