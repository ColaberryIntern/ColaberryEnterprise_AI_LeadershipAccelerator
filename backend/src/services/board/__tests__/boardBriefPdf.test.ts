/**
 * The Brief PDF must lay the page out at its full width (2026-12-03, Ali: the score has to be big at the top). Under 761px
 * the Brief page switches to its narrow layout, which hides the score gauge. Letter is 8.5in at 96px/in; Chromium lays the
 * printable width out at (paper - side margins) / scale.
 */
import { BRIEF_PDF_OPTIONS, BRIEF_LAYOUT_PX } from '../boardBriefPdf';

const MM = 96 / 25.4;
const layoutWidth = () => (8.5 * 96 - 2 * parseFloat(BRIEF_PDF_OPTIONS.margin.left) * MM) / BRIEF_PDF_OPTIONS.scale;

describe('Brief PDF layout', () => {
  it('lays the page out wide enough for the full Brief (score gauge in the top card)', () => {
    expect(BRIEF_PDF_OPTIONS.margin.left).toBe(BRIEF_PDF_OPTIONS.margin.right);
    expect(layoutWidth()).toBeGreaterThanOrEqual(BRIEF_LAYOUT_PX);
  });

  it('stays above the narrow breakpoint (760px) and keeps text readable (scale at least 0.6)', () => {
    expect(layoutWidth()).toBeGreaterThan(760);
    expect(BRIEF_PDF_OPTIONS.scale).toBeGreaterThanOrEqual(0.6);
    expect(BRIEF_PDF_OPTIONS.scale).toBeLessThanOrEqual(1);
  });

  it('is Letter with backgrounds, as the Brief button shows it', () => {
    expect(BRIEF_PDF_OPTIONS.format).toBe('Letter');
    expect(BRIEF_PDF_OPTIONS.printBackground).toBe(true);
  });
});
