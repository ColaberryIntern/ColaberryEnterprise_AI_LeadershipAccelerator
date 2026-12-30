#!/usr/bin/env node
/**
 * Scope Aleem's enterprise site v6 stylesheets to the public enterprise shell.
 *
 * Aleem's CSS (kit: colaberry-enterprise-site, src/css) is written for a static site, so it
 * styles :root, html, body, a, h1 and [data-theme] globally. In this app the same document
 * also renders /admin and /portal, which share variable names (--accent, --bg, ...) and the
 * html[data-theme] switch. Loaded raw, the redesign would repaint the admin.
 *
 * This converter rewrites every selector so it only matches while <html> carries the
 * `ent6` class (set by the public layout while it is mounted):
 *   - :root / html compounds          -> html.ent6 (+ the rest of the compound); a :root rule that
 *                                        sets a real property -> :where(html.ent6):root (his weight)
 *   - .sc-on / .sc-ready / .sc-smooth  -> html.ent6.sc-on... (classes his scripts set on <html>)
 *   - token-only rules on [data-theme] -> html.ent6[data-theme..] and html.ent6 [data-theme..]
 *   - everything else                  -> :where(html.ent6) <selector>
 * :where() adds zero specificity, so Aleem's rules cascade against each other exactly as
 * they did globally. @font-face, @keyframes, @page and ::view-transition stay as they are.
 *
 * Usage: node scripts/enterpriseV6/scopeCss.js <kit src/css dir> <out dir>
 * Deterministic: the same input always writes byte-identical output (safe to rerun).
 */
const fs = require('fs');
const path = require('path');
const postcss = require(require.resolve('postcss', { paths: [path.join(__dirname, '../../frontend')] }));
const parser = require(require.resolve('postcss-selector-parser', { paths: [path.join(__dirname, '../../frontend')] }));

const ROOT = 'html.ent6';
const WHERE = `:where(${ROOT})`;
/** Aleem's Roboto files under their own family name, so the app's Roboto is never replaced. */
const FONT = 'Roboto ent6';
const FILES = ['tokens.css', 'components.css', 'site.css', 'showcase.css'];

/**
 * Classes Aleem's scripts put on <html> itself (showcase head script and main.js): `.sc-on .lp-hero`
 * means "<html> has sc-on", so it must become html.ent6.sc-on, not `:where(html.ent6) .sc-on`
 * (a descendant, which never matches).
 */
const ROOT_STATE_CLASSES = new Set(['sc-on', 'sc-ready', 'sc-smooth']);

const isTokenOnly = (rule) => rule.nodes.every((n) => n.type !== 'decl' || n.prop.startsWith('--'));

function insideKeyframesOrPage(rule) {
  for (let p = rule.parent; p; p = p.parent) {
    if (p.type === 'atrule' && /keyframes$|^page$|^font-face$/.test(p.name)) return true;
  }
  return false;
}

/** Rewrite one selector string; may return several (comma-joined). */
function scopeSelector(sel, tokenOnly) {
  const s = sel.trim();
  if (s.startsWith('::view-transition')) return s;
  const ast = parser().astSync(s);
  const first = ast.nodes[0];
  const firstCompound = [];
  for (const n of first.nodes) { if (n.type === 'combinator') break; firstCompound.push(n); }
  const rootNode = firstCompound.find((n) => (n.type === 'pseudo' && n.value === ':root') || (n.type === 'tag' && n.value === 'html'));
  // A :root rule that sets a real property keeps HIS weight (0,1,0): `:where(html.ent6):root`.
  // Rewritten to html.ent6 it weighed (0,1,1) and beat his own later, equal-weight rules on <html>:
  // `:root{color-scheme:light}` outranked `[data-theme="dark"]{color-scheme:dark}`, so on every v6
  // page in dark the native radios and checkboxes drew light (found on /demo-pilot, WS2.7).
  // Token-only :root rules keep html.ent6: their extra weight is what keeps the app's own :root
  // tokens (same names) from repainting the v6 pages, and his [data-theme] token rules weigh
  // (0,2,1) above them, so their order is unchanged.
  if (rootNode && rootNode.type === 'pseudo' && !tokenOnly) return `${WHERE}${s}`;
  if (rootNode) {
    const rest = s.slice(rootNode.sourceIndex + rootNode.toString().trim().length);
    const before = s.slice(0, rootNode.sourceIndex);
    return `${before}${ROOT}${rest}`;
  }
  if (firstCompound.length > 0 && firstCompound[0].type === 'class' && ROOT_STATE_CLASSES.has(firstCompound[0].value)) {
    return `${ROOT}${s}`;
  }
  const startsWithTheme = firstCompound.length > 0 && firstCompound[0].type === 'attribute' && firstCompound[0].attribute === 'data-theme';
  if (startsWithTheme && tokenOnly) return `${ROOT}${s}, ${ROOT} ${s}`;
  // WS1.6: a rule that starts with [data-theme] must also match when <html> itself carries it
  // (the theme switch sets it there), e.g. `[data-theme="dark"] .b-program[data-theme="dark"]`
  // with the page dark and the card not inside any other dark island. The <html> form keeps his
  // weight exactly: :where(html.ent6) adds none and the [data-theme] it now sits on is his own.
  // Not for the bare `[data-theme]` (no value): on <html> its `overflow-wrap: anywhere` would be
  // inherited by every V2 page body still in the app. The v6 page root takes it instead
  // (styles/enterpriseV6/pageBase.css).
  if (startsWithTheme && firstCompound[0].value) return `${WHERE}${s}, ${WHERE} ${s}`;
  return `${WHERE} ${s}`;
}

