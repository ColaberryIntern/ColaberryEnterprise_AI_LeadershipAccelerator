/**
 * watchSuppression at the unit level, matching its siblings: watchCredit, watchResume and
 * watchRetry each have one of these, and the component suite that exercises this module end to
 * end (videoEmbedMutedPreview) pins the behavior through a player rather than at this granularity.
 * CLAUDE.md's pyramid wants the truth table down here, where it is cheap and exhaustive.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { pageHidden, creditableTick, useSilentPreview } from '../watchSuppression';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let visibility: DocumentVisibilityState;
beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});
beforeEach(() => { visibility = 'visible'; });

describe('pageHidden', () => {
  it('is true only when the page is hidden', () => {
    expect(pageHidden()).toBe(false);
    visibility = 'hidden';
    expect(pageHidden()).toBe(true);
  });
});

describe('creditableTick — the whole truth table', () => {
  const rows: Array<[boolean, boolean, DocumentVisibilityState, boolean]> = [
    // isPlaying, beatsOn, visibility, creditable
    [true, true, 'visible', true],
    [true, true, 'hidden', false],      // M0: a hidden tab earns nothing
    [true, false, 'visible', false],    // PF2.2: a silent preview, or no callback at all
    [true, false, 'hidden', false],
    [false, true, 'visible', false],    // a paused player's advance is a scrub
    [false, true, 'hidden', false],
    [false, false, 'visible', false],
    [false, false, 'hidden', false],
  ];
  it.each(rows)('isPlaying=%s beatsOn=%s visibility=%s -> %s', (isPlaying, beatsOn, vis, expected) => {
    visibility = vis;
    expect(creditableTick(isPlaying, beatsOn)).toBe(expected);
  });

  it('credits only the one row where all three agree', () => {
    // Stated as a count as well as a table, so a change that flipped a default and quietly made
    // two rows creditable would have to break this too.
    const creditableRows = rows.filter(([, , , expected]) => expected);
    expect(creditableRows).toHaveLength(1);
  });
});

describe('useSilentPreview', () => {
  let container: HTMLDivElement;
  let root: Root;
  let api: { silent: boolean; endIfUnmuted: (muted: boolean) => void };

  const Probe: React.FC<{ mutedPreview?: boolean }> = ({ mutedPreview }) => {
    api = useSilentPreview(mutedPreview);
    return null;
  };
  const render = (mutedPreview?: boolean) => { act(() => { root.render(<Probe mutedPreview={mutedPreview} />); }); };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    act(() => { root = createRoot(container); });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('starts silent only when the caller says it is a preview', () => {
    render(true);
    expect(api.silent).toBe(true);
    act(() => { root.unmount(); });
    act(() => { root = createRoot(container); });
    render(false);
    expect(api.silent).toBe(false);
  });

  it('an unmute ends the suppression; a re-mute does not bring it back', () => {
    render(true);
    act(() => { api.endIfUnmuted(false); });
    expect(api.silent).toBe(false);
    act(() => { api.endIfUnmuted(true); });
    expect(api.silent).toBe(false);
  });

  it('a volume change that leaves it MUTED is not an unmute', () => {
    render(true);
    act(() => { api.endIfUnmuted(true); });
    // `volumechange` also fires for a volume slider and for muting. Only an unmute is intent.
    expect(api.silent).toBe(true);
  });

  it('the caller dropping the preview flag ends it; re-asserting the flag does not restore it', () => {
    render(true);
    expect(api.silent).toBe(true);
    render(false);
    expect(api.silent).toBe(false);
    render(true);
    // Deliberate asymmetry: suppression is a starting state, not a switch. Re-asserting it
    // mid-mount would silently stop measuring a learner who is already watching.
    expect(api.silent).toBe(false);
  });
});
