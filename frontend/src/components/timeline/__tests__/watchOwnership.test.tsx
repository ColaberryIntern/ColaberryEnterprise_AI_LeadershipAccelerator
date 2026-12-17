import fs from 'fs';
import path from 'path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import {
  claimWatch,
  releaseWatch,
  ownsWatch,
  watchOwnerOf,
  guardWatchBeat,
  resetWatchOwnership,
  useWatchBeatOwner,
} from '../watchOwnership';
import type { WatchBeatPayload, WatchBeatMeta } from '../VideoEmbed';

/**
 * PF2.1 — exactly one mounted player may save watch beats for a given card.
 *
 * Every assertion here COUNTS SAVES rather than inspecting ownership state, because the bug this
 * rule prevents is a number being written twice, not a flag being wrong. `ownsWatch` is checked
 * only where the test is specifically about handover.
 */

const KEY = 'card-1';
const beat = (n: number): WatchBeatPayload => ({ delta_s: 15, position_s: n, duration_s: 600, provider: 'youtube' });

beforeEach(() => resetWatchOwnership());

// ── the rule, without React ───────────────────────────────────────────────────

describe('one owner per card', () => {
  it('a single claimant saves every beat it reports', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save);
    claimWatch(KEY, 'tile#1');
    guarded!(beat(10));
    guarded!(beat(25));
    guarded!(beat(40));
    expect(save).toHaveBeenCalledTimes(3);
  });

  it('with two players reporting for one card, exactly one set of beats is saved', () => {
    const tileSave = jest.fn();
    const drawerSave = jest.fn();
    const tile = guardWatchBeat(KEY, 'tile#1', tileSave);
    const drawer = guardWatchBeat(KEY, 'drawer#2', drawerSave);
    claimWatch(KEY, 'tile#1');
    claimWatch(KEY, 'drawer#2');   // the drawer opened over the tile

    // Both players keep running their timers; both report. Only one may save.
    tile!(beat(10)); drawer!(beat(11));
    tile!(beat(25)); drawer!(beat(26));

    expect(drawerSave).toHaveBeenCalledTimes(2);
    expect(tileSave).toHaveBeenCalledTimes(0);
  });

  it('a non-owner beat returns undefined, so the reporter does not re-credit and retry it', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save);
    claimWatch(KEY, 'drawer#2');
    // A rejected promise here would make VideoEmbed put the seconds back and send them again
    // forever; undefined is its documented fire-and-forget contract.
    expect(guarded!(beat(10))).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
  });

  it('ownership handed over mid-playback switches which player saves, with no gap', () => {
    const tileSave = jest.fn();
    const drawerSave = jest.fn();
    const tile = guardWatchBeat(KEY, 'tile#1', tileSave);
    const drawer = guardWatchBeat(KEY, 'drawer#2', drawerSave);

    claimWatch(KEY, 'tile#1');
    tile!(beat(10));
    claimWatch(KEY, 'drawer#2');
    tile!(beat(25));
    drawer!(beat(26));

    expect(tileSave).toHaveBeenCalledTimes(1);
    expect(drawerSave).toHaveBeenCalledTimes(1);
    expect(ownsWatch(KEY, 'drawer#2')).toBe(true);
  });

  it('a player unmounting while it holds ownership hands the key BACK, it does not strand it', () => {
    const tileSave = jest.fn();
    const tile = guardWatchBeat(KEY, 'tile#1', tileSave);

    claimWatch(KEY, 'tile#1');
    claimWatch(KEY, 'drawer#2');
    tile!(beat(10));                 // dropped: the drawer owns it
    releaseWatch(KEY, 'drawer#2');   // the drawer closed, the tile is still mounted and playing
    tile!(beat(25));

    expect(watchOwnerOf(KEY)).toBe('tile#1');
    expect(tileSave).toHaveBeenCalledTimes(1);
  });

  it('releasing a key you no longer own changes nothing', () => {
    claimWatch(KEY, 'tile#1');
    claimWatch(KEY, 'drawer#2');
    releaseWatch(KEY, 'tile#1');     // the tile scrolled out of view after the handover
    expect(watchOwnerOf(KEY)).toBe('drawer#2');
  });

  it('the last release leaves the key unowned', () => {
    claimWatch(KEY, 'tile#1');
    releaseWatch(KEY, 'tile#1');
    expect(watchOwnerOf(KEY)).toBeNull();
  });

  it('two cards are independent: owning one does not silence the other', () => {
    const a = jest.fn();
    const b = jest.fn();
    const ga = guardWatchBeat('card-a', 'tile#1', a);
    const gb = guardWatchBeat('card-b', 'tile#2', b);
    claimWatch('card-a', 'tile#1');
    claimWatch('card-b', 'tile#2');
    ga!(beat(10));
    gb!(beat(10));
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('a saver with no key owns itself, so an unkeyed surface is not silenced by this rule', () => {
    const save = jest.fn();
    guardWatchBeat(null, 'x#1', save)!(beat(10));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('no saver stays no saver: an admin preview reports nothing before and after the rule', () => {
    expect(guardWatchBeat(KEY, 'preview#1', undefined)).toBeUndefined();
  });
});

// ── idempotency ───────────────────────────────────────────────────────────────

describe('the same beat delivered twice is saved once', () => {
  it('drops an immediate redelivery of an identical payload', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save);
    claimWatch(KEY, 'tile#1');
    const b = beat(30);
    guarded!(b);
    guarded!({ ...b });   // same payload, a redelivery rather than new play
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a genuine next beat is NOT a duplicate, even one second later', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save);
    claimWatch(KEY, 'tile#1');
    guarded!(beat(30));
    guarded!(beat(31));
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('a payload that repeats a NON-adjacent earlier one is still saved (a rewatch)', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save);
    claimWatch(KEY, 'tile#1');
    guarded!(beat(30));
    guarded!(beat(45));
    guarded!(beat(30));   // scrubbed back and watched it again
    expect(save).toHaveBeenCalledTimes(3);
  });

  it('an exit beat carrying the same payload as a SAVED ordinary beat is still a duplicate', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save);
    claimWatch(KEY, 'tile#1');
    const b = beat(60);
    guarded!(b);
    guarded!(b, { exiting: true } as WatchBeatMeta);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a FAILED save leaves no fingerprint, so the re-credited retry is not eaten as a duplicate', async () => {
    // The regression this exists for: save rejects -> VideoEmbed puts the seconds back without
    // moving `position` -> the student stops -> the exit flush carries a byte-identical payload.
    // Deduping that would destroy the watch time the re-credit exists to preserve.
    const save = jest.fn().mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce(undefined);
    const guarded = guardWatchBeat(KEY, 'tile#1', save);
    claimWatch(KEY, 'tile#1');
    const b = beat(60);

    await expect(guarded!(b) as Promise<unknown>).rejects.toThrow('503');   // and the error still propagates
    await (guarded!(b, { exiting: true } as WatchBeatMeta) as Promise<unknown>);

    expect(save).toHaveBeenCalledTimes(2);
  });

  it('a SUCCESSFUL save keeps its fingerprint, so the rollback did not disable the dedup', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    const guarded = guardWatchBeat(KEY, 'tile#1', save);
    claimWatch(KEY, 'tile#1');
    const b = beat(60);
    await (guarded!(b) as Promise<unknown>);
    guarded!({ ...b });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a non-promise saver still dedups: the rollback path does not swallow the plain return', () => {
    const save = jest.fn(() => undefined);
    const guarded = guardWatchBeat(KEY, 'tile#1', save);
    claimWatch(KEY, 'tile#1');
    guarded!(beat(60));
    guarded!(beat(60));
    expect(save).toHaveBeenCalledTimes(1);
  });
});

