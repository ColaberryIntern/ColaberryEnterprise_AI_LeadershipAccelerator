import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import MayaAvatar from '../MayaAvatar';

/**
 * WS1.5: the app's global `img { height: auto }` overrides the height ATTRIBUTE, and the photo
 * is 676 x 750, so the 60 px launcher image grew to 66.6 px on load and shifted the page.
 * The size must be in the inline style, which the global rule cannot beat.
 */
describe('MayaAvatar', () => {
  it.each([32, 60])('pins width and height to %i px in the inline style, not only the attributes', (size) => {
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => { root.render(<MayaAvatar size={size} />); });
    const img = host.querySelector('img') as HTMLImageElement;
    expect(img.style.width).toBe(`${size}px`);
    expect(img.style.height).toBe(`${size}px`);
    expect(img.style.objectFit).toBe('cover');
    act(() => { root.unmount(); });
  });
});
