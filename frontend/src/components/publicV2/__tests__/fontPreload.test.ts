import {
  PUBLIC_FONT_FACES, PUBLIC_FONT_URLS, isNonPublicPath, preloadPublicFonts, waitAtMost,
} from '../fontPreload';

/** A FontFaceSet stand-in: records the faces asked for; `fail` rejects that face. */
function fakeFonts(fail: string[] = []) {
  const asked: string[] = [];
  const load = (face: string) => { asked.push(face); return fail.includes(face) ? Promise.reject(new Error('boom')) : Promise.resolve([]); };
  return { asked, set: { load } };
}

function freshDoc(fonts?: unknown): Document {
  const doc = document.implementation.createHTMLDocument('t');
  if (fonts) Object.defineProperty(doc, 'fonts', { value: fonts });
  return doc;
}

const preloads = (doc: Document) => Array.from(doc.head.querySelectorAll('link[rel="preload"][as="font"]')) as HTMLLinkElement[];

describe('fontPreload (WS1.5: CLS from the font swap)', () => {
  it('on a public path: one crossorigin woff2 preload per font file, and every face asked to load', async () => {
    const f = fakeFonts();
    const doc = freshDoc(f.set);
    const { links, ready } = preloadPublicFonts(doc, '/');
    expect(links).toBe(PUBLIC_FONT_URLS.length);
    const els = preloads(doc);
    expect(els.map((l) => l.getAttribute('href'))).toEqual([...PUBLIC_FONT_URLS]);
    for (const l of els) {
      expect(l.getAttribute('type')).toBe('font/woff2');
      // Without crossorigin the browser fetches the font a second time.
      expect(l.getAttribute('crossorigin')).toBe('anonymous');
    }
    expect(f.asked).toEqual([...PUBLIC_FONT_FACES]);
    await expect(ready).resolves.toBeUndefined();
  });

  it('preloads the three v6 Roboto weights the header and footer use', () => {
    const files = PUBLIC_FONT_URLS.join(' ');
    for (const w of ['400', '500', '700']) expect(files).toContain(`Roboto-Latin-${w}`);
    for (const w of ['400', '500', '700']) expect(PUBLIC_FONT_FACES).toContain(`${w} 1em "Roboto ent6"`);
  });

  it('is idempotent: a second call adds no links', () => {
    const doc = freshDoc(fakeFonts().set);
    preloadPublicFonts(doc, '/services');
    expect(preloadPublicFonts(doc, '/services').links).toBe(0);
    expect(preloads(doc)).toHaveLength(PUBLIC_FONT_URLS.length);
  });

  it.each(['/admin', '/admin/hub', '/portal', '/portal/campus', '/join/abc', '/client', '/client/projects', '/ai-project/x', '/referrals'])(
    'does nothing on the app path %s: no links, no loads, no wait', (path) => {
      const f = fakeFonts();
      const doc = freshDoc(f.set);
      expect(preloadPublicFonts(doc, path)).toEqual({ links: 0, ready: null });
      expect(preloads(doc)).toHaveLength(0);
      expect(f.asked).toHaveLength(0);
    });

  it('does not mistake a public path that merely starts with an app word for an app path', () => {
    expect(isNonPublicPath('/administration-guide')).toBe(false);
    expect(isNonPublicPath('/portals')).toBe(false);
    expect(isNonPublicPath('/')).toBe(false);
    expect(isNonPublicPath('/services')).toBe(false);
  });

  it('a face that fails to load does not reject ready, and is logged as a structured warning', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = freshDoc(fakeFonts([PUBLIC_FONT_FACES[3]]).set);
    await expect(preloadPublicFonts(doc, '/').ready).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({ event: 'public_font_preload_failed', error_class: 'FontLoadError' });
    warn.mockRestore();
  });

  it('without the FontFace API it still adds the links and resolves at once', async () => {
    const doc = freshDoc();
    const { links, ready } = preloadPublicFonts(doc, '/');
    expect(links).toBe(PUBLIC_FONT_URLS.length);
    await expect(ready).resolves.toBeUndefined();
  });
});

describe('waitAtMost', () => {
  it('resolves when ready settles before the cap', async () => {
    const timer = jest.fn();
    await expect(waitAtMost(Promise.resolve(), 200, timer)).resolves.toBeUndefined();
    expect(timer).toHaveBeenCalledWith(expect.any(Function), 200);
  });

  it('resolves at the cap when the fonts never arrive (rendering is never blocked for longer)', async () => {
    let fire: () => void = () => undefined;
    const p = waitAtMost(new Promise<void>(() => undefined), 200, (fn) => { fire = fn; });
    let done = false;
    p.then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    fire();
    await p;
    expect(done).toBe(true);
  });

  it('resolves, not rejects, when ready rejects', async () => {
    await expect(waitAtMost(Promise.reject(new Error('x')), 200, () => undefined)).resolves.toBeUndefined();
  });
});
