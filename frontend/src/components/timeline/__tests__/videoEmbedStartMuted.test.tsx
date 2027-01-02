/**
 * VideoEmbed's `muted` prop: a caller whose own click is the play intent can autoplay WITH sound.
 *
 * Before 29 Dec 2026, `autoplay` always meant a muted start (browsers reliably allow only muted
 * autoplay). The feed tile's press-to-play needs the opposite: the student pressed play, so the
 * video starts unmuted. The default must not move, because the drawer passes `autoplay` and
 * relies on it.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import VideoEmbed from '../VideoEmbed';
import { parseVideoUrl } from '../../../utils/videoEmbed';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const yt = parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
const file = parseVideoUrl('https://cdn.example.com/lesson.mp4');

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => { root = createRoot(container); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

const mount = (node: React.ReactElement) => { act(() => { root.render(node); }); };
const iframeSrc = () => (container.querySelector('iframe') as HTMLIFrameElement).src;

it('autoplay alone still starts muted (the drawer relies on this default)', () => {
  mount(<VideoEmbed source={yt} autoplay />);
  expect(iframeSrc()).toMatch(/autoplay=1/);
  expect(iframeSrc()).toMatch(/mute=1/);
});

it('autoplay with muted={false} starts with sound', () => {
  mount(<VideoEmbed source={yt} autoplay muted={false} />);
  expect(iframeSrc()).toMatch(/autoplay=1/);
  expect(iframeSrc()).not.toMatch(/mute=1/);
});

it('a direct file honors it too', () => {
  mount(<VideoEmbed source={file} autoplay muted={false} />);
  expect((container.querySelector('video') as HTMLVideoElement).muted).toBe(false);
  act(() => { root.render(<VideoEmbed key="b" source={file} autoplay />); });
  expect((container.querySelector('video') as HTMLVideoElement).muted).toBe(true);
});
