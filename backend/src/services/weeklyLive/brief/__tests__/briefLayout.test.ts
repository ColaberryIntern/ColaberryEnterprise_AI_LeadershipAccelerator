import { classTimes, promotionSlots } from '../briefCalendar';
import { bigWordSize, renderBrief, type BriefFacts } from '../briefRender';
import { PDF_OPTIONS } from '../briefSend';
import { lintField } from '../../contentLint';
import { sampleCopy } from './sampleCopy';

/**
 * WL9.5: the brief fixes from the Ep 3 hand rebuild. The class title on every thumbnail, the accent never
 * red on red, text sized to its frame, a font the server has, the phone layout, the PDF scale, and the
 * same-night video line. The 390px and PDF layouts are measured in a real browser by
 * tests/systemV2/weeklyLiveBrief.e2e.js.
 */
const FACTS: BriefFacts = {
  title: 'Stop Doing It Nightly', airLabel: 'Mon, Dec 7, 2026', times: classTimes('2026-12-07'), episodeLabel: 'Week 8', zoomLink: 'https://colaberry.zoom.us/j/8563379136',
  nextLabel: 'Monday, December 14', siteUrl: 'https://site.test', slots: promotionSlots('2026-12-01', '2026-12-07'), generatedFor: 'December 7, 2026',
};
const frames = (html: string) => html.split('<div class="frame"').slice(1).map((s) => s.split('<div class="body">')[0]);

describe('brief thumbnails', () => {
  const c = sampleCopy(); c.eventName = 'Your Reports Run Themselves';
  const html = renderBrief(c, FACTS);

  it('every thumbnail names the class, and the hook line moves to the card', () => {
    const f = frames(html);
    expect(f).toHaveLength(4);
    for (const x of f) expect(x).toContain('<div class="title">Your Reports Run Themselves</div>');
    for (const t of c.thumbnails) expect(html).toContain(`Hook line: ${t.line.replace(/"/g, '&quot;')}`);
  });

  it('the accent is white on red in every theme, so the clock theme has no red on red', () => {
    expect(html).toMatch(/\.hl\{background:#e3202b;color:#fff;/);
    const clock = frames(html)[1];
    expect(clock).toMatch(/class="big" style="font-size:[\d.]+cqw;color:#ff3b30"/);
  });

  it('thumbnail text is sized to its frame, not in px', () => {
    for (const x of frames(html)) expect(x).not.toMatch(/font-size:\d+px/);
    expect(html).toMatch(/\.frame\{[^}]*container-type:inline-size/);
    expect(html).toMatch(/\.frame \.title\{[^}]*font-size:3\.6cqw/);
  });

  it('a long big word shrinks to fit; a short one keeps the theme size', () => {
    expect(bigWordSize(11, 'NIGHT', 'SHIFT')).toBe(11);
    expect(bigWordSize(11, 'AUTOMATIONSWORK!', '')).toBe(4.2); // 16 letters: 55 / (0.8 * 16), measured in tests/systemV2/weeklyLiveBrief.e2e.js
    expect(bigWordSize(8.5, 'Let it run', 'without you')).toBe(8.5); // the event theme: 7 letters fits at full size
    expect(0.8 * 16 * bigWordSize(11, 'AUTOMATIONSWORK!')).toBeLessThanOrEqual(58);
  });
});

describe('brief page', () => {
  const html = renderBrief(sampleCopy(), FACTS);

  it('names a font the production renderer has (Liberation Sans, metric twin of Arial), not system-ui', () => {
    expect(html).not.toContain('system-ui');
    expect(html).toContain('Arial,"Liberation Sans"');
  });

  it('has a phone layout: one thumbnail column, two-column grids', () => {
    expect(html).toMatch(/@media \(max-width:640px\)\{[^@]*\.thumbs\{grid-template-columns:minmax\(0,1fr\)\}/);
    expect(html).toMatch(/@media \(max-width:640px\)\{[^@]*\.glance,\.stills,\.week\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/);
  });

  it('the live day says Piyush gets the video the same night (WL9.4), never the next day', () => {
    expect(html).toContain('Piyush gets the video the same night.');
    expect(html).not.toMatch(/next day/i);
  });

  it('passes the Weekly Live content lint as written to Jackie', () => {
    const text = html.replace(/<style>[\s\S]*?<\/style>/, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
    expect(lintField({ path: 'brief', kind: 'post', text })).toEqual([]);
  });
});

describe('brief PDF', () => {
  it('prints Letter at a scale that lays the page out at its screen width', () => {
    expect(PDF_OPTIONS).toMatchObject({ format: 'Letter', printBackground: true, scale: 0.7 });
    const contentPx = 8.5 * 96 - 2 * (8 / 25.4) * 96; // Letter minus the 8mm side margins
    expect(contentPx / PDF_OPTIONS.scale).toBeGreaterThanOrEqual(1040 + 32); // .wrap max width plus its padding
  });
});
