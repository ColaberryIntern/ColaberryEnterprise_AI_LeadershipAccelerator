import fs from 'fs';
import path from 'path';

/**
 * SC4.5 (rebase guard): the Release 2 branch was rebased over PR 5001 (/ali/qr) and both sides were kept in App.tsx and
 * aliCard.css. Nothing else fails if a later merge drops one side: each page renders on its own in its tests. These
 * checks pin that every /ali route is declared exactly once, with its page, and that each page's own rules are present.
 */
const APP = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'App.tsx'), 'utf8');
const CSS = fs.readFileSync(path.join(__dirname, '..', 'aliCard.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const ROUTES: Array<[string, string]> = [
  ['/ali/connect', 'ConnectCapturePage'],
  ['/ali/qr', 'AliQrPage'],
  ['/ali', 'AliCardPage'],
  ['/ali/b/:token', 'AliBlueprintPage'],
  ['/ali/p/:token', 'AliPersonalCardPage'],
];

function routeCount(routePath: string, page: string): number {
  const escaped = routePath.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return (APP.match(new RegExp(`<Route path="${escaped}" element={<${page} />} />`, 'g')) || []).length;
}

describe('App.tsx declares each /ali route once, with its page', () => {
  it.each(ROUTES)('%s renders %s exactly once', (routePath, page) => {
    expect(routeCount(routePath, page)).toBe(1);
  });

  it.each(ROUTES.map(([, page]) => page))('%s is imported lazily exactly once', (page) => {
    expect((APP.match(new RegExp(`const ${page} = React\\.lazy\\(`, 'g')) || []).length).toBe(1);
  });

  it('no other route claims an /ali path', () => {
    const aliPaths = Array.from(APP.matchAll(/<Route path="(\/ali[^"]*)"/g)).map((m) => m[1]).sort();
    expect(aliPaths).toEqual(ROUTES.map(([p]) => p).sort());
  });

  it('the matcher is not vacuous: a dropped route reads as zero', () => {
    expect(routeCount('/ali/qr', 'AliBlueprintPage')).toBe(0);
  });
});

describe('aliCard.css keeps both pages\' rules', () => {
  const has = (selector: string): boolean => new RegExp(`(^|[},])\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[{,]`, 'm').test(CSS);

  it.each([
    '.ali-card.ac-qrpage',
    '.ali-card .ac-qrmain',
    '.ali-card .ac-qrbox',
    '.ali-card .ac-qrline',
    '.ali-card .ac-qrurl',
  ])('the /ali/qr page rule %s is present', (selector) => {
    expect(has(selector)).toBe(true);
  });

  it.each([
    '.ali-card .ac-getbp',
    '.ali-card .ac-bplink',
    '.ali-card .ac-savednote',
  ])('the Get my AI Blueprint rule %s is present', (selector) => {
    expect(has(selector)).toBe(true);
  });

  it('the selector check is not vacuous', () => {
    expect(has('.ali-card .ac-not-a-rule')).toBe(false);
  });
});
