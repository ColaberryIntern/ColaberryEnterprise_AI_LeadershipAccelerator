import { parseSurface, surfaceUrl, surfaceView } from '../liveBuildSurface';
import type { LiveBuildBuild } from '../liveBuildApi';

const base: LiveBuildBuild = { state: 'none', project_id: null, command_center_url: null, demo_url: null, product_demo_url: null, walkthrough_video_url: null, link_expires_at: null };

describe('liveBuildSurface', () => {
  it('parses only the known surfaces', () => {
    expect(parseSurface('video')).toBe('video');
    expect(parseSurface('product-demo')).toBe('product-demo');
    expect(parseSurface('command-center')).toBe('command-center');
    expect(parseSurface('evil')).toBeNull();
    expect(parseSurface(null)).toBeNull();
  });

  it('waits before the build, and fails plainly when the build stopped', () => {
    expect(surfaceView(base, 'video').kind).toBe('waiting');
    expect(surfaceView({ ...base, state: 'building' }, 'command-center')).toMatchObject({ kind: 'waiting', headline: 'Building the Command Center...' });
    expect(surfaceView({ ...base, state: 'failed' }, 'product-demo').kind).toBe('failed');
  });

  it('shows each surface the moment its own link exists, independently of the others', () => {
    const ready = { ...base, state: 'ready' as const, command_center_url: '/api/platform-view/t/', demo_url: '/api/platform-view/t/demo/', product_demo_url: '/api/platform-view/t/product-demo/' };
    expect(surfaceView(ready, 'command-center')).toEqual({ kind: 'ready', url: '/api/platform-view/t/' });
    expect(surfaceView(ready, 'product-demo')).toEqual({ kind: 'ready', url: '/api/platform-view/t/product-demo/' });
    expect(surfaceView(ready, 'video')).toMatchObject({ kind: 'waiting', headline: 'Recording the video walkthrough...' });
    expect(surfaceView({ ...ready, walkthrough_video_url: '/api/platform-view/t/walkthrough/' }, 'video')).toEqual({ kind: 'ready', url: '/api/platform-view/t/walkthrough/' });
  });

  it('a build without a product demo shows its demo on the Product Demo slide; an old backend without the fields still works', () => {
    const old = { state: 'ready', project_id: 'p', command_center_url: '/c/', demo_url: '/c/demo/', link_expires_at: null } as LiveBuildBuild;
    expect(surfaceUrl(old, 'product-demo')).toBe('/c/demo/');
    expect(surfaceUrl(old, 'video')).toBeNull();
  });
});
