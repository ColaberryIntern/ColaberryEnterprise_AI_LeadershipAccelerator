/**
 * The counter under the build prompt says what it counts.
 *
 * Reported by the QA tester 2026-12-10: she uploaded eval.jsonl and
 * score_prompt.py to a build card, the card completed, and the panel still read
 * "Built 0 of 5 this section".
 *
 * Nothing was broken in the upload path. The number was never a count of builds:
 * `copied` holds the artifact indices whose build PROMPT was copied to the
 * clipboard this visit. Nothing else writes to it, and it is never hydrated from
 * the server - so it reads 0 after any reload, and an upload cannot move it. The
 * word "Built" and the words "this section" were the bug.
 *
 * These tests pin the label to the thing it measures, and pin the absence of the
 * claim it used to make. The second half matters more than the first: a label
 * that merely contains the right number could still be sitting next to the wrong
 * verb.
 *
 * Whether a submitted artifact SHOULD count toward a section's build total is a
 * question about what completion means on graded content. It is filed for a
 * decision; this change does not pre-empt it.
 */
import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import BuildArtifactsRender from '../BuildArtifactsRender';

jest.mock('../../../utils/portalApi', () => ({
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn() },
}));
jest.mock('../../../utils/clipboard', () => ({
  __esModule: true,
  copyText: jest.fn(() => Promise.resolve()),
}));

import portalApi from '../../../utils/portalApi';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;

// CRA's jest config sets resetMocks, which wipes an implementation given in the
// mock factory, so these are set per test.
beforeEach(() => {
  (portalApi.get as jest.Mock).mockResolvedValue({ data: { projects: [] } });
  (portalApi.post as jest.Mock).mockResolvedValue({ data: {} });
  const { copyText } = require('../../../utils/clipboard');
  (copyText as jest.Mock).mockResolvedValue(undefined);
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
});

/** Two artifacts, so "of 2" is a real count rather than the `|| 5` default. */
const BODY =
  '<h3>Prompt Library</h3><pre>build the library</pre><h3>Scorer</h3><pre>build the scorer</pre>';

function mount(): void {
  act(() => {
    const r = createRoot(container);
    root = r;
    r.render(
      <BuildArtifactsRender
        bodyHtml={BODY}
        title="Build"
        summary="s"
        variant="drawer"
        cardId="c1"
        completed={false}
        onComplete={jest.fn()}
      />
    );
  });
}

/**
 * Asserts the element exists before reading it. Without this, the negative test
 * below ("does not claim a build happened") passes vacuously against '' if the
 * element ever stops rendering - a regression assertion that cannot fail on a
 * missing element is not one.
 */
function track(): string {
  const el = container.querySelector('.ba-track');
  expect(el).not.toBeNull();
  return el?.textContent || '';
}

/**
 * The component marks the prompt copied inside `copyText(...).then(done, done)`,
 * so the state update lands in a microtask AFTER a synchronous act() returns.
 * Awaiting an async act is what makes the assertion see it; without this the
 * counter reads 0 and the test looks like a product bug rather than a harness
 * one. Found exactly that way.
 */
async function clickCopy(): Promise<void> {
  // Found by class, not by label: after a copy the button reads
  // "Copied - paste into Claude Code" for 1800 ms, so a second click looking for
  // the original wording finds nothing and the test fails for a reason that has
  // nothing to do with the counter.
  const btn = container.querySelector('.ba-copy');
  if (!btn) throw new Error('copy button not rendered');
  await act(async () => {
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('the build-prompt counter', () => {
  it('starts at zero and names what it is counting', () => {
    mount();
    expect(track()).toContain('0 of 2 build prompts copied this visit');
  });

  it('does not claim a build happened, and does not imply a lasting tally', () => {
    // The reported symptom, as a standing assertion. A learner who has submitted
    // a file and completed the card must not be told she has built nothing - and
    // the count must not read as something that persists, because it does not.
    mount();
    expect(track()).not.toMatch(/Built/);
    expect(track()).not.toMatch(/this section/);
    expect(track()).toMatch(/this visit/);
  });

  it('counts a copied prompt', async () => {
    mount();
    await clickCopy();
    expect(track()).toContain('1 of 2 build prompts copied this visit');
  });

  it('counts each artifact once, however many times its prompt is copied', async () => {
    // `copied` is a Set of artifact indices, so copying the same prompt twice is
    // one. Pinned because a label reading "3 of 2" would be worse than the bug
    // it replaced.
    mount();
    await clickCopy();
    await clickCopy();
    await clickCopy();
    expect(track()).toContain('1 of 2 build prompts copied this visit');
  });

  it('still tells the learner the builds are optional and repeatable', () => {
    // The relabel kept the sentence that was already true. Losing it would turn a
    // wording fix into a quiet removal of guidance.
    mount();
    expect(track()).toContain('you can build all 2, on any project');
  });
});
