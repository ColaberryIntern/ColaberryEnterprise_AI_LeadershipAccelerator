/**
 * The tile behind the drawer showed stale progress until a reload.
 *
 * Reported on live 2026-12-10 by Swati Raman, after she had passed the watch-label
 * fix: "the card behind the drawer only updates on reload. After closing the
 * drawer at 12%, the card still showed 'Not started - Watched 1%' until I
 * refreshed." Not blocking, and a student hits it every time they watch.
 *
 * Four things have to hold, and each is pinned below by a test that fails
 * without it:
 *   1. a SUCCESSFUL watch save marks progress dirty  (runtimeApi)
 *   2. a FAILED one does not                          (runtimeApi)
 *   3. closing the drawer reloads when it is dirty, and not otherwise
 *   4. both containers actually route onClose through that decision
 *
 * (4) is a source assertion with a negative half, because the containers build
 * the handler inline in JSX. It is the weakest of the four on purpose: the three
 * above it test behavior, and this one only catches a container that stops
 * using them. The alternative — rendering ClassroomPage — is not how this page
 * is tested; its existing suite tests the extracted helper, not the page.
 */
import fs from 'fs';
import path from 'path';
import {
  markWatchProgressSaved,
  consumeWatchProgressSaved,
  closeCardAndRefresh,
  __resetWatchProgressRefreshForTests,
} from '../watchProgressRefresh';

jest.mock('../../../utils/portalApi', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  keepaliveConfig: () => ({}),
}));

/* eslint-disable @typescript-eslint/no-var-requires */
const portalApi = require('../../../utils/portalApi').default as { post: jest.Mock };
const { runtimeApi } = require('../../../pages/portal/runtime/runtimeApi');
/* eslint-enable @typescript-eslint/no-var-requires */

beforeEach(() => {
  __resetWatchProgressRefreshForTests();
  portalApi.post.mockReset();
});

describe('a watch save is what makes a feed stale', () => {
  it('marks progress dirty when the server accepts a card beat', async () => {
    portalApi.post.mockResolvedValue({ data: { watched_pct: 12, required_pct: 75, met: false } });
    await runtimeApi.watch('card-1', { delta_s: 15, position_s: 15, duration_s: 600 });
    expect(consumeWatchProgressSaved()).toBe(true);
  });

  it('marks nothing when the save is REJECTED, because no server state changed', async () => {
    // A rejected beat is re-credited and retried by VideoEmbed. Marking here would
    // make a feed refetch to show a number the server never recorded.
    portalApi.post.mockRejectedValue(new Error('Network Error'));
    await expect(runtimeApi.watch('card-1', { delta_s: 15 })).rejects.toThrow('Network Error');
    expect(consumeWatchProgressSaved()).toBe(false);
  });

  it('covers the ambient media player too, not just cards', async () => {
    // Today's podcast and testimonial players save through mediaWatch. They are a
    // different route and the same staleness, so they mark the same way.
    portalApi.post.mockResolvedValue({ data: { watched_pct: 40, required_pct: 75, met: false } });
    await runtimeApi.mediaWatch('podcast', 'pod-1', { delta_s: 20 });
    expect(consumeWatchProgressSaved()).toBe(true);
  });
});

describe('the flag answers once per save', () => {
  it('is false before anything is watched', () => {
    expect(consumeWatchProgressSaved()).toBe(false);
  });

  it('clears when read, so two containers cannot both refetch for one beat', () => {
    markWatchProgressSaved();
    expect(consumeWatchProgressSaved()).toBe(true);
    expect(consumeWatchProgressSaved()).toBe(false);
  });

  it('collapses a whole watching session into one refetch', () => {
    // A beat every 15 seconds for five minutes is 20 marks. The student closes the
    // drawer once, and the feed should be fetched once.
    for (let i = 0; i < 20; i += 1) markWatchProgressSaved();
    expect(consumeWatchProgressSaved()).toBe(true);
    expect(consumeWatchProgressSaved()).toBe(false);
  });
});

describe('closing the drawer', () => {
  it('clears the card AND reloads the feed when progress moved', () => {
    const clear = jest.fn();
    const reload = jest.fn();
    markWatchProgressSaved();
    closeCardAndRefresh({ clear, reload })();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('clears the card and reloads NOTHING when the student watched nothing', () => {
    // Opening a card to read it and closing it again must not refetch the feed.
    // Classroom's loader is one request; Today's fans out to six.
    const clear = jest.fn();
    const reload = jest.fn();
    closeCardAndRefresh({ clear, reload })();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('still clears the card even on the reload path, so the drawer always shuts', () => {
    // The clear has to happen first and unconditionally: a student whose feed
    // request is slow or failing must not be left staring at an open drawer.
    const order: string[] = [];
    markWatchProgressSaved();
    closeCardAndRefresh({
      clear: () => order.push('clear'),
      reload: () => order.push('reload'),
    })();
    expect(order).toEqual(['clear', 'reload']);
  });

  it('reloads once per watching session, not once per beat', () => {
    const reload = jest.fn();
    markWatchProgressSaved();
    markWatchProgressSaved();
    const onClose = closeCardAndRefresh({ clear: jest.fn(), reload });
    onClose();
    onClose();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('both containers route the drawer through this decision', () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', '..', '..', p), 'utf8');
  const containers: Array<[string, string]> = [
    ['Classroom', 'pages/portal/ClassroomPage.tsx'],
    ['Today', 'pages/portal/today/TodayShell.tsx'],
  ];

  it.each(containers)('%s calls closeCardAndRefresh for the drawer', (_name, file) => {
    const src = read(file);
    expect(src).toMatch(/import \{ closeCardAndRefresh \} from/);
    expect(src).toMatch(/onClose=\{closeCardAndRefresh\(\{/);
  });

  it.each(containers)('%s has no bare setSelectedCard(null) left as onClose', (_name, file) => {
    // The negative half. Without it, a container that keeps a stray reference to
    // closeCardAndRefresh while reverting its onClose would pass the test above.
    expect(read(file)).not.toMatch(/onClose=\{\(\)\s*=>\s*setSelectedCard\(null\)\}/);
  });

  it('marks from the API layer, so a new watch surface inherits it', () => {
    // If this moves into a component, every other surface silently stops marking.
    const src = read('pages/portal/runtime/runtimeApi.ts');
    expect(src).toMatch(/import \{ markWatchProgressSaved \} from/);
    expect((src.match(/markWatchProgressSaved\(\)/g) || []).length).toBe(2);
  });
});