// ── the hook's lifecycle (claim on mount, release on unmount) ──────────────────

type Saver = (b: WatchBeatPayload, m?: WatchBeatMeta) => void | Promise<unknown>;

const Probe: React.FC<{
  role: string; cardKey: string | null; active: boolean;
  save: Saver | undefined; expose: (f: Saver | undefined) => void;
}> = ({ role, cardKey, active, save, expose }) => {
  const guarded = useWatchBeatOwner(role, cardKey, active, save);
  expose(guarded);
  return null;
};

function mount(el: React.ReactElement): { root: Root; host: HTMLDivElement } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(el); });
  return { root, host };
}

describe('useWatchBeatOwner claims for the life of one mounted player', () => {
  it('an inactive player never claims, so it never silences the active one', () => {
    const tileSave = jest.fn();
    const drawerSave = jest.fn();
    let tile: Saver | undefined;
    let drawer: Saver | undefined;

    const a = mount(<Probe role="tile" cardKey={KEY} active={false} save={tileSave} expose={(f) => { tile = f; }} />);
    const b = mount(<Probe role="drawer" cardKey={KEY} active save={drawerSave} expose={(f) => { drawer = f; }} />);

    tile!(beat(10));
    drawer!(beat(10));
    expect(tileSave).toHaveBeenCalledTimes(0);
    expect(drawerSave).toHaveBeenCalledTimes(1);

    act(() => { a.root.unmount(); b.root.unmount(); });
  });

  it('unmounting the owner returns the key to a still-mounted player', () => {
    const tileSave = jest.fn();
    let tile: Saver | undefined;

    const a = mount(<Probe role="tile" cardKey={KEY} active save={tileSave} expose={(f) => { tile = f; }} />);
    const b = mount(<Probe role="drawer" cardKey={KEY} active save={jest.fn()} expose={() => { /* unused */ }} />);

    tile!(beat(10));                 // dropped: the drawer claimed last
    act(() => { b.root.unmount(); });
    tile!(beat(25));                 // saved: the key came back

    expect(tileSave).toHaveBeenCalledTimes(1);
    act(() => { a.root.unmount(); });
  });

  it('going inactive releases the claim without unmounting', () => {
    const tileSave = jest.fn();
    const drawerSave = jest.fn();
    let tile: Saver | undefined;
    let drawer: Saver | undefined;

    const a = mount(<Probe role="tile" cardKey={KEY} active save={tileSave} expose={(f) => { tile = f; }} />);
    const b = mount(<Probe role="drawer" cardKey={KEY} active={false} save={drawerSave} expose={(f) => { drawer = f; }} />);

    tile!(beat(10));
    expect(tileSave).toHaveBeenCalledTimes(1);

    // The tile's inline preview paused: still mounted, no longer the active player.
    act(() => { a.root.render(<Probe role="tile" cardKey={KEY} active={false} save={tileSave} expose={(f) => { tile = f; }} />); });
    act(() => { b.root.render(<Probe role="drawer" cardKey={KEY} active save={drawerSave} expose={(f) => { drawer = f; }} />); });

    tile!(beat(25));
    drawer!(beat(25));
    expect(tileSave).toHaveBeenCalledTimes(1);
    expect(drawerSave).toHaveBeenCalledTimes(1);

    act(() => { a.root.unmount(); b.root.unmount(); });
  });
});

