#!/usr/bin/env node
/**
 * Give the static government page (frontend/public/government/index.html) the same v6 header
 * and footer as the React site, from the React components themselves.
 *
 * WHY. /government/ is a standalone HTML file served beside the app, with its own copy of the
 * site chrome. Hand-kept copies drift (governmentHeaderParity.test.ts records how). So this
 * script renders PublicHeaderV2, PublicFooterV2 and EnterpriseSprite to static markup, exactly as
 * the app would at /government/, and splices that markup into the page. The parity test renders
 * the same components and requires the page to match them byte for byte.
 *
 * What it writes:
 *   1. index.html: the sprite + header between `v6-header` markers, the footer between
 *      `v6-footer` markers, and one <link> to the stylesheet below. Written with LF endings.
 *   2. ent6-chrome.css: Aleem's stylesheets (the committed, html.ent6-scoped copies in
 *      frontend/src/styles/enterpriseV6) re-scoped to the chrome only. Every rule is moved under
 *      `.ent6-chrome`, a `display: contents` wrapper around the header and around the footer, so
 *      his base rules (body, a, h2, the design tokens) style the chrome and never the rest of
 *      this page, which keeps its own design. Every selector gains the same one class of
 *      specificity, so his rules keep their order against each other.
 *   3. fonts/: the three Roboto files the stylesheet's @font-face rules point at.
 *   4. The theme boot (a one-line inline script that puts the saved or device theme on <html>
 *      before the first paint, so the chrome never flashes the wrong theme) and the
 *      <script defer> for ent6-behavior.js (theme switch, phone menu, Escape, the stuck bar),
 *      both in <head> between `v6-behavior` markers. ent6-behavior.js is hand written.
 *      While /government/ is not in V6_PORTED_ROUTES (its body is not ported yet), the boot
 *      instead locks the page light (data-ce-theme-lock) and the theme buttons render hidden.
 *
 * Live data (Proof counts, the catalog counts) is filled by the page's own menu script, from the
 * same feeds the React header reads. The markup written here is the no-data state.
 *
 * Usage: node scripts/enterpriseV6/buildGovChrome.js
 * Idempotent: a rerun replaces the marked blocks and rewrites the same bytes.
 */
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const FRONTEND = path.join(REPO, 'frontend');
const GOV_DIR = path.join(FRONTEND, 'public', 'government');
const PAGE = path.join(GOV_DIR, 'index.html');
const STYLES = path.join(FRONTEND, 'src', 'styles', 'enterpriseV6');
const CSS_FILES = ['tokens.css', 'components.css', 'site.css', 'boxModel.css', 'behavior.css'];
const fromFrontend = (m) => require(require.resolve(m, { paths: [path.join(FRONTEND, 'src')] }));

const postcss = fromFrontend('postcss');
const ts = fromFrontend('typescript');

/* ------------------------------------------------------------ render the React chrome */

/** Load .ts/.tsx through the TypeScript compiler (no type check), and ignore stylesheet imports. */
function registerTypeScript() {
  const compile = (module, filename) => {
    const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, esModuleInterop: true },
    });
    module._compile(out.outputText, filename);
  };
  require.extensions['.ts'] = compile;
  require.extensions['.tsx'] = compile;
  require.extensions['.css'] = () => undefined;
}

function renderChrome() {
  registerTypeScript();
  // React warns that useLayoutEffect (react-router's) does nothing on the server. True and harmless
  // for static markup; drop that one warning so real errors stay visible.
  const error = console.error;
  console.error = (msg, ...rest) => { if (!String(msg).includes('useLayoutEffect does nothing on the server')) error(msg, ...rest); };
  const React = fromFrontend('react');
  const { renderToStaticMarkup } = fromFrontend('react-dom/server');
  const { MemoryRouter } = fromFrontend('react-router-dom');
  const src = (p) => require(path.join(FRONTEND, 'src', 'components', 'publicV2', p)).default;
  const at = (el) => renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: ['/government/'] }, el));
  return {
    header: at(React.createElement(React.Fragment, null, React.createElement(src('chrome/EnterpriseSprite')), React.createElement(src('PublicHeaderV2')))),
    footer: at(React.createElement(src('PublicFooterV2'))),
  };
}

/* ------------------------------------------------------------ re-scope the stylesheets */

const CHROME = '.ent6-chrome';

/** Length of the compound selector at the start of `s` (stops at whitespace or a combinator). */
function compoundLength(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '[' || c === '(') depth += 1;
    else if (c === ']' || c === ')') depth -= 1;
    else if (depth === 0 && /[\s>+~]/.test(c)) return i;
  }
  return s.length;
}

/** One selector from the html.ent6-scoped sheets -> the same selector inside the chrome. */
function chromeSelector(sel) {
  const s = sel.trim();
  const WHERE = ':where(html.ent6)';
  if (s.startsWith(WHERE)) {
    const rest = s.slice(WHERE.length).trim();
    // Aleem's body rules (font, color, line-height) belong on the chrome root, which passes them down.
    if (/^body(?![\w-])/.test(rest)) return CHROME + rest.slice(4);
    // His :root property rules keep his weight in the v6 sheets (:where(html.ent6):root, scopeCss.js);
    // here, as before, they sit on the chrome under <html>.
    if (/^:root(?![\w-])/.test(rest)) return `html ${CHROME}${rest.slice(5)}`;
    return `${CHROME} ${rest}`;
  }
  if (s.startsWith('html.ent6')) {
    const tail = s.slice('html.ent6'.length);
    const n = compoundLength(tail);
    return `html${tail.slice(0, n)} ${CHROME}${tail.slice(n)}`;
  }
  throw new Error(`unscoped selector in the v6 sheets: ${s}`);
}

