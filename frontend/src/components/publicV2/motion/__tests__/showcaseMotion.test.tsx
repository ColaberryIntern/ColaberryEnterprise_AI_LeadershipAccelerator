/**
 * WS1.4: Aleem's showcase layer runs once per route, after the page is mounted, and is fully
 * taken back on every route change. gsap, ScrollTrigger, SplitText and Lenis are replaced by
 * __fixtures__/gsapFake (jsdom has no layout), which counts what is registered.
 *
 *   happy        a hero route loads the chunk once and registers triggers
 *   failure      no WebGL (null or throwing) falls back without throwing; a failed chunk is
 *                logged with an error class and the page still renders, hero not hidden
 *   boundary     reduced motion / data saver: no sc-on, no chunk, nothing registered or hidden
 *   idempotency  StrictMode's double mount registers once; 10 routes leave no orphan trigger
 *   no-op        an old V2 page (no .lp-hero) never fetches the chunk and logs nothing
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { fake } from '../__fixtures__/gsapFake';
import useShowcaseMotion, { LoadShowcase, ShowcaseModule } from '../useShowcaseMotion';
import { motionAllowed, PENDING_ATTR } from '../motionGate';
import { webglContext } from '../showcaseAurora';

jest.mock('gsap', () => ({ gsap: jest.requireActual('../__fixtures__/gsapFake').gsap }));
jest.mock('gsap/ScrollTrigger', () => ({ ScrollTrigger: jest.requireActual('../__fixtures__/gsapFake').ScrollTrigger }));
jest.mock('gsap/SplitText', () => ({ SplitText: jest.requireActual('../__fixtures__/gsapFake').SplitText }));
jest.mock('lenis', () => ({ __esModule: true, default: jest.requireActual('../__fixtures__/gsapFake').Lenis }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = document.documentElement;
let media: Record<string, boolean> = {};
let go: (to: string) => void = () => undefined;

class FakeObserver { observe(): void { /* jsdom: no layout */ } unobserve(): void { /* none */ } disconnect(): void { /* none */ } }

function setMedia(m: Record<string, boolean>): void {
  media = m;
  (window as unknown as { matchMedia: unknown }).matchMedia = (q: string) => ({ matches: !!media[q], media: q, addEventListener() { /* static */ }, removeEventListener() { /* static */ } });
}

const MOTION_ON = {
  '(prefers-reduced-motion: no-preference)': true,
  '(min-width: 960px)': true,
  '(hover: hover) and (pointer: fine)': true,
};

function HeroPage(): React.ReactElement {
  return (
    <>
      <section className="b-section lp-hero">
        <div className="b-section__inner">
          <p className="b-eyebrow">Eyebrow</p>
          <h1 className="b-hero__title">A headline in words</h1>
          <div><p>Lead</p><a className="b-btn b-btn--primary" href="#x">Go</a></div>
          <div data-theme="dark"><article><h3>Sales</h3></article><i className="lp-fill" /></div>
          <div><div>after board</div></div>
        </div>
      </section>
      <section className="b-section">
        <div className="b-section__inner">
          <div><h2 className="b-section__title">Section title</h2><p className="b-section__lead">Lead</p></div>
          <div className="b-grid"><div>card</div><div>card</div></div>
        </div>
      </section>
      <section className="b-section">
        <div className="b-section__inner"><h2 className="c-h2">Panel</h2><p className="b-figure__value">95%</p></div>
      </section>
    </>
  );
}

function V2Page(): React.ReactElement {
  return <section className="cbv2-section"><h1>Old V2 page</h1><p>Body</p></section>;
}

function Layout({ load }: { load: LoadShowcase }): React.ReactElement {
  useShowcaseMotion(load);
  go = useNavigate();
  return (
    <main>
      <Routes>
        <Route path="/hero/:n" element={<HeroPage />} />
        <Route path="/v2" element={<V2Page />} />
        <Route path="/pending" element={<div {...{ [PENDING_ATTR]: '' }} />} />
      </Routes>
    </main>
  );
}

let root: Root | null = null;
let host: HTMLElement | null = null;

function mount(load: LoadShowcase, at: string, strict = false): void {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const tree = <MemoryRouter initialEntries={[at]}><Layout load={load} /></MemoryRouter>;
  act(() => { (root as Root).render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree); });
}

