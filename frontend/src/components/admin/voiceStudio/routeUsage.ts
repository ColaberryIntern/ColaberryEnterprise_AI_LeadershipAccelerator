import type { AgentCard, AgentVersion, RouteRow } from '../../../services/voiceStudioApi';
import { ENGINE_LABEL } from './voiceStudioFormat';

/**
 * AB2.1: what a route actually points at, in words. Pure; no requests.
 *
 * The facts this encodes (backend rollout/allocation.ts and directDispatch.ts):
 *   - A route names ONE version id. Publishing a version never moves a call by itself.
 *   - Publishing retires the agent's previously published version, and a route still naming a version that is
 *     not published falls back (allocation returns legacy with reason version_not_published) until someone
 *     points it at the new one.
 */

export interface VersionOption { id: string; label: string }

/** One option per agent that has a published version: the only versions a route can use for real calls. */
export function publishedOptions(agents: readonly AgentCard[]): VersionOption[] {
  return agents
    .filter((a) => a.active)
    .map((a) => ({ id: a.active!.id, label: `${a.profile.name} v${a.active!.version}, ${ENGINE_LABEL[a.active!.engine] ?? a.active!.engine}` }))
    .sort((x, y) => x.label.localeCompare(y.label));
}

export type RouteTarget =
  | { kind: 'none' }
  | { kind: 'unknown'; label: string }
  | { kind: 'published'; label: string }
  | { kind: 'not_published'; label: string };

/**
 * What a route's version id means today. An id that is not any agent's published version falls back.
 * agents null = the agent list could not be loaded, so nothing is claimed about the version.
 */
export function routeTarget(versionId: string | null, agents: readonly AgentCard[] | null): RouteTarget {
  if (!versionId) return { kind: 'none' };
  if (agents === null) return { kind: 'unknown', label: `version ${versionId.slice(0, 8)}` };
  const hit = publishedOptions(agents).find((o) => o.id === versionId);
  return hit ? { kind: 'published', label: hit.label } : { kind: 'not_published', label: `version ${versionId.slice(0, 8)}` };
}

/** Routes that name ANY version of this agent (by the agent's version ids). */
export function routesForAgent(routes: readonly RouteRow[], versions: readonly Pick<AgentVersion, 'id'>[]): RouteRow[] {
  const mine = new Set(versions.map((v) => v.id));
  return routes.filter((r) => r.version_id !== null && mine.has(r.version_id));
}

/** Modes in which a route sends real or test calls to its version (legacy, shadow and disabled do not). */
export const CARRYING_MODES: ReadonlySet<string> = new Set(['test', 'canary', 'live']);

const names = (rs: readonly RouteRow[]) => rs.map((r) => `${r.path_key} (${r.mode})`).join(', ');

/**
 * Routes whose calls the agent was carrying on `versionId` and that lose them when it stops being published:
 * they name exactly that version and are in a mode that sends calls to it.
 */
export function carryingRoutes(agentRoutes: readonly RouteRow[], versionId: string | null): RouteRow[] {
  return versionId ? agentRoutes.filter((r) => r.version_id === versionId && CARRYING_MODES.has(r.mode)) : [];
}

/** The message after a retire: routes that were sending calls to it now send them to Synthflow (legacy). */
export function retireMessage(versionNumber: number, retiredId: string, agentRoutes: readonly RouteRow[] | null): string {
  if (agentRoutes === null) return `Version ${versionNumber} retired. Routes could not be checked: look in Numbers & Routing for any that used it.`;
  const hit = carryingRoutes(agentRoutes, retiredId);
  if (hit.length === 0) return `Version ${versionNumber} retired. No route was sending calls to it.`;
  return `Version ${versionNumber} retired. Calls on ${names(hit)} now go to Synthflow (legacy) until ${hit.length === 1 ? 'it is' : 'they are'} pointed at a published version.`;
}

/**
 * The message after a publish, matching what the backend does (allocation.ts): publishing never moves a call
 * ONTO the new version, because a route names one version. It does retire the previously published version,
 * so a route that was sending calls to that one now sends them to Synthflow (allocation returns legacy for an
 * unpublished version, whatever the route's fallback column says) until it is re-pointed.
 * `previousId` is the version that was published before this one (null if none).
 */
export function publishMessage(versionNumber: number, publishedId: string, previousId: string | null, agentRoutes: readonly RouteRow[] | null): string {
  const head = `Version ${versionNumber} published. No calls move onto it until a route names it.`;
  if (agentRoutes === null) return `${head} Routes could not be checked: look in Numbers & Routing for any that used the previous version.`;
  const moved = previousId && previousId !== publishedId ? carryingRoutes(agentRoutes, previousId) : [];
  if (moved.length === 0) return `${head} Use "Use on route" to choose one.`;
  return `${head} The previous version was retired, so calls on ${names(moved)} now go to Synthflow (legacy) until you point ${moved.length === 1 ? 'it' : 'them'} at version ${versionNumber}.`;
}
