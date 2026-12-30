/**
 * The non-React halves of the behavior layer (WS1.3):
 *   - the boot script in public/index.html (shared with the admin): a no-op off public paths
 *   - the forced-colors rules (styles/enterpriseV6/behavior.css)
 *   - /government/: ent6-behavior.js gives the static page's chrome the same theme switch,
 *     phone menu, Escape and stuck bar, without breaking the page's own scripts
 */
import fs from 'fs';
import path from 'path';
import postcss from 'postcss';
import { isV6Ported } from '../behavior/v6PortedRoutes';

const FRONTEND = path.join(__dirname, '..', '..', '..', '..');
const read = (p: string) => fs.readFileSync(path.join(FRONTEND, p), 'utf8');
const html = document.documentElement;

function bootScript(): string {
  const page = read('public/index.html');
  const m = page.match(/<script>(try\{if\(!\/\^\\\/\(admin[\s\S]*?)<\/script>/);
  if (!m) throw new Error('boot script not found in public/index.html');
  return m[1];
}

/** The boot script with a test list of ported routes in place of V6_PORTED_ROUTES's copy. */
function bootWith(routes: readonly string[]): string {
  return bootScript().replace(/var R=\[[^\]]*\];/, () => `var R=${JSON.stringify(routes)};`);
}

function runAt(pathname: string, code: string): void {
  window.history.replaceState(null, '', pathname);
  // eslint-disable-next-line no-new-func
  new Function(code)();
}

describe('public/index.html boot script', () => {
  beforeEach(() => {
    localStorage.clear();
    html.removeAttribute('data-ce-boot');
    html.removeAttribute('data-theme');
    (window as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: false });
  });

  // Dark is painted only on pages ported to v6 (themeV6Gate.test.tsx), so these mark the
  // test pages as ported with bootWith().
  it('marks a ported public page dark when dark is saved, and never sets data-theme', () => {
    localStorage.setItem('ce-theme', 'dark');
    runAt('/services', bootWith(['/services']));
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    expect(html.hasAttribute('data-theme')).toBe(false);
  });

  it.each(['/admin', '/admin/login', '/portal/today', '/campus'])('does nothing on %s', (p) => {
    localStorage.setItem('ce-theme', 'dark');
    runAt(p, bootWith([p]));
    expect(html.hasAttribute('data-ce-boot')).toBe(false);
  });

  it('follows the device when nothing is saved; light marks nothing', () => {
    (window as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: true });
    runAt('/', bootWith(['/']));
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    html.removeAttribute('data-ce-boot');
    localStorage.setItem('ce-theme', 'light');
    runAt('/', bootWith(['/']));
    expect(html.hasAttribute('data-ce-boot')).toBe(false);
  });

  it('blocked storage does not throw', () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    expect(() => runAt('/', bootWith(['/']))).not.toThrow();
    spy.mockRestore();
  });

  it('its paint rule only applies while #root is empty', () => {
    expect(read('public/index.html')).toContain('html[data-ce-boot="dark"]:has(#root:empty)');
  });
});

describe('forced colors (behavior.css)', () => {
  const css = postcss.parse(read('src/styles/enterpriseV6/behavior.css'));
  const forced: string[] = [];
  css.walkAtRules('media', (at) => {
    if (at.params.includes('forced-colors: active')) at.walkRules((r) => { forced.push(r.selector); });
  });
  it.each(['.lp-burger i', '.b-nav::after', '.lp-top', '.lp-top__ring .lp-top__read', '.lp-menu'])(
    'keeps %s visible in forced colors', (sel) => {
      expect(forced.some((s) => s.endsWith(sel))).toBe(true);
    },
  );
  it('every rule is inside forced colors (but the two root rules) and scoped to html.ent6', () => {
    const ROOT_RULES = [':where(html.ent6) [data-theme-toggle][hidden]', ':where(html.ent6) header[data-v6].is-open'];
    css.walkRules((r) => {
      if (ROOT_RULES.includes(r.selector)) {
        expect(r.parent!.type).toBe('root');
        return;
      }
      expect((r.parent as postcss.AtRule).params).toContain('forced-colors');
      r.selectors.forEach((s) => expect(s.startsWith(':where(html.ent6)')).toBe(true));
    });
  });
});

