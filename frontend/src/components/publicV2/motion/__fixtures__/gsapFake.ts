/**
 * A stand-in for gsap, ScrollTrigger, SplitText and Lenis in jsdom (which has no layout, so the
 * real libraries cannot measure anything). It records what the showcase registers, so the tests
 * can count live ScrollTriggers, tweens, SplitTexts and Lenis instances across route changes.
 * Used only by motion/__tests__ through jest.mock().
 */

type Vars = Record<string, unknown> | undefined;

interface Revertable { revert(): void }

export interface FakeTrigger { vars: Vars; isActive: boolean; kill(): void; getVelocity(): number; revert(): void }
export interface FakeTween extends Revertable { targets: unknown; vars: Vars; kill(): void; play(): FakeTween }
export interface FakeSplit extends Revertable { words: Element[]; lines: Element[]; reverted: boolean }
export interface FakeLenis { destroyed: boolean; on(ev: string, fn: unknown): void; raf(t: number): void; destroy(): void }

export const fake = {
  triggers: [] as FakeTrigger[],
  tweens: [] as FakeTween[],
  splits: [] as FakeSplit[],
  lenis: [] as FakeLenis[],
  tickers: new Set<unknown>(),
  lagSmoothing: [] as unknown[][],
  reset(): void {
    fake.triggers = []; fake.tweens = []; fake.splits = []; fake.lenis = [];
    fake.tickers = new Set(); fake.lagSmoothing = [];
  },
  liveTweens(): FakeTween[] { return fake.tweens; },
};

interface FakeContext { items: Revertable[]; add(fn: () => void): void; revert(): void }
let current: FakeContext | null = null;
const record = (item: Revertable) => { if (current) current.items.push(item); };

function trigger(vars: Vars): FakeTrigger {
  const t: FakeTrigger = {
    vars, isActive: false, getVelocity: () => 0,
    kill: () => { fake.triggers = fake.triggers.filter((x) => x !== t); },
    revert: () => t.kill(),
  };
  fake.triggers.push(t);
  return t;
}

function tween(targets: unknown, vars: Vars): FakeTween {
  const st = vars && vars.scrollTrigger ? trigger(vars.scrollTrigger as Vars) : null;
  const t: FakeTween = {
    targets, vars,
    kill: () => { fake.tweens = fake.tweens.filter((x) => x !== t); if (st) st.kill(); },
    revert: () => t.kill(),
    play: () => t,
  };
  fake.tweens.push(t);
  record(t);
  return t;
}

function timeline(vars?: Vars): FakeTween & Record<'from' | 'to' | 'fromTo', (...a: unknown[]) => unknown> {
  const tl = tween(null, vars) as FakeTween & Record<'from' | 'to' | 'fromTo', (...a: unknown[]) => unknown>;
  tl.from = () => tl; tl.to = () => tl; tl.fromTo = () => tl;
  return tl;
}

export const gsap = {
  registerPlugin: (): void => undefined,
  from: (t: unknown, v: Vars) => tween(t, v),
  to: (t: unknown, v: Vars) => tween(t, v),
  fromTo: (t: unknown, _f: Vars, v: Vars) => tween(t, v),
  set: (t: unknown, v: Vars) => tween(t, v),
  timeline,
  delayedCall: (_d: number, fn: () => void) => tween(fn, undefined),
  quickTo: () => (): void => undefined,
  killTweensOf: (target: unknown): void => { fake.tweens.filter((t) => t.targets === target).forEach((t) => t.kill()); },
  context(fn: () => void): FakeContext {
    const ctx: FakeContext = {
      items: [],
      add(f) { const prev = current; current = ctx; try { f(); } finally { current = prev; } },
      revert() { const items = ctx.items.splice(0).reverse(); items.forEach((i) => i.revert()); },
    };
    ctx.add(fn);
    return ctx;
  },
  ticker: {
    add: (fn: unknown): void => { fake.tickers.add(fn); },
    remove: (fn: unknown): void => { fake.tickers.delete(fn); },
    lagSmoothing: (...a: unknown[]): void => { fake.lagSmoothing.push(a); },
  },
  utils: { clamp: (a: number, b: number, v: number) => Math.min(b, Math.max(a, v)) },
};

export const ScrollTrigger = {
  create: (vars: Vars): FakeTrigger => { const t = trigger(vars); record(t); return t; },
  getAll: (): FakeTrigger[] => fake.triggers.slice(),
  refresh: (): void => undefined,
  update: (): void => undefined,
};

export const SplitText = {
  create(_el: Element, vars?: { onSplit?: (s: FakeSplit) => unknown }): FakeSplit {
    const s: FakeSplit = {
      words: [], lines: [], reverted: false,
      revert: () => { s.reverted = true; fake.splits = fake.splits.filter((x) => x !== s); },
    };
    fake.splits.push(s);
    record(s);
    if (vars && vars.onSplit) vars.onSplit(s);
    return s;
  },
};

export class Lenis implements FakeLenis {
  destroyed = false;
  constructor() { fake.lenis.push(this); }
  on(): void { /* scroll events are not simulated */ }
  raf(): void { /* frames are not simulated */ }
  destroy(): void { this.destroyed = true; }
}