/** Exact family names only: Roboto -> Roboto ent6, Roboto Fallback -> Roboto ent6 Fallback. */
function renameFamilies(v) {
  return v.replace(/^(["']?)Roboto( Fallback)?\1$/, (_m, _q, fb) => `"${FONT}${fb || ''}"`);
}

function scopeCss(css, from) {
  const root = postcss.parse(css, { from });
  // The repo bans en and em dashes in frontend/src; comments get a plain hyphen, a value keeps
  // its glyph through a CSS escape so nothing renders differently.
  root.walkComments((c) => { c.text = c.text.replace(/[\u2013\u2014]/g, '-'); });
  root.walkDecls((d) => {
    d.value = d.value.replace(/\u2014/g, '\\2014').replace(/\u2013/g, '\\2013')
      .replace(/url\((["']?)\.\.\/fonts\//g, 'url($1./fonts/');
  });
  // Things the html.ent6 prefix cannot contain, because they are global by nature:
  // 1. @font-face "Roboto" would replace the app's own Roboto (src/fonts/fonts.css) on every
  //    route, admin included. Aleem's files get their own family name, used only by the
  //    scoped tokens, with the app's Roboto as the fallback.
  root.walkAtRules('font-face', (at) => {
    at.walkDecls('font-family', (d) => { d.value = renameFamilies(d.value); });
  });
  root.walkDecls((d) => {
    if (d.parent && d.parent.type === 'atrule' && d.parent.name === 'font-face') return;
    if (/^(--font-[\w-]+|font-family|font)$/.test(d.prop)) d.value = d.value.replace(/"Roboto Fallback"/g, `"${FONT} Fallback"`).replace(/"Roboto"/g, `"${FONT}", "Roboto"`);
  });
  // 2. @view-transition and ::view-transition-*(root) animate every full page load of the
  //    whole origin. This app is a single-page app, so they would only ever fire when
  //    leaving for or arriving from /admin or /portal. Dropped.
  root.walkAtRules('view-transition', (at) => at.remove());
  // 3. @page sets print margins for every printed page of the origin (admin reports too).
  root.walkAtRules('page', (at) => at.remove());
  root.walkRules((rule) => { if (/::view-transition/.test(rule.selector)) rule.remove(); });
  root.walkRules((rule) => {
    if (insideKeyframesOrPage(rule)) return;
    const tokenOnly = isTokenOnly(rule);
    rule.selector = rule.selectors.map((sel) => scopeSelector(sel, tokenOnly)).join(',\n');
  });
  return root.toString();
}

function main() {
  const [inDir, outDir] = process.argv.slice(2);
  if (!inDir || !outDir) { console.error('usage: scopeCss.js <kit src/css dir> <out dir>'); process.exit(2); }
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of FILES) {
    const src = path.join(inDir, f);
    if (!fs.existsSync(src)) { console.error(`missing ${src}`); process.exit(1); }
    const header = `/* GENERATED by scripts/enterpriseV6/scopeCss.js from Aleem's kit src/css/${f}. Do not edit by hand; rerun the script. */\n`;
    const out = header + scopeCss(fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n'), src);
    fs.writeFileSync(path.join(outDir, f), out);
    console.log(`${f}: ${out.length} bytes`);
  }
}

if (require.main === module) main();
module.exports = { scopeCss, scopeSelector, FONT };
