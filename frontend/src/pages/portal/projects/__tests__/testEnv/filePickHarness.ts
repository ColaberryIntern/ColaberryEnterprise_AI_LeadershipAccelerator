import { act } from 'react-dom/test-utils';

/**
 * Picking a file in a test, and then waiting for the component to have actually read it.
 *
 * WHY THIS EXISTS (RND-29). Components that take a file read it with `FileReader.readAsText`,
 * whose `load` event jsdom delivers on a later task. Tests used to wait exactly one
 * `setTimeout(0)` tick for it, which is not a guarantee of anything: that passed every local run
 * and failed roughly one CI run in ten, always on the same assertion, reading a control as still
 * disabled. The flake cost two unrelated pull requests a red check before it was fixed.
 *
 * The cure is to stop timing the read and start waiting for the result. `settles` polls the
 * condition the test is about to assert and gives up after a bounded number of ticks, so a slow
 * or loaded machine costs another tick rather than a red build, while a genuine regression still
 * fails, and fails naming what never happened.
 *
 * `slowTheFileReader` is the other half: it makes the lateness deliberate, so a test can prove
 * the component copes with a slow reader instead of hoping the scheduler stays kind. A test
 * written that way fails deterministically if anyone reverts to waiting a fixed tick, which is
 * what turns this class of flake into an ordinary bug.
 *
 * Lives in `testEnv/` because it holds no test of its own; CI excludes that directory from test
 * discovery (see the note above the frontend test job in .github/workflows/ci.yml).
 */

export const SETTLE_TICKS = 50;

/** Hand a component a file through the real change event, the way a user's picker does. */
export async function pickFile(container: HTMLElement, file: File): Promise<void> {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/**
 * Wait for what the test is about to assert, rather than for a fixed slice of time.
 *
 * @param what       completes the sentence "the component never ___", for the timeout message
 * @param condition  re-read from the DOM on every tick; must not cache a node
 */
export async function settles(
  what: string,
  condition: () => boolean,
  ticks = SETTLE_TICKS,
): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    if (condition()) return;
    // Sequential by design: each tick must flush and re-render before the next check, so this
    // await belongs inside the loop. (No eslint-disable here on purpose: `no-await-in-loop` is
    // not enabled in this repo, and a directive for a rule CRA has not registered is itself a
    // build failure under CI=true. See the note above `frontend-build` in ci.yml.)
    await act(async () => { await new Promise((r) => { setTimeout(r, 0); }); });
  }
  throw new Error(`waited ${ticks} ticks and the component never ${what}`);
}

/**
 * Replace `FileReader` with one whose `load` arrives `lateTicks` macrotasks late, which is what
 * a loaded CI runner does to the real one. Returns the restore function; call it in `afterEach`.
 *
 * The real reader still does the reading. This only delays the announcement, so the content a
 * component receives is byte-for-byte what it would have received anyway.
 */
export function slowTheFileReader(lateTicks = 3): () => void {
  const scope = global as unknown as { FileReader: unknown };
  const Real = global.FileReader;

  class SlowFileReader {
    public onload: null | (() => void) = null;

    public onerror: null | (() => void) = null;

    public result: string | null = null;

    public readAsText(file: Blob): void {
      const inner = new Real();
      inner.onload = () => {
        this.result = String(inner.result);
        let left = lateTicks;
        const step = (): void => {
          left -= 1;
          if (left > 0) setTimeout(step, 0);
          else if (this.onload) this.onload();
        };
        setTimeout(step, 0);
      };
      inner.onerror = () => { if (this.onerror) this.onerror(); };
      inner.readAsText(file);
    }
  }

  scope.FileReader = SlowFileReader;
  return () => { scope.FileReader = Real; };
}
