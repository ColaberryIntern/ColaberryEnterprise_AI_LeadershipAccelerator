/**
 * The workspace preview folded into /free-workspace from Aleem's try.html (kit
 * src/content/try.json, `workspace` section). EVERY FIGURE AND NAME HERE IS SAMPLE DATA: the same
 * sample team the live workspace (/try, ManagementPreviewPage) opens on. Each card that shows
 * them carries a visible "Sample data" label; TryV2.test.tsx fails on a figure outside one.
 *
 * Changed from his JSON (WS2.6-doc-notes.md):
 *   - "Click a name / Click anyone to drill in" is dropped: nothing here is clickable, unlike in
 *     the workspace itself. "Real events:" becomes "The events the workspace records:", because
 *     on this page they are sample events.
 *   - The forecast's "by November 2026" is dropped: the date has passed, and a sample forecast
 *     dated in the past reads as a broken one.
 */

/** Where this page's links go: live destinations, never Aleem's .html files. */
export const FW_LINKS = {
  home: '/',
  platform: '/platform',
  /** The real workspace. Every "open the workspace" button on live goes here. */
  workspace: '/try',
  pricing: '/pricing',
  services: '/services',
  /** Live's "Map an opportunity instead" (redirects to /demo-pilot, keeping the query). */
  opportunity: '/lab',
} as const;

/**
 * The banner the workspace shows above its sample, as it reads today (ManagementPreviewPage, W21),
 * without its last sentence ("Create it to fill this with your team's live progress."), which is
 * about the workspace's own button. His banner quoted the August wording.
 */
export const PREVIEW_BANNER = {
  badge: 'Preview',
  text: 'Preview with sample data, shaped to the real metrics we capture. Your account gives you both '
    + 'the learner experience and this management dashboard, no credit card.',
} as const;

export interface TrajectoryStat {
  readonly value: string;
  readonly label: string;
  readonly meta: string;
}

export const TRAJECTORY = {
  eyebrow: 'Engineer Readiness trajectory',
  title: 'Your company, on the rise in AI',
  flag: 'Accelerating · top 12% by velocity',
  value: '63%',
  delta: '+18 pts avg readiness in 8 weeks',
  text: 'Average Engineer Readiness across your team, from validated evidence, evaluations passed, and competency confidence. The line tracks Builder XP shipped per week.',
  chartLabel: 'Engineer Readiness trajectory: from 45% to 63% over 8 weeks',
  from: ['45%', '8 weeks ago'],
  to: ['63%', 'Today'],
  fine: 'Forecast: at your current Builder-XP velocity, 3 members clear their next promotion gate, adding an estimated 2 new Architects and 30+ shipped artifacts. The start and end of the line are the figures above; the curve between them is drawn for illustration.',
} as const;

export const TRAJECTORY_STATS: readonly TrajectoryStat[] = [
  { value: '63%', label: 'Avg Engineer Readiness', meta: '+18 in 8 wks' },
  { value: '1,640', label: 'Builder XP / week (velocity)', meta: '▲ 9% vs prior' },
  { value: '12', label: 'Evidence shipped this week', meta: '▲ 4' },
  { value: '17', label: 'Projects & artifacts shipped', meta: '+5 this week' },
  { value: '86%', label: 'Live-session attendance', meta: '▲ 11 pts' },
  { value: '9', label: 'Evaluations passed this month', meta: '▲ 4' },
];

export interface FeedItem {
  readonly initials: string;
  readonly name: string;
  readonly kind: string;
  readonly when: string;
  readonly what: string;
}

export const FEED = {
  title: 'Team accomplishments',
  lead: 'The events the workspace records: promotions, validated evidence, evaluations passed, artifacts shipped, streaks.',
  items: [
    { initials: 'AR', name: 'Ava Rivera', kind: 'Promotion', when: 'Today', what: 'promoted to Architect (rank 8): cleared the final evidence + AI-approval gate' },
    { initials: 'MO', name: 'Maya Osei', kind: 'Artifact', when: 'Today', what: 'shipped a portfolio artifact: campaign-brief generator, +80 Builder XP' },
    { initials: 'KI', name: 'Kenji Ito', kind: 'Evidence', when: 'Yesterday', what: 'logged validated evidence (github PR), 2 of 3 toward Architect' },
    { initials: 'JP', name: 'Jordan Park', kind: 'Evaluation', when: 'Yesterday', what: 'passed the Multi-agent evaluation (86%), knowledge up +16 vs pre-check' },
    { initials: 'RA', name: 'Rahul Ahmed', kind: 'Streak', when: '2 days ago', what: 'hit a 7-day build streak' },
    { initials: 'SK', name: 'Sana Kaur', kind: 'Growth', when: '2 days ago', what: 'most improved: pre-check 14 to evaluation 34 this week' },
  ] as readonly FeedItem[],
} as const;

export interface RosterPerson {
  readonly initials: string;
  readonly name: string;
  readonly team: string;
  /** Engineer Readiness, percent (0 to 100). */
  readonly ready: number;
  readonly velocity: string;
  readonly level: string;
  readonly points: string;
}

export const ROSTER = {
  title: 'Where your team sits',
  lead: 'Builder level, Engineer Readiness, and Builder-XP velocity.',
  people: [
    { initials: 'AR', name: 'Ava Rivera', team: 'Operations', ready: 92, velocity: '+210 bXP/wk', level: 'Architect', points: '1,050 pts' },
    { initials: 'KI', name: 'Kenji Ito', team: 'Finance', ready: 78, velocity: '+180 bXP/wk', level: 'Architect Candidate', points: '860 pts' },
    { initials: 'JP', name: 'Jordan Park', team: 'Finance', ready: 44, velocity: '+160 bXP/wk', level: 'Developer', points: '530 pts' },
    { initials: 'MO', name: 'Maya Osei', team: 'Marketing', ready: 38, velocity: '+145 bXP/wk', level: 'Developer', points: '505 pts' },
    { initials: 'RA', name: 'Rahul Ahmed', team: 'Operations', ready: 31, velocity: '+130 bXP/wk', level: 'Practitioner', points: '370 pts' },
    { initials: 'SK', name: 'Sana Kaur', team: 'Support', ready: 12, velocity: '+95 bXP/wk', level: 'Junior Builder', points: '205 pts' },
    { initials: 'LG', name: 'Lia Gomez', team: 'Marketing', ready: 4, velocity: '+60 bXP/wk', level: 'Builder', points: '70 pts' },
  ] as readonly RosterPerson[],
} as const;

/** The hero picture's manager card (kit free-workspace.json `visual.manager`). */
export const DUO_MANAGER = {
  value: '63%',
  label: 'avg engineer readiness',
  stats: [['1,640', 'Builder XP / week'], ['12', 'Evidence shipped this week']] as readonly (readonly [string, string])[],
} as const;

/** The hero picture's learner menu (kit free-workspace.json `visual.learner`), [label, icon]. */
export const DUO_LEARNER: readonly (readonly [string, string])[] = [
  ['Today', 'i-cal'], ['Path', 'i-route'], ['Schedule', 'i-clock'], ['Projects', 'i-build'],
  ['Classroom', 'i-cap'], ['Cert Prep', 'i-badge'], ['Community', 'i-team'],
];
