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

const FRONTEND = path.join(__dirname, '..', '..', '..', '..');
const read = (p: string) => fs.readFileSync(path.join(FRONTEND, p), 'utf8');
const html = document.documentElement;

function bootScript(): string {
  const page = read('public/index.html');
  const m = page.match(/<script>(try\{if\(!\/\^\\\/\(admin[\s\S]*?)<\/script>/);
  if (!m) throw new Error('boot script not found in public/index.html');
  return m[1];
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

  it('marks a public page dark when dark is saved, and never sets data-theme', () => {
    localStorage.setItem('ce-theme', 'dark');
    runAt('/services', bootScript());
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    expect(html.hasAttribute('data-theme')).toBe(false);
  });

  it.each(['/admin', '/admin/login', '/portal/today', '/campus'])('does nothing on %s', (p) => {
    localStorage.setItem('ce-theme', 'dark');
    runAt(p, bootScript());
    expect(html.hasAttribute('data-ce-boot')).toBe(false);
  });

  it('follows the device when nothing is saved; light marks nothing', () => {
    (window as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: true });
    runAt('/', bootScript());
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    html.removeAttribute('data-ce-boot');
    localStorage.setItem('ce-theme', 'light');
    runAt('/', bootScript());
    expect(html.hasAttribute('data-ce-boot')).toBe(false);
  });

  it('blocked storage does not throw', () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    expect(() => runAt('/', bootScript())).not.toThrow();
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
  it('every rule is inside forced colors and scoped to html.ent6', () => {
    css.walkRules((r) => {
      expect((r.parent as postcss.AtRule).params).toContain('forced-colors');
      r.selectors.forEach((s) => expect(s.startsWith(':where(html.ent6)')).toBe(true));
    });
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

  function loadChrome(): void {
    const header = page.match(/<!-- v6-header: [^\n]*\n([\s\S]*?)\n<!-- \/v6-header -->/);
    if (!header) throw new Error('no v6-header block');
    document.body.innerHTML = header[1];
    html.removeAttribute('data-theme');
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
    expect(head).toContain('localStorage.getItem("ce-theme")');
    expect(page).toContain('window.gnFillGov = function');
    expect(page).toContain('window.gnApplyFamily = function');
    expect(page).toContain('function GOV_RENDER()');
  });

  it('theme toggle switches, saves and sets aria-pressed', () => {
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
