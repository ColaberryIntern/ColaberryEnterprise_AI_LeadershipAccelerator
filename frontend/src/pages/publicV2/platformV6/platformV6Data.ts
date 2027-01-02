/**
 * The words and the sample figures of Aleem's Platform page (kit src/content/platform.json,
 * rendered as src/pages/platform.html), held as data so the bands stay small.
 *
 * NOTHING HERE IS INVENTED BY THIS REPO. Every string and number is his, and his copy is the
 * live page's copy word for word (the V2 page carried the same four role views, the same rollout
 * rows and the same repository rows). Where his numbers differ from the V2 page (the rollout
 * bars: his 100/60/35/0, the V2 page's 100/72/45/12), his are used: the ticket keeps the figures
 * as he made them.
 *
 * EVERY FIGURE IS SAMPLE DATA, AND THE PAGE SAYS SO. Each picture that carries a figure renders
 * inside an `.lp-art` card whose head shows a visible "Sample data" badge (Ali, 2026-12-29, Q3 A).
 * PlatformV2.test.tsx walks the rendered page and fails on any figure outside such a card that is
 * not one of the named exceptions there.
 *
 * Every link on his page, rewritten from his flat file names to the live addresses (kit
 * docs/AGENT_BRIEF.md section 3). The hero's first button keeps the live destination (/try).
 */
export const PLATFORM_ROUTE = '/platform';

export const PLATFORM_LINKS = {
  home: '/',
  workspace: '/try',
  inside: '#inside',
} as const;

/** One of his "what each role sees" sections, the words beside the picture. */
export interface RoleView {
  readonly n: string;
  readonly label: string;
  readonly title: string;
  readonly text: string;
  readonly points: readonly (readonly [string, string])[];
}

export const ROLE_VIEWS: readonly RoleView[] = [
  {
    n: '1',
    label: 'For leaders',
    title: 'Every department, its processes, and the return.',
    text: 'Each leader sees their shortlist, what is in pilot, what is automated, and the ROI case behind each one, tied back to what the budget was approved to achieve.',
    points: [
      ['ROI case per process', 'The baseline and the target, written down before the build.'],
      ['No status meetings', 'Where every department stands, without asking anyone.'],
    ],
  },
  {
    n: '2',
    label: 'For project tracking',
    title: 'Every project, every owner, every due date.',
    text: 'Releases, stories and dates come from the same plan the build runs on, so a slipped date shows up the day it slips, not at month end.',
    points: [
      ['Requirements to stories', 'Each one traceable to the process it automates.'],
      ['Built for weekly scrum', 'The agenda writes itself from what moved.'],
    ],
  },
  {
    n: '3',
    label: 'For proof',
    title: 'Done is confirmed from the work, not claimed.',
    text: 'The platform reads the repository your team connects and checks each acceptance criterion against a real commit before a story counts.',
    points: [
      ['Evidence from commits', 'Nothing turns green until something real reports in.'],
      ['In your environment', 'Your repo, your data, your approval rules.'],
    ],
  },
  {
    n: '4',
    label: 'For your people',
    title: 'Watch your team become AI builders.',
    text: 'Training progress, evaluations passed and things shipped, attached to each person. Readiness is computed from evidence, not attendance.',
    points: [
      ['The 12-week FDE path', 'Every learner’s progress in one view, for your FDE and you.'],
      ['A cohort that can see itself', 'People compare approaches and help each other.'],
    ],
  },
];

export type RolloutStatus = 'ok' | 'build' | 'pilot' | 'next';

/** His rollout rows: department, leader, process, bar length (a share of the track), status. */
export const ROLLOUT: readonly (readonly [string, string, string, number, string, RolloutStatus])[] = [
  ['Finance', 'CFO', 'Invoice matching', 100, 'Automated', 'ok'],
  ['Finance', 'CFO', 'Month-end close prep', 60, 'Building', 'build'],
  ['Operations', 'COO', 'Order exception triage', 35, 'Pilot', 'pilot'],
  ['Support', 'VP Support', 'Ticket routing', 0, 'Next', 'next'],
];

/** His badge for each rollout status (kit tools/components.py, the rollout table's `kind` map). */
export const STATUS_BADGE: Readonly<Record<RolloutStatus, readonly [string, string]>> = {
  ok: ['b-badge b-badge--success', 'i-ok'],
  build: ['b-badge c-badge--accent', 'i-build'],
  pilot: ['b-badge b-badge--warning', 'i-flask'],
  next: ['b-badge b-badge--neutral', 'i-clock'],
};

/** His build schedule: label, start and width as shares of the track. */
export const SCHEDULE: readonly (readonly [string, number, number])[] = [
  ['Release 1 · intake', 0, 34],
  ['Release 2 · matching', 22, 40],
  ['Release 3 · approvals', 48, 30],
  ['Release 4 · reporting', 70, 26],
];

/** His repository rows. One criterion is deliberately pending. */
export const COMMITS: readonly (readonly [string, string, string, boolean])[] = [
  ['a41f9c2', 'Route low-confidence orders to the human queue', 'AC-3', true],
  ['7be0d13', 'Audit log for every model decision', 'AC-5', true],
  ['19c44ae', 'Normalize vendor codes on intake', 'AC-1', true],
  ['e02d7b8', 'Eval set for edge-case orders', 'AC-6', false],
];