describe('open phone menu stacking (behavior.css, WS1.5)', () => {
  const css = postcss.parse(read('src/styles/enterpriseV6/behavior.css'));
  const zOf = (file: string, selector: string): number => {
    let z = NaN;
    postcss.parse(read(file)).walkRules((r) => { if (r.selector === selector) r.walkDecls('z-index', (d) => { z = parseInt(d.value, 10); }); });
    return z;
  };
  let rule: postcss.Rule | undefined;
  css.walkRules((r) => { if (r.selector === ':where(html.ent6) header[data-v6].is-open') rule = r; });

  it('raises the open header with !important, because the header carries an inline z-index', () => {
    expect(rule).toBeDefined();
    const decl = rule!.nodes.find((n) => n.type === 'decl' && (n as postcss.Declaration).prop === 'z-index') as postcss.Declaration;
    expect(decl.important).toBe(true);
    expect(read('src/components/publicV2/PublicHeaderV2.tsx')).toMatch(/zIndex: 20/);
  });

  it('stacks above the consent banner and the Maya launcher (read from their sources)', () => {
    const decl = rule!.nodes.find((n) => n.type === 'decl') as postcss.Declaration;
    const open = parseInt(decl.value, 10);
    const banner = zOf('src/components/publicV2/consentBanner.css', '.cbv2-consent-banner');
    expect(banner).toBeGreaterThan(20);
    expect(open).toBeGreaterThan(banner);
    const launcher = read('src/components/MayaChatWidget.tsx').match(/bottom: '24px',[\s\S]{0,200}?zIndex: (\d+)/);
    expect(launcher).not.toBeNull();
    expect(open).toBeGreaterThan(parseInt(launcher![1], 10));
  });
});

