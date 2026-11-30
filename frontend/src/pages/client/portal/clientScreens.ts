/**
 * The ten client portal screens, in the approved mockup's order and groups (EP1.2). A screen appears
 * in the navigation only once it is built: each later ticket adds its key to BUILT_SCREENS.
 */
export type ScreenKey = 'home' | 'project' | 'meetings' | 'files' | 'questions' | 'proposal' | 'issues' | 'billing' | 'team' | 'training';

export interface ScreenDef { key: ScreenKey; label: string; group: 'Your project' | 'Working together' | 'Account' }

export const SCREENS: ScreenDef[] = [
  { key: 'home', label: 'Home', group: 'Your project' },
  { key: 'project', label: 'Project and demo', group: 'Your project' },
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
export const BUILT_SCREENS: ReadonlySet<ScreenKey> = new Set<ScreenKey>(['home', 'project', 'meetings', 'files', 'questions', 'proposal', 'issues', 'billing', 'team', 'training']);

export const builtScreens = (): ScreenDef[] => SCREENS.filter((s) => BUILT_SCREENS.has(s.key));

/** A URL segment to a built screen, or 'home' for anything unknown or not built yet. */
export function screenFor(segment: string | undefined): ScreenKey {
  const hit = SCREENS.find((s) => s.key === segment);
  return hit && BUILT_SCREENS.has(hit.key) ? hit.key : 'home';
}