// ── the source scan: a fourth call site inherits the rule or fails the build ───

const SRC = path.join(__dirname, '..', '..', '..');

/** Every `.tsx`/`.ts` under frontend/src, excluding tests. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      sourceFiles(p, out);
    } else if (/\.tsx?$/.test(entry.name)) out.push(p);
  }
  return out;
}

/**
 * A file that PASSES `onWatchBeat` to a player must either claim ownership itself (it imports
 * watchOwnership) or be a pass-through that was handed an already-guarded saver (it declares
 * `onWatchBeat` as an incoming prop and never calls a watch-saving API itself).
 *
 * Pure, and takes its input as a map, so the mutation control below can feed it a file that does
 * not exist on disk. That is the difference between a scan that is tested and one that is merely
 * green.
 */
export function callSitesWithoutOwnership(files: Record<string, string>): string[] {
  return Object.entries(files)
    .filter(([, src]) => /onWatchBeat=\{/.test(src))
    .filter(([, src]) => {
      if (/from '[^']*watchOwnership'/.test(src)) return false;                 // claims ownership
      const declaresProp = /onWatchBeat\??:/.test(src);
      // Matched on the URL SHAPE, not on one client. `runtimeApi.watch|mediaWatch` alone let a
      // future call site through if it posted to the same endpoints the way TimelineCard already
      // does -- `portalApi.post('/runtime/cards/<id>/watch')` -- which is a real style in this repo,
      // not a hypothetical one.
      const savesItself = /runtimeApi\.(watch|mediaWatch)\(/.test(src) || /['"`][^'"`]*\/watch['"`]/.test(src) || /\/watch`/.test(src);
      return !(declaresProp && !savesItself);                                   // else: not a pass-through
    })
    .map(([name]) => name)
    .sort();
}

describe('every surface that reports watch beats obeys the ownership rule', () => {
  const files: Record<string, string> = {};
  for (const p of sourceFiles(SRC)) files[path.relative(SRC, p).replace(/\\/g, '/')] = fs.readFileSync(p, 'utf8');

  it('found a real source tree and the call sites in it', () => {
    expect(Object.keys(files).length).toBeGreaterThan(200);
    const callSites = Object.keys(files).filter((f) => /onWatchBeat=\{/.test(files[f]));
    expect(callSites.length).toBeGreaterThanOrEqual(3);
  });

  it('no call site passes onWatchBeat without claiming ownership or being handed a guarded saver', () => {
    expect(callSitesWithoutOwnership(files)).toEqual([]);
  });

  it('mutation control: a NEW call site that saves on its own is caught', () => {
    const rogue = {
      ...files,
      'pages/portal/Rogue.tsx': 'const f = (b) => runtimeApi.watch(id, b);\nreturn <VideoEmbed onWatchBeat={f} />;',
    };
    expect(callSitesWithoutOwnership(rogue)).toEqual(['pages/portal/Rogue.tsx']);
  });

  it('mutation control: dropping the ownership import from a real call site is caught', () => {
    const name = 'components/timeline/TimelineCard.tsx';
    const mutated = files[name].replace(/^.*watchOwnership'.*$/m, '');
    // Assert the mutation BIT before asserting it was caught. A control whose edit silently
    // matched nothing reports "caught nothing" and reads as a passing scan, which is how a
    // mutation check turns into decoration. (This exact no-op happened here on a CRLF line end.)
    expect(mutated).not.toEqual(files[name]);
    expect(callSitesWithoutOwnership({ ...files, [name]: mutated })).toEqual([name]);
  });

  it('the three owning surfaces each import the rule', () => {
    for (const f of [
      'components/timeline/CardDetailBody.tsx',
      'components/timeline/TimelineCard.tsx',
      'pages/portal/runtime/RuntimeWorkspace.tsx',
    ]) {
      expect({ f, imports: /watchOwnership'/.test(files[f]) }).toEqual({ f, imports: true });
    }
  });

  it('the drawer and the workspace do not gate their CARD beat saver on completion', () => {
    // The 75% freeze. The gate UI may be gated on completion; the measurement may not. Asserted on
    // the saver declaration specifically, not on the file as a whole, because every one of these
    // files legitimately mentions `completed` elsewhere.
    //
    // TWO of the three surfaces, and the title says so. `TimelineCard`'s CARD saver is reached
    // through `watchable`, which carries no completion term; but its AMBIENT saver sits behind
    // `mediaTracked = ... && !done`, so an ambient testimonial or podcast really does stop
    // measuring at completion. That is pre-existing, byte-identical on origin/main, and explicitly
    // out of PF2.1's scope -- so this test deliberately does not cover it, rather than quietly
    // implying three surfaces are clean when one is not. `runtimeWorkspaceWatchBeat.test.tsx`
    // carries the behavioral half of this criterion.
    const savers = [
      ['components/timeline/CardDetailBody.tsx', /const reportBeats = ([^;]*);/],
      ['pages/portal/runtime/RuntimeWorkspace.tsx', /const saveWatchBeat: [^=]*=\s*([^\n]*)/],
    ] as const;
    for (const [f, re] of savers) {
      const m = files[f].match(re);
      expect({ f, found: !!m }).toEqual({ f, found: true });
      expect({ f, decl: m![1], gated: /!\s*(done|completed)/.test(m![1]) }).toEqual({ f, decl: m![1], gated: false });
    }
  });
});