function inside(rule, names) {
  for (let p = rule.parent; p; p = p.parent) if (p.type === 'atrule' && names.test(p.name)) return true;
  return false;
}

function chromeCss() {
  const parts = CSS_FILES.map((f) => {
    const root = postcss.parse(fs.readFileSync(path.join(STYLES, f), 'utf8').replace(/\r\n/g, '\n'), { from: f });
    root.walkComments((c) => c.remove());
    root.walkRules((rule) => {
      if (inside(rule, /keyframes$|^font-face$/)) return;
      rule.selector = rule.selectors.map(chromeSelector).join(',\n');
    });
    return `/* from frontend/src/styles/enterpriseV6/${f} */\n${root.toString().trim()}\n`;
  });
  return [
    '/* GENERATED by scripts/enterpriseV6/buildGovChrome.js from the v6 stylesheets in frontend/src/styles/enterpriseV6.',
    '   Do not edit by hand; rerun the script. Every rule is scoped to the .ent6-chrome wrappers around this',
    '   page\'s header and footer, so it styles the site chrome and nothing else on the page. */',
    `${CHROME}, ${CHROME} .lp-page { display: contents; }`,
    ...parts,
  ].join('\n');
}

/* ------------------------------------------------------------ splice the page */

const mark = (name, body) => `<!-- ${name}: GENERATED by scripts/enterpriseV6/buildGovChrome.js from the React site chrome. Do not edit by hand. -->\n${body}\n<!-- /${name} -->`;
const STYLESHEET = '<link rel="stylesheet" href="/government/ent6-chrome.css">';
/* Same resolution as ent6-behavior.js and the React site (behavior/themeCore.ts): saved choice under
   Aleem's key, else the device setting. Storage blocked: the device setting. */
const THEME_BOOT = '<script>(function(){var t=null;try{t=localStorage.getItem("ce-theme")}catch(e){}'
  + 'if(t!=="dark"&&t!=="light"){try{t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}catch(e){t="light"}}'
  + 'document.documentElement.setAttribute("data-theme",t)})()</script>';
/* This page's BODY is not ported to v6 yet (WS3.3 ports it), and a V2 body is unreadable in dark.
   Until /government/ is in V6_PORTED_ROUTES (frontend/src/components/publicV2/behavior/
   v6PortedRoutes.ts, the same list the React site uses), the boot paints light whatever is saved,
   leaves the saved choice alone, and marks <html> data-ce-theme-lock="light" so ent6-behavior.js
   keeps it light and hides the theme buttons (the header markup already renders them hidden). */
const LIGHT_LOCK_BOOT = '<script>(function(){var h=document.documentElement;h.setAttribute("data-theme","light");'
  + 'h.setAttribute("data-ce-theme-lock","light")})()</script>';
const behaviorBlock = (ported) => `${ported ? THEME_BOOT : LIGHT_LOCK_BOOT}\n<script src="/government/ent6-behavior.js" defer></script>`;

/** Whether /government/ is on the ported list. Call after renderChrome() has registered TypeScript. */
function govPorted() {
  const { isV6Ported } = require(path.join(FRONTEND, 'src', 'components', 'publicV2', 'behavior', 'v6PortedRoutes.ts'));
  return isV6Ported('/government/');
}

function replaceBlock(html, name, legacy, body) {
  const marked = new RegExp(`<!-- ${name}: [\\s\\S]*?<!-- /${name} -->`);
  if (marked.test(html)) return html.replace(marked, () => mark(name, body));
  const m = html.match(legacy);
  if (!m) throw new Error(`cannot find the ${name} block in ${PAGE}`);
  return html.replace(legacy, () => mark(name, body));
}

function main() {
  const { header, footer } = renderChrome();
  let html = fs.readFileSync(PAGE, 'utf8').replace(/\r\n/g, '\n');
  html = replaceBlock(html, 'v6-header', /<header class="nav" id="nav">[\s\S]*?<\/header>/,
    `<div class="ent6-chrome"><div class="lp-page">${header}</div></div>`);
  html = replaceBlock(html, 'v6-footer', /<footer><div class="wrap">[\s\S]*?<\/footer>/,
    `<div class="ent6-chrome">${footer}</div>`);
  if (!html.includes(STYLESHEET)) html = html.replace('</head>', `${STYLESHEET}\n</head>`);
  if (!html.includes(STYLESHEET)) throw new Error('no </head> to link the stylesheet from');
  const BEHAVIOR = behaviorBlock(govPorted());
  const behaviorRe = /<!-- v6-behavior: [\s\S]*?<!-- \/v6-behavior -->/;
  if (behaviorRe.test(html)) html = html.replace(behaviorRe, () => mark('v6-behavior', BEHAVIOR));
  else html = html.replace(STYLESHEET, () => `${STYLESHEET}\n${mark('v6-behavior', BEHAVIOR)}`);
  if (!fs.existsSync(path.join(GOV_DIR, 'ent6-behavior.js'))) throw new Error('ent6-behavior.js is missing');
  fs.writeFileSync(PAGE, html);

  fs.writeFileSync(path.join(GOV_DIR, 'ent6-chrome.css'), chromeCss());
  fs.mkdirSync(path.join(GOV_DIR, 'fonts'), { recursive: true });
  for (const f of fs.readdirSync(path.join(STYLES, 'fonts'))) {
    fs.copyFileSync(path.join(STYLES, 'fonts', f), path.join(GOV_DIR, 'fonts', f));
  }
  console.log(`government page: header ${header.length} bytes, footer ${footer.length} bytes; ent6-chrome.css written`);
}

if (require.main === module) main();
module.exports = { chromeSelector, compoundLength };
