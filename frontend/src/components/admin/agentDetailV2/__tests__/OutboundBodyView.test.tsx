/**
 * TEST STYLE: this repo has no `@testing-library/react`; frontend suites drive React through
 * `createRoot` and `act`. Matching the sibling suites rather than adding a dependency.
 *
 * What these tests exist to pin is the SANDBOX, not the layout.
 *
 * Rendering agent-composed HTML inside the admin app is only acceptable because the frame it goes
 * into can do nothing: no scripts, no same-origin access, no forms, no navigation. A future change
 * that adds `allow-scripts` so that something in an email works, or that swaps the iframe for
 * `dangerouslySetInnerHTML` to simplify, would hand a composing agent the admin session. These
 * tests fail loudly if either happens.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import OutboundBodyView from '../OutboundBodyView';

// Sibling suites set this; without it React warns on every act() call and buries real output.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BODY = '<!DOCTYPE html><html><body><p>Hi Derek,</p><a href="https://example.com">here</a></body></html>';
const HASH = 'ced008e06871baa5deadbeef';

let container: HTMLDivElement;
let root: Root;

async function mount(ui: React.ReactElement): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(ui);
  });
}

async function click(el: Element | null): Promise<void> {
  await act(async () => { (el as HTMLElement).click(); });
}

function buttonNamed(re: RegExp): HTMLButtonElement | null {
  return (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[])
    .find((b) => re.test(b.textContent || '')) ?? null;
}

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

describe('OutboundBodyView', () => {
  it('renders the email in a frame that is allowed to do nothing', async () => {
    await mount(<OutboundBodyView body={BODY} bodyHash={HASH} channel="email" />);

    const frame = container.querySelector('iframe');
    expect(frame).not.toBeNull();
    // An EMPTY sandbox is the whole point: every capability withheld. The attribute present but
    // carrying any token would re-grant something.
    expect(frame!.getAttribute('sandbox')).toBe('');
    expect(frame!.getAttribute('srcdoc')).toBe(BODY);
    // No `src`: the frame must never load a document of its own from anywhere.
    expect(frame!.getAttribute('src')).toBeNull();
  });

  it('never injects the body as live markup into this document', async () => {
    await mount(<OutboundBodyView body={BODY} bodyHash={HASH} channel="email" />);

    // Were the body injected rather than framed, this paragraph would be a real node here.
    expect(container.querySelector('p')?.textContent).not.toBe('Hi Derek,');
    expect(container.querySelector('a[href="https://example.com"]')).toBeNull();
  });

  it('shows the exact bytes when asked, and they are the bytes', async () => {
    await mount(<OutboundBodyView body={BODY} bodyHash={HASH} channel="email" />);

    await click(buttonNamed(/exact bytes/i));

    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    expect(pre!.textContent).toContain('<p>Hi Derek,</p>');
    // The HTML is TEXT in this view. If it had been injected, the <p> would be an element.
    expect(pre!.querySelector('p')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('returns to the render after showing the source', async () => {
    await mount(<OutboundBodyView body={BODY} bodyHash={HASH} channel="email" />);

    await click(buttonNamed(/exact bytes/i));
    await click(buttonNamed(/as they will see it/i));

    expect(container.querySelector('iframe')).not.toBeNull();
  });

  it('opens on the bytes for a channel that has nothing to render, and offers no toggle', async () => {
    await mount(<OutboundBodyView body="plain text message" bodyHash={HASH} channel="sms" />);

    expect(container.querySelector('pre')!.textContent).toBe('plain text message');
    expect(container.querySelector('iframe')).toBeNull();
    expect(buttonNamed(/as they will see it/i)).toBeNull();
  });

  it('keeps the body hash visible, because it is what the server re-checks', async () => {
    await mount(<OutboundBodyView body={BODY} bodyHash={HASH} channel="email" />);
    expect(container.textContent).toContain(HASH.slice(0, 16));
  });

  it('says plainly that links in the preview do not work', async () => {
    await mount(<OutboundBodyView body={BODY} bodyHash={HASH} channel="email" />);
    expect(container.textContent).toMatch(/links here are\s+inert/i);
  });
});
