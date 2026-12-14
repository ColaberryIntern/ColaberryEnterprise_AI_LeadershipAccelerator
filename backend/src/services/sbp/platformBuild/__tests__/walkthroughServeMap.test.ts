/**
 * Which paths under a view link reach the walkthrough, and which must not.
 *
 * The serve map is the only thing standing between a signed token and the file system, so the
 * refusals matter at least as much as the three paths that work.
 */
import { resolveServePath, contentTypeFor } from '../serveMap';
import { WALKTHROUGH_VIDEO_PATH, WALKTHROUGH_CAPTIONS_PATH } from '../walkthroughVideo';

describe('resolveServePath: the walkthrough', () => {
  it('serves the player page at the directory and at index.html', () => {
    expect(resolveServePath('walkthrough/')).toEqual({ kind: 'walkthrough_page' });
    expect(resolveServePath('walkthrough/index.html')).toEqual({ kind: 'walkthrough_page' });
  });

  it('redirects the bare path so relative links inside the player resolve', () => {
    expect(resolveServePath('walkthrough')).toEqual({ kind: 'redirect', to: 'walkthrough/' });
  });

  it('serves the video and the captions at exactly one path each', () => {
    expect(resolveServePath(WALKTHROUGH_VIDEO_PATH)).toEqual({ kind: 'walkthrough_video' });
    expect(resolveServePath(WALKTHROUGH_CAPTIONS_PATH)).toEqual({ kind: 'walkthrough_captions' });
  });

  it('refuses any other name under the walkthrough folder: the paths are fixed, not a directory', () => {
    for (const p of [
      'walkthrough/other.mp4',
      'walkthrough/video.mp4.html',
      'walkthrough/nested/video.mp4',
      'walkthrough/captions.srt',
      'walkthrough/VIDEO.MP4',
    ]) {
      expect(resolveServePath(p)).toBeNull();
    }
  });

  it('still refuses traversal and backslashes once the folder exists', () => {
    expect(resolveServePath('walkthrough/../command-center/secret.js')).toBeNull();
    expect(resolveServePath('walkthrough\\video.mp4')).toBeNull();
  });

  it('leaves the three surfaces that were already there exactly as they were', () => {
    expect(resolveServePath('')).toEqual({ kind: 'cc_file', path: 'index.html' });
    expect(resolveServePath('demo/')).toEqual({ kind: 'demo_engine' });
    expect(resolveServePath('product-demo/')).toEqual({ kind: 'product_demo' });
  });
});

describe('contentTypeFor', () => {
  it('names the video and the captions by their real types', () => {
    expect(contentTypeFor(WALKTHROUGH_VIDEO_PATH)).toBe('video/mp4');
    expect(contentTypeFor(WALKTHROUGH_CAPTIONS_PATH)).toBe('text/vtt; charset=utf-8');
  });

  it('did not disturb the types that were already answered', () => {
    expect(contentTypeFor('index.html')).toBe('text/html; charset=utf-8');
    expect(contentTypeFor('command-center/app.js')).toBe('text/javascript; charset=utf-8');
    expect(contentTypeFor('demo/demo-spec.json')).toBe('application/json; charset=utf-8');
  });
});
