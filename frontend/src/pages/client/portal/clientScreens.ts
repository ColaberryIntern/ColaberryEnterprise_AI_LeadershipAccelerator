/**
 * The ten client portal screens, in the approved mockup's order and groups (EP1.2). A screen appears
 * in the navigation only once it is built: each later ticket adds its key to BUILT_SCREENS.
 */
export type ScreenKey = 'home' | 'project' | 'builds' | 'meetings' | 'files' | 'questions' | 'proposal' | 'issues' | 'billing' | 'team' | 'training';

export interface ScreenDef { key: ScreenKey; label: string; group: 'Your project' | 'Working together' | 'Account' }

export const SCREENS: ScreenDef[] = [
  { key: 'home', label: 'Home', group: 'Your project' },
  { key: 'project', label: 'Project and demo', group: 'Your project' },
  { key: 'builds', label: "Your team's builds", group: 'Your project' }, // EV1.3, Guide clients
  { key: 'meetings', label: 'Meetings', group: 'Your project' },
  { key: 'files', label: 'Files and requests', group: 'Working together' },
  { key: 'questions', label: 'Discovery questions', group: 'Working together' },
  { key: 'proposal', label: 'Proposal and decisions', group: 'Working together' },
  { key: 'issues', label: 'Feedback and issues', group: 'Working together' },
  { key: 'billing', label: 'Contract and billing', group: 'Account' },
  { key: 'team', label: 'Team and access', group: 'Account' },
  { key: 'training', label: 'AI training', group: 'Account' },
];

/** Screens that exist so far. EP1.3 adds 'project', EP1.5 'files', EP1.6 'meetings', EP1.7 'team', EP2.1 'questions', EP2.2 'proposal', EP2.5 'issues', EP3.1 'billing', EP3.2 'training' (all ten). */
export const BUILT_SCREENS: ReadonlySet<ScreenKey> = new Set<ScreenKey>(['home', 'project', 'builds', 'meetings', 'files', 'questions', 'proposal', 'issues', 'billing', 'team', 'training']);

/** Without a list from the server (an older server) the Build set, as before EV1.2. */
const DEFAULT_ALLOWED: readonly string[] = ['home', 'project', 'meetings', 'files', 'questions', 'proposal', 'issues', 'billing', 'team', 'training'];

/**
 * EV1.2 (Ali Q3 A): the built screens this client signed up for, in mockup order. `allowed` comes from portal-status;
 * the server refuses (404) any screen outside it, so this only keeps the navigation honest.
 */
export const builtScreens = (allowed: readonly string[] = DEFAULT_ALLOWED): ScreenDef[] =>
  SCREENS.filter((s) => BUILT_SCREENS.has(s.key) && (s.key === 'home' || allowed.includes(s.key)));

/** A URL segment to one of this client's screens, or 'home' for anything unknown, not built or not theirs. */
export function screenFor(segment: string | undefined, allowed: readonly string[] = DEFAULT_ALLOWED): ScreenKey {
  const hit = builtScreens(allowed).find((s) => s.key === segment);
  return hit ? hit.key : 'home';
}
