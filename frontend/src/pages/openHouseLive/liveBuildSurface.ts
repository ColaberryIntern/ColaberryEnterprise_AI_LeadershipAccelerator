/**
 * Open House live build: which single surface a deck slide shows, and what to say until it exists.
 *
 * The deck has one slide per built surface (the Video, the Product Demo, the Command Center). Each frames
 * /open-house/live/:sessionId?view=screen&show=<surface>. That frame polls the build and swaps from a
 * waiting card to the surface itself the moment its link appears, so the presenter never reloads.
 * Pure: no I/O, unit tested.
 */
import type { LiveBuildBuild } from './liveBuildApi';

export type SurfaceKey = 'video' | 'product-demo' | 'command-center' | 'demo';

export const SURFACE_NAMES: Record<SurfaceKey, string> = {
  video: 'the Video',
  'product-demo': 'the Product Demo',
  'command-center': 'the Command Center',
  demo: 'the Demo',
};

export function parseSurface(v: string | null): SurfaceKey | null {
  return v === 'video' || v === 'product-demo' || v === 'command-center' || v === 'demo' ? v : null;
}

export type SurfaceView =
  | { kind: 'ready'; url: string }
  | { kind: 'waiting'; headline: string; detail: string }
  | { kind: 'failed'; headline: string; detail: string };

/** The link for one surface, if the build has it. Product demo falls back to the demo for older builds. */
export function surfaceUrl(build: LiveBuildBuild, key: SurfaceKey): string | null {
  switch (key) {
    case 'video': return build.walkthrough_video_url ?? null;
    case 'product-demo': return build.product_demo_url ?? build.demo_url ?? null;
    case 'command-center': return build.command_center_url ?? null;
    case 'demo': return build.demo_url ?? null;
    default: return null;
  }
}

export function surfaceView(build: LiveBuildBuild, key: SurfaceKey): SurfaceView {
  const name = SURFACE_NAMES[key];
  const url = surfaceUrl(build, key);
  if (url) return { kind: 'ready', url };
  if (build.state === 'failed') {
    return { kind: 'failed', headline: 'The build stopped.', detail: 'The team will finish it and share the link after the session.' };
  }
  if (build.state === 'none') {
    return { kind: 'waiting', headline: `${name.charAt(0).toUpperCase()}${name.slice(1)} appears here once the room approves the build.`, detail: 'Vote on the ten questions, approve the answers, and the platform starts building.' };
  }
  if (build.state === 'planning') {
    return { kind: 'waiting', headline: `Writing the build plan for ${name}...`, detail: 'It appears on this slide by itself the moment it is ready.' };
  }
  if (key === 'video' && build.state === 'ready') {
    return { kind: 'waiting', headline: 'Recording the video walkthrough...', detail: 'The product is built; the narrated video is made from it next and appears here by itself.' };
  }
  return { kind: 'waiting', headline: `Building ${name}...`, detail: 'It appears on this slide by itself the moment it is ready.' };
}
