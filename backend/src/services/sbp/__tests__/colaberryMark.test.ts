/**
 * colaberryMark - the mark a generated page carries, and the guard that keeps it honest.
 *
 * The first suite is the DRIFT GUARD and the reason this module is allowed to duplicate geometry
 * at all: it reads `frontend/src/components/publicV2/EnterpriseLockup.tsx` off disk and asserts
 * every shape in `ENTERPRISE_MARK_SHAPES` appears in it. Change one copy and this names the other.
 *
 * The second suite is the defect of 2026-12-12: a product demo that shipped an invented arc glyph
 * beside the Colaberry name, because the brief named a wordmark it did not supply.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  ENTERPRISE_ACCENT,
  ENTERPRISE_ACCENT_DARK,
  ENTERPRISE_LOCKUP_CSS,
  ENTERPRISE_LOCKUP_HTML,
  ENTERPRISE_MARK_SHAPES,
  ENTERPRISE_MARK_SIGNATURE,
  ENTERPRISE_MARK_SVG,
  pageCarriesEnterpriseMark,
} from '../colaberryMark';

/* backend/src/services/sbp/__tests__ -> five levels up is the repository root. */
const LOCKUP_TSX = path.join(
  __dirname, '..', '..', '..', '..', '..',
  'frontend', 'src', 'components', 'publicV2', 'EnterpriseLockup.tsx',
);

describe('the mark does not drift from the React lockup', () => {
  it('finds the component it is pinned to', () => {
    // Asserted separately so a MOVED file reads as "the pin is broken" rather than as a geometry
    // mismatch. A silently-missing file would otherwise make every assertion below vacuous.
    expect(fs.existsSync(LOCKUP_TSX)).toBe(true);
  });

  it.each(ENTERPRISE_MARK_SHAPES.map((s) => [s]))('EnterpriseLockup.tsx still draws %s', (shape) => {
    const tsx = fs.readFileSync(LOCKUP_TSX, 'utf8');
    expect(tsx).toContain(shape);
  });

  it('pins the signature to a shape the component actually has', () => {
    const tsx = fs.readFileSync(LOCKUP_TSX, 'utf8');
    expect(ENTERPRISE_MARK_SHAPES).toContain(ENTERPRISE_MARK_SIGNATURE);
    expect(tsx).toContain(ENTERPRISE_MARK_SIGNATURE);
  });

  it('uses the berry blue the design system names, on both grounds', () => {
    expect(ENTERPRISE_ACCENT).toBe('#2E6A86');
    expect(ENTERPRISE_ACCENT_DARK).toBe('#6F9DB6');
    // The training red and its leaf green are the career school's wordmark and are wrong here.
    expect(ENTERPRISE_LOCKUP_CSS).not.toMatch(/#FB2832|#77BB4A/i);
  });
});

describe('the lockup is usable in a page with nothing else to load', () => {
  it('is one self-contained svg, with no external reference', () => {
    expect(ENTERPRISE_MARK_SVG).toContain('<svg');
    expect(ENTERPRISE_MARK_SVG).toContain('</svg>');
    // No <img>, no url(), no href: the product demo contract refuses all three, and a mark that
    // needed one would make following the brief and passing the contract mutually exclusive.
    expect(ENTERPRISE_MARK_SVG).not.toMatch(/<img|url\(|href=/i);
    expect(ENTERPRISE_LOCKUP_CSS).not.toMatch(/url\(|@import/i);
  });

  it('takes its color from currentColor, so one copy serves light and dark ground', () => {
    const fills = ENTERPRISE_MARK_SVG.match(/(fill|stroke)="([^"]*)"/g) ?? [];
    expect(fills.length).toBeGreaterThan(0);
    for (const f of fills) expect(f).toMatch(/currentColor|none/);
  });

  it('carries the word and the ENTERPRISE tag, not the mark alone', () => {
    expect(ENTERPRISE_LOCKUP_HTML).toContain('Colaberry');
    expect(ENTERPRISE_LOCKUP_HTML).toContain('Enterprise');
    expect(ENTERPRISE_LOCKUP_HTML).toContain(ENTERPRISE_MARK_SIGNATURE);
  });

  it('holds the design system lockup rules it tells the runner about', () => {
    expect(ENTERPRISE_LOCKUP_CSS).toContain('min-width:120px');
  });
});

describe('pageCarriesEnterpriseMark', () => {
  it('accepts a page that pasted the lockup in', () => {
    expect(pageCarriesEnterpriseMark(`<header>${ENTERPRISE_LOCKUP_HTML}</header>`)).toBe(true);
  });

  it('accepts the lockup after an HTML formatter has rewritten it', () => {
    // The real risk to a whole-string check: attribute order, quoting and whitespace all change
    // when anything touches the markup, while path data survives untouched. This is why the gate
    // is the signature and not `includes(ENTERPRISE_MARK_SVG)`.
    const reformatted = ENTERPRISE_MARK_SVG
      .replace('<svg ', '<svg\n  ')
      .replace(/fill="currentColor"\/>/g, 'fill="currentColor" ></circle>');
    expect(pageCarriesEnterpriseMark(reformatted)).toBe(true);
  });

  it('REJECTS the invented glyph that shipped on 2026-12-12', () => {
    // Verbatim from the enterprise test client's product demo. It is a plausible mark beside the
    // right words, which is exactly why no reviewer caught it and a machine has to.
    const shipped = '<div class="brand" aria-label="Colaberry Enterprise">'
      + '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.3"'
      + ' d="M20 6.5a9 9 0 1 0 0 11M16 12h6"/></svg>'
      + '<span>Colaberry <em>Enterprise</em></span></div>';
    expect(pageCarriesEnterpriseMark(shipped)).toBe(false);
  });

  it('REJECTS a page that names us in text but draws no mark', () => {
    expect(pageCarriesEnterpriseMark('<header><span>Colaberry Enterprise</span></header>')).toBe(false);
  });

  it('REJECTS the mark with its geometry altered', () => {
    const nudged = ENTERPRISE_MARK_SVG.replace('M36 55', 'M36 56');
    expect(pageCarriesEnterpriseMark(nudged)).toBe(false);
  });

  it('does not forbid the page drawing its own charts and icons', () => {
    const withCharts = `${ENTERPRISE_LOCKUP_HTML}<svg><rect width="10" height="4"/></svg>`;
    expect(pageCarriesEnterpriseMark(withCharts)).toBe(true);
  });
});