function unmount(): void {
  if (root) act(() => { (root as Root).unmount(); });
  if (host) host.remove();
  root = null; host = null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * Let the page wait, the chunk promise, the fonts race and the set-up queue all finish: at least
 * 400ms, then until nothing new has been registered for 200ms (capped at 4s), so a slow machine
 * waits longer instead of failing.
 */
async function settle(): Promise<void> {
  await act(async () => {
    const t0 = Date.now();
    let last = -1, stableSince = Date.now();
    while (Date.now() - t0 < 4000) {
      // eslint-disable-next-line no-await-in-loop
      await sleep(50);
      const n = fake.tweens.length + fake.triggers.length + document.querySelectorAll('.sc-progress').length;
      if (n !== last) { last = n; stableSince = Date.now(); }
      if (Date.now() - t0 >= 400 && Date.now() - stableSince >= 200) break;
    }
  });
}

async function navigate(to: string): Promise<void> {
  act(() => { go(to); });
  await settle();
}

const realLoad: LoadShowcase = () => import('../showcase');
const counting = () => { const fn = jest.fn(realLoad); return fn; };

let errorSpy: jest.SpyInstance;
let getContext: jest.SpyInstance;

// The first dynamic import compiles the module tree; do it once up front so no test pays for it.
beforeAll(async () => { await import('../showcase'); });

beforeEach(() => {
  fake.reset();
  setMedia(MOTION_ON);
  html.className = '';
  (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeObserver;
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeObserver;
  getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  unmount();
  getContext.mockRestore();
  errorSpy.mockRestore();
});

describe('happy path', () => {
  it('a hero route adds sc-on, loads the chunk once, registers triggers and sets sc-ready', async () => {
    const load = counting();
    mount(load, '/hero/1');
    expect(html.classList.contains('sc-on')).toBe(true);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(fake.triggers.length).toBeGreaterThan(0);
    expect(fake.splits.length).toBeGreaterThan(0);          // the headline words and the section title lines
    expect(fake.lenis).toHaveLength(1);
    expect(html.classList.contains('sc-ready')).toBe(true);
    expect(document.querySelectorAll('.sc-progress')).toHaveLength(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('waits for a lazy page: nothing starts while the Suspense fallback is up', async () => {
    const load = counting();
    mount(load, '/pending');
    await settle();
    expect(load).not.toHaveBeenCalled();
    await navigate('/hero/1');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('route change kills every trigger, reverts SplitText, destroys Lenis, then runs again', async () => {
    const load = counting();
    mount(load, '/hero/1');
    await settle();
    const perRoute = fake.triggers.length;
    const firstLenis = fake.lenis[0];
    await navigate('/hero/2');
    expect(firstLenis.destroyed).toBe(true);
    expect(fake.triggers.length).toBe(perRoute);
    expect(fake.lenis.filter((l) => !l.destroyed)).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('unmount takes everything back: no triggers, tickers, nodes or classes', async () => {
    mount(counting(), '/hero/1');
    await settle();
    unmount();
    expect(fake.triggers).toHaveLength(0);
    expect(fake.tickers.size).toBe(0);
    expect(fake.splits).toHaveLength(0);
    expect(document.querySelector('.sc-progress')).toBeNull();
    expect(html.classList.contains('sc-on')).toBe(false);
    expect(html.classList.contains('sc-smooth')).toBe(false);
    expect(fake.lagSmoothing[fake.lagSmoothing.length - 1]).toEqual([500, 33]);
  });
});

describe('failure path', () => {
  it('no WebGL (getContext returns null): no canvas, no throw', async () => {
    mount(counting(), '/hero/1');
    await settle();
    expect(document.querySelector('.sc-aurora')).toBeNull();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('getContext throwing is treated as no WebGL', () => {
    getContext.mockImplementation(() => { throw new Error('GPU process unavailable'); });
    expect(webglContext(document.createElement('canvas'))).toBeNull();
  });

  it('with WebGL, the context is released and the canvas removed on route change', async () => {
    const loseContext = jest.fn();
    const gl = new Proxy({} as Record<string, unknown>, {
      get: (_t, p: string) => {
        if (p === 'getExtension') return (n: string) => (n === 'WEBGL_lose_context' ? { loseContext } : null);
        if (p === 'getProgramParameter') return () => true;
        if (/^[A-Z_]+$/.test(p)) return 1;
        return () => ({});
      },
    });
    getContext.mockImplementation(() => gl);
    mount(counting(), '/hero/1');
    await settle();
    expect(document.querySelector('.lp-hero > canvas.sc-aurora')).not.toBeNull();
    await navigate('/v2');
    expect(loseContext).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.sc-aurora')).toBeNull();
    expect(fake.tickers.size).toBe(0);
  });

  it.each([
    ['ChunkLoadError', 'ChunkLoadError'],
    ['Error', 'MotionModuleLoadError'],
  ])('a failed chunk (%s) is logged as %s; the page renders and the hero is not held', async (name, cls) => {
    const err = new Error('Loading chunk showcase-motion failed'); err.name = name;
    mount(() => Promise.reject(err), '/hero/1');
    await settle();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(errorSpy.mock.calls[0][0] as string);
    expect(logged).toMatchObject({ event: 'showcase_motion_load_failed', outcome: 'failure', error_class: cls });
    expect(document.querySelector('.b-hero__title')?.textContent).toBe('A headline in words');
    expect(html.classList.contains('sc-ready')).toBe(true);
    expect(fake.triggers).toHaveLength(0);
  });
});

describe('boundary: motion switched off', () => {
  it('reduced motion: no sc-on, no chunk, nothing registered, nothing hidden', async () => {
    setMedia({ ...MOTION_ON, '(prefers-reduced-motion: no-preference)': false });
    const load = counting();
    mount(load, '/hero/1');
    await settle();
    expect(html.classList.contains('sc-on')).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(fake.tweens).toHaveLength(0);
    expect(fake.triggers).toHaveLength(0);
    document.querySelectorAll<HTMLElement>('main *').forEach((el) => expect(el.getAttribute('style')).toBeNull());
  });

  it('data saver switches motion off; a throwing matchMedia does too', () => {
    const saving = { matchMedia: () => ({ matches: true }), navigator: { connection: { saveData: true } } } as unknown as Window;
    expect(motionAllowed(saving)).toBe(false);
    const broken = { matchMedia: () => { throw new Error('blocked'); }, navigator: {} } as unknown as Window;
    expect(motionAllowed(broken)).toBe(false);
  });
});

describe('idempotency', () => {
  it('StrictMode mounting the route twice registers its triggers once', async () => {
    mount(counting(), '/hero/1');
    await settle();
    const single = fake.triggers.length;
    unmount();
    fake.reset();
    const load = counting();
    mount(load, '/hero/1', true);
    await settle();
    expect(fake.triggers.length).toBe(single);
    expect(fake.lenis.filter((l) => !l.destroyed)).toHaveLength(1);
    expect(document.querySelectorAll('.sc-progress')).toHaveLength(1);
  });

  it('starting the module twice on one page leaves one run', async () => {
    mount(counting(), '/hero/1');
    await settle();
    const single = fake.triggers.length;
    const mod: ShowcaseModule = await import('../showcase');
    await act(async () => { mod.startShowcase(); await sleep(400); });
    expect(fake.triggers.length).toBe(single);
    expect(document.querySelectorAll('.sc-progress')).toHaveLength(1);
  });

  it('10 routes leave no orphan ScrollTrigger, Lenis, SplitText or node', async () => {
    mount(counting(), '/hero/0');
    await settle();
    const perRoute = fake.triggers.length;
    for (let n = 1; n <= 10; n++) {
      // eslint-disable-next-line no-await-in-loop
      await navigate(n % 3 === 0 ? '/v2' : `/hero/${n}`);
      expect(fake.triggers.length).toBe(n % 3 === 0 ? 0 : perRoute);
    }
    expect(fake.lenis.filter((l) => !l.destroyed).length).toBeLessThanOrEqual(1);
    expect(document.querySelectorAll('.sc-progress').length).toBeLessThanOrEqual(1);
    await navigate('/v2');
    expect(fake.triggers).toHaveLength(0);
    expect(fake.splits).toHaveLength(0);
    expect(fake.tickers.size).toBe(0);
    expect(document.querySelector('.sc-progress')).toBeNull();
  }, 30000);   // twelve route changes, each settled

  it('a counting figure cut short gets its own number back', async () => {
    mount(counting(), '/hero/1');
    await settle();
    const fig = document.querySelector('.b-figure__value') as HTMLElement;
    fig.textContent = '47%';                       // as if the count was mid-way (main.js writes textContent)
    await navigate('/hero/9');
    expect(document.querySelector('.b-figure__value')?.textContent).toBe('95%');
  });
});

describe('old V2 pages: a no-op', () => {
  it('no .lp-hero: the chunk is never fetched, sc-ready is set, nothing logs', async () => {
    const load = counting();
    mount(load, '/v2');
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(html.classList.contains('sc-ready')).toBe(true);
    expect(fake.tweens).toHaveLength(0);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
