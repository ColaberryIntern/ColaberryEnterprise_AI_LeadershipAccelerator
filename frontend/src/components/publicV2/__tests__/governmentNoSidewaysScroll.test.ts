/**
 * governmentNoSidewaysScroll.test.ts -- /government/ scrolled sideways (Ali, 2026-11-16).
 *
 * Three causes, measured in a browser from 320 to 1,920px wide:
 *  - the industry-coverage table was forced to at least 820px (`min-width:820px`), so it
 *    overflowed into a scrollbar at every width (its natural width was 1,322px);
 *  - the static header kept its full nav down to 820px, pushing "Book a demo pilot" off
 *    the right edge between 820 and ~1,080px;
 *  - the hero grid's one column sized to its widest child (335px on a 320px screen).
 *
 * The browser check lives outside the repo; these hold the CSS that fixed each cause.
 */
import fs from 'fs';
import path from 'path';

const FILE = path.join(__dirname, '..', '..', '..', '..', 'public', 'government', 'index.html');
const html = fs.readFileSync(FILE, 'utf8');
const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
const rule = (sel: string): string => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`(?:^|[}\\n])\\s*${esc}\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';');
};

describe('/government/ never scrolls sideways', () => {
  it('the coverage table shares the page width instead of forcing a minimum', () => {
    expect(css).not.toMatch(/\.gv-mx table\{[^}]*min-width/);
    expect(rule('.gv-mx table')).toMatch(/table-layout:fixed/);
    expect(rule('.gv-mx')).not.toMatch(/overflow-x:auto/);
  });

  it('the coverage table turns into one card per service on a phone', () => {
    expect(css).toMatch(/@media \(max-width:760px\)\{[\s\S]*?\.gv-mx thead\{display:none\}/);
    /* the render marks empty cells so the phone layout can hide them */
    expect(html).toMatch(/' class="z"'/);
    expect(html).toMatch(/data-l="'\+c\+'"/);
  });

  /* Since WS1.2 the header is the v6 bar (ent6-chrome.css, generated from Aleem's sheets). It
     responds to its own width: below 1090px of bar the links leave for the menu button. */
  it('the header switches to the menu button before its links run out of room', () => {
    const chrome = fs.readFileSync(path.join(path.dirname(FILE), 'ent6-chrome.css'), 'utf8');
    expect(chrome).toMatch(/\.ent6-chrome \.b-nav \{[^}]*container: nav \/ inline-size;/);
    expect(chrome).toMatch(/@container nav \(max-width:1089px\)\{\.ent6-chrome \.b-nav__links,[\s\S]*?\{display:none\}[\s\S]*?\.ent6-chrome \.b-nav__menu\{display:inline-flex\}\}/);
  });

  it('the hero grid column can shrink below its widest child', () => {
    expect(css).toMatch(/\.gx\{grid-template-columns:minmax\(0,1fr\)\}/);
  });
});
