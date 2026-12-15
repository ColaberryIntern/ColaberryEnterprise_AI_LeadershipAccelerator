/**
 * The demo card's two doors (2026-12-14).
 *
 * Ali asked for "an open button and a movie icon watch button". The three things worth pinning
 * are the ones a later edit would quietly break: that Watch is absent when there is nothing to
 * watch, that the card contains no anchor nested inside another anchor, and that a screen reader
 * hears "Open my demo" once rather than twice.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

// eslint-disable-next-line import/first
import DemoPreview from '../DemoPreview';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DEMO = 'https://x/cc/product-demo/';
const WATCH = 'https://x/cc/walkthrough/';

let container: HTMLDivElement;
let root: Root;

async function render(props: { url: string; videoUrl?: string | null }): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<DemoPreview {...props} />); });
}

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);

describe('DemoPreview', () => {
  it('with a walkthrough: the picture, Open, and Watch with the movie mark', async () => {
    await render({ url: DEMO, videoUrl: WATCH });
    expect(q('demo-open')!.getAttribute('href')).toBe(DEMO);
    expect(q('demo-watch')!.getAttribute('href')).toBe(WATCH);
    expect(q('demo-watch')!.textContent).toContain('Watch the walkthrough');
    expect(q('movie-icon')).not.toBeNull();
  });

  it('with no walkthrough: Open stands alone and no empty Watch button is drawn', async () => {
    await render({ url: DEMO, videoUrl: null });
    expect(q('demo-open')).not.toBeNull();
    expect(q('demo-watch')).toBeNull();
    expect(q('movie-icon')).toBeNull();
  });

  it('treats a missing videoUrl the same as an absent one', async () => {
    await render({ url: DEMO });
    expect(q('demo-watch')).toBeNull();
  });

  it('nests no anchor inside another anchor, which browsers would silently unnest', async () => {
    await render({ url: DEMO, videoUrl: WATCH });
    for (const a of Array.from(container.querySelectorAll('a'))) {
      expect(a.parentElement?.closest('a')).toBeNull();
    }
  });

  it('announces Open once: the picture link is hidden and out of the tab order', async () => {
    await render({ url: DEMO, videoUrl: WATCH });
    const picture = q('demo-preview-picture')!;
    expect(picture.getAttribute('aria-hidden')).toBe('true');
    expect(picture.getAttribute('tabindex')).toBe('-1');
    const reachable = Array.from(container.querySelectorAll('a'))
      .filter((a) => a.getAttribute('aria-hidden') !== 'true')
      .map((a) => a.textContent?.trim());
    expect(reachable).toEqual(['Open my demo →', 'Watch the walkthrough']);
  });

  it('opens both doors in a new tab, with rel that cannot be used to reach back', async () => {
    await render({ url: DEMO, videoUrl: WATCH });
    for (const id of ['demo-open', 'demo-watch']) {
      expect(q(id)!.getAttribute('target')).toBe('_blank');
      expect(q(id)!.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });

  it('keeps the miniature decorative: hidden, untabbable, sandboxed to scripts only', async () => {
    await render({ url: DEMO, videoUrl: WATCH });
    const frame = container.querySelector('iframe')!;
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.getAttribute('tabindex')).toBe('-1');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('src')).toBe(DEMO);
  });

  it('gives both buttons a touch target tall enough to hit on a phone', async () => {
    await render({ url: DEMO, videoUrl: WATCH });
    for (const id of ['demo-open', 'demo-watch']) {
      expect((q(id) as HTMLElement).style.minHeight).toBe('44px');
    }
  });

  it('hides the movie mark from assistive technology: the words beside it already say it', async () => {
    await render({ url: DEMO, videoUrl: WATCH });
    expect(q('movie-icon')!.getAttribute('aria-hidden')).toBe('true');
    expect(q('movie-icon')!.getAttribute('focusable')).toBe('false');
  });
});