describe('/government/ behavior (ent6-behavior.js)', () => {
  const page = read('public/government/index.html');
  const script = read('public/government/ent6-behavior.js');

  /* Each load adds document and window listeners; remove them after each test so loads do not stack. */
  let added: Array<[EventTarget, string, EventListenerOrEventListenerObject, unknown]> = [];
  afterEach(() => {
    added.forEach(([t, type, fn, opts]) => t.removeEventListener(type, fn, opts as EventListenerOptions));
    added = [];
  });

  function loadChrome(lock = false): void {
    const header = page.match(/<!-- v6-header: [^\n]*\n([\s\S]*?)\n<!-- \/v6-header -->/);
    if (!header) throw new Error('no v6-header block');
    document.body.innerHTML = header[1];
    html.removeAttribute('data-theme');
    if (lock) html.setAttribute('data-ce-theme-lock', 'light');
    else html.removeAttribute('data-ce-theme-lock');
    const spies = ([document, window] as EventTarget[]).map((t) => {
      const real = t.addEventListener.bind(t);
      return jest.spyOn(t, 'addEventListener').mockImplementation((...args: Parameters<EventTarget['addEventListener']>) => {
        const [type, fn, opts] = args;
        if (fn) added.push([t, type, fn, opts]);
        real(...args);
      });
    });
    // eslint-disable-next-line no-new-func
    new Function(script)();
    spies.forEach((s) => s.mockRestore());
  }

  it('the page loads the script and the theme boot from <head>', () => {
    const head = page.slice(0, page.indexOf('</head>'));
    expect(head).toContain('<script src="/government/ent6-behavior.js" defer></script>');
    expect(page).toContain('window.gnFillGov = function');
    expect(page).toContain('window.gnApplyFamily = function');
    expect(page).toContain('function GOV_RENDER()');
  });

  /* The page body is not ported to v6 yet (WS3.3), so the page is locked light. */
  it('while /government/ is not ported, the head boot locks the page light, and does not read storage', () => {
    expect(isV6Ported('/government/')).toBe(false);
    const block = page.match(/<!-- v6-behavior: [^\n]*\n([\s\S]*?)<!-- \/v6-behavior -->/);
    if (!block) throw new Error('no v6-behavior block');
    const boot = block[1].match(/<script>([\s\S]*?)<\/script>/)![1];
    expect(boot).not.toContain('localStorage');
    localStorage.setItem('ce-theme', 'dark');
    html.removeAttribute('data-theme');
    // eslint-disable-next-line no-new-func
    new Function(boot)();
    expect(html.getAttribute('data-theme')).toBe('light');
    expect(html.getAttribute('data-ce-theme-lock')).toBe('light');
    html.removeAttribute('data-ce-theme-lock');
  });

  it('the header markup renders every theme button hidden', () => {
    const header = page.match(/<!-- v6-header: [^\n]*\n([\s\S]*?)\n<!-- \/v6-header -->/)![1];
    const buttons = header.match(/<button[^>]*data-theme-toggle=""[^>]*>/g) || [];
    expect(buttons.length).toBe(2);
    buttons.forEach((b) => expect(b).toMatch(/\shidden(=""|\s|>)/));
  });

  it('locked: stays light with dark saved and the device dark, hides the buttons, ignores clicks, keeps storage', () => {
    localStorage.setItem('ce-theme', 'dark');
    (window as unknown as { matchMedia: unknown }).matchMedia = (q: string) => ({ matches: q.includes('dark') });
    loadChrome(true);
    expect(html.getAttribute('data-theme')).toBe('light');
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('[data-theme-toggle]'));
    expect(buttons.length).toBe(2);
    buttons.forEach((b) => expect(b.hidden).toBe(true));
    buttons[0].click();
    expect(html.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('ce-theme')).toBe('dark');
    html.removeAttribute('data-ce-theme-lock');
    (window as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: false });
  });

  // Unlocked (what WS3.3 turns on when it adds /government/ to V6_PORTED_ROUTES).
  it('unlocked: theme toggle switches, saves and sets aria-pressed', () => {
    localStorage.clear();
    loadChrome();
    expect(html.getAttribute('data-theme')).toBe('light');
    (document.querySelector('[data-theme-toggle]') as HTMLElement).click();
    expect(html.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('ce-theme')).toBe('dark');
    expect(document.querySelector('[data-theme-toggle]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('phone menu opens, and Escape closes it and returns focus', () => {
    loadChrome();
    const t = document.querySelector('[data-menu-toggle]') as HTMLElement;
    t.click();
    expect((document.getElementById('site-menu') as HTMLElement).hidden).toBe(false);
    const a = document.querySelector('#site-menu a') as HTMLElement;
    a.focus();
    a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect((document.getElementById('site-menu') as HTMLElement).hidden).toBe(true);
    expect(document.activeElement).toBe(t);
  });

  it('Escape on a wide menu shuts it and focuses its link', () => {
    loadChrome();
    const item = document.querySelector('.lp-navitem') as HTMLElement;
    const inner = item.querySelector('.c-mega a') as HTMLElement;
    inner.focus();
    inner.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(item.classList.contains('is-shut')).toBe(true);
    expect(document.activeElement).toBe(item.querySelector('.b-nav__link'));
  });
});

describe("focus ring on the v6 shell (WS1.6)", () => {
  // The app rings (base.css box-shadow, responsive.css outline) measured 2.95:1 on Aleem's
  // background and also removed his outline, so they must skip everything under html.ent6:
  // header, footer and skip link, not only page roots. Admin and portal keep them.
  const appRings = ['src/colaberry/tokens/base.css', 'src/styles/responsive.css'];
  it.each(appRings)("%s keeps every :focus-visible rule off html.ent6", (file) => {
    const root = postcss.parse(read(file));
    const sels: string[] = [];
    root.walkRules((r) => { r.selectors.filter((x) => x.includes(':focus-visible')).forEach((x) => sels.push(x)); });
    expect(sels.length).toBeGreaterThan(0);
    for (const sel of sels) expect(sel).toContain(':where(:not(html.ent6 *))');
  });
  it("Aleem's own ring applies under html.ent6", () => {
    expect(read('src/styles/enterpriseV6/components.css')).toMatch(/:where\(html\.ent6\) :where\(a, button[^{]*\):focus-visible \{\s*outline: var\(--focus-width\) solid var\(--accent\)/);
  });
});
