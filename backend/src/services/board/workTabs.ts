import { repoLine, type BoardStory, type PromptContext } from './boardStories';

/**
 * The intern's three kinds of work tab (AB3.1-AB3.3, CC-20261205-sch1; SYNAPSE_AGENT_BUILDER_PROCESS.html sections 3 to 5,
 * Ali 2026-12-08). A work tab is a Claude Code tab SYNAPSE opens with the instructions already in it:
 *
 *   story000    STORY-000, the Command Center         opens once the intern is linked to a domain (they are, or there is no tab)
 *   research    RESEARCH-1 to 5 + the Legacy plan     opens once STORY-000 is verified
 *   capability  all of L0 to L4 for one capability    opens once the manager and Ali approved it, and no OTHER capability is
 *                                                     still being built (one at a time; it counts as finished once Delivered)
 *
 * Each tab has a stable id (wt:<domain>:story000, wt:<domain>:research, wt:<domain>:cap:<proposal id>), which the board uses
 * as the tab's marker: a second Start goes to the same tab, and a closed one reopens with the same instructions.
 *
 * The tracker reads the student_tasks rows as they are (the ladder generator never deletes them and proof still lands per
 * story); a stage is done only when every story under it is verified. Pure: data in, tabs out. The gates are enforced here
 * (open=false + why) and the board refuses a Start the server did not open.
 */
export type WorkTabKind = 'story000' | 'research' | 'capability';
export type StageKey = 'L0' | 'L1' | 'L2' | 'L3' | 'L4';
export interface TrackerStage { key: StageKey; label: string; state: 'done' | 'current' | 'todo'; stories: number; verified: number }
export interface WorkTab {
  id: string;
  kind: WorkTabKind;
  title: string;
  open: boolean;
  /** Why Start is refused, in words the intern can act on. Null when it is open. */
  why: string | null;
  finished: boolean;
  prompt: string;
  proposalId: string | null;
  capabilityKey: string | null;
  tracker: TrackerStage[] | null;
  /** The stage being worked ('L2'), 'done' when L4 is verified, null when there is no ladder yet. */
  stage: string | null;
  /** Why the build is paused, or null. */
  paused: string | null;
  /** STORY-000 only: its student_tasks id (the workstation link) and whether it is verified. */
  storyTaskId: string | null;
}
export interface CapabilityLike {
  id: string; capabilityKey: string; title: string; status: string; source: string; createdAt: string; pausedNote: string | null;
  decisions: ReadonlyArray<{ stage: string; verdict: string; note: string; decidedAt: string }>;
}

/** Section 5: what each stage is, as the intern reads it. */
export const STAGES: ReadonlyArray<{ key: StageKey; label: string; what: string }> = Object.freeze([
  { key: 'L0', label: 'Scope', what: 'Write the scope sheet. If the app has no screen for this job yet, file the ask for one. Evidence: the scope sheet in the repo.' },
  { key: 'L1', label: 'By hand', what: 'Do the job yourself once, the way the agent will. Evidence: the by-hand run, recorded.' },
  { key: 'L2', label: 'In the app', what: 'Do the same job through the product\'s screen, no agent. Evidence: the in-app run, recorded.' },
  { key: 'L3', label: 'Tool request', what: 'Ask for the tool the agent needs, with the L1/L2 evidence attached. It goes to your manager first, then Ali. Evidence: the tool granted.' },
  { key: 'L4', label: 'Agent, watched', what: 'The agent does the job; you watch and confirm. Evidence: a watched run that matches L1. Then your manager confirms it does the job.' },
]);

export const RESEARCH_SUFFIXES = ['RESEARCH-1-SYSTEM-CLASSES', 'RESEARCH-2-AGENT-ANATOMY', 'RESEARCH-3-ROLE-AND-DA-TRANSITION',
  'RESEARCH-4-MANAGER-INTERVIEW', 'RESEARCH-5-THREE-PROPOSED-TASKS', 'LEGACY-MIGRATION-PLAN'] as const;

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const day = (iso: string): string => iso.slice(0, 10);

/** `admissions.lead_triage` -> the story prefix `admissions.CAP.lead_triage.` (builderPathStories' own rule). */
export function capabilityStoryPrefix(domainKey: string, capabilityKey: string): string {
  return `${domainKey}.CAP.${capabilityKey.split('.').slice(1).join('.')}.`;
}

/** The L0 to L4 tracker of one capability, from its ladder stories. Null when it has no ladder stories (a custom capability). */
export function trackerFor(domainKey: string, capabilityKey: string, stories: readonly BoardStory[]): TrackerStage[] | null {
  const prefix = capabilityStoryPrefix(domainKey, capabilityKey);
  const mine = stories.filter((s) => (s.storyId ?? '').startsWith(prefix));
  if (!mine.length) return null;
  let current = false;
  return STAGES.map(({ key, label }) => {
    const list = mine.filter((s) => (s.storyId ?? '').slice(prefix.length).startsWith(`${key}-`));
    const verified = list.filter((s) => s.verified).length;
    const done = list.length > 0 && verified === list.length;
    const state: TrackerStage['state'] = done ? 'done' : current ? 'todo' : 'current';
    if (!done) current = true;
    return { key, label, state, stories: list.length, verified };
  });
}

/** 'L2', 'done', or null. */
export const stageOf = (t: TrackerStage[] | null): string | null => (!t ? null : t.find((s) => s.state === 'current')?.key ?? 'done');

const storyLine = (s: BoardStory, i: number, now: BoardStory | undefined): string =>
  `  ${i + 1}. ${s.storyId}${s.verified ? ' (done)' : s === now ? ' (this one now)' : ''}: ${clip(s.title, 140)}`;

export function researchPrompt(domainKey: string, list: readonly BoardStory[], repos: PromptContext['repos']): string {
  const now = list.find((s) => !s.verified);
  return [
    `Research for the ${domainKey} agent domain: ${list.length} deliverables, in this order. All of them are in this one tab.`,
    ...list.map((s, i) => storyLine(s, i, now)),
    repoLine(repos),
    'Work them in order. Done means, for each: a commit whose message names its story id, and .colaberry/progress.json updated, then push or Sync so Enterprise verifies it.',
    'RESEARCH-4 is the 30-minute manager interview: set it up with your manager through Online now on the Enterprise tab.',
    'RESEARCH-5 ends docs/discovery/05-three-proposed-tasks.md with a ```capabilities block (its story text says how); then press "Fill from my research" on the Enterprise tab.',
    'If I need something from Ali or Kes, help me file it from the Tab Board (Enterprise tab), not by email.',
  ].join('\n');
}

export function capabilityPrompt(domainKey: string, c: CapabilityLike, stories: readonly BoardStory[], repos: PromptContext['repos']): string {
  const prefix = capabilityStoryPrefix(domainKey, c.capabilityKey);
  const mine = stories.filter((s) => (s.storyId ?? '').startsWith(prefix));
  const now = mine.find((s) => !s.verified);
  const finalOk = [...c.decisions].reverse().find((d) => d.stage === 'final' && d.verdict === 'approve');
  const mgrOk = [...c.decisions].reverse().find((d) => d.stage === 'manager' && d.verdict === 'approve');
  const mgrNote = [...c.decisions].reverse().find((d) => (d.stage === 'manager' || d.stage === 'handover') && d.note.trim());
  const lines = [
    `Capability: ${clip(c.title, 160)} (${c.capabilityKey}) for the ${domainKey} agent domain.`,
    `Approved: ${c.source === 'manager' ? 'requested by your manager' : mgrOk ? `your manager on ${day(mgrOk.decidedAt)}` : 'no manager step for this domain'}, then Ali${finalOk ? ` on ${day(finalOk.decidedAt)}` : ''}.`,
    `Manager's note: ${mgrNote ? clip(mgrNote.note.trim(), 600) : 'none'}.`,
  ];
  if (c.pausedNote) lines.push(`PAUSED: ${clip(c.pausedNote, 400)}. Do not start new work on it until it is resumed; ask your manager on Online now.`);
  lines.push('', 'All five stages are in this one tab. Work them in order; each ticks only when its evidence verifies.');
  for (const st of STAGES) {
    const list = mine.filter((s) => (s.storyId ?? '').slice(prefix.length).startsWith(`${st.key}-`));
    lines.push(`${st.key} · ${st.label}: ${st.what}`);
    for (const s of list) lines.push(`    ${s.storyId}${s.verified ? ' (done)' : s === now ? ' (this one now)' : ''}: ${clip(s.title, 120)}`);
  }
  if (!mine.length) lines.push('', 'This capability has no ladder stories on your project yet: ask Ali on the Enterprise tab to add them before you start L0.');
  lines.push('', repoLine(repos),
    'Done means, for each story: a commit whose message names its story id, and .colaberry/progress.json updated, then push or Sync so Enterprise verifies it.',
    'If you need a tool or a change, file it from this capability\'s card on the Enterprise tab (Ask for a tool or a change), so it is tied to this capability. Tool requests go to your manager first, then Ali.');
  return lines.join('\n');
}

/**
 * Every work tab for one domain. stories: the project's student_tasks as board stories; caps: the domain's proposals (only
 * approved and delivered ones become tabs); story000Prompt: the existing STORY-000 story prompt (storyPrompt).
 */
export function buildWorkTabs(domainKey: string, stories: readonly BoardStory[], caps: readonly CapabilityLike[], repos: PromptContext['repos'],
  story000Prompt: (s: BoardStory) => string): WorkTab[] {
  const base = { proposalId: null, capabilityKey: null, tracker: null, stage: null, paused: null, storyTaskId: null };
  const out: WorkTab[] = [];
  const s000 = stories.find((s) => s.storyId === `${domainKey}.STORY-000`);
  out.push(s000
    ? { ...base, id: `wt:${domainKey}:story000`, kind: 'story000', title: 'STORY-000 · Build your Command Center', open: true, why: null, finished: s000.verified, prompt: story000Prompt(s000), storyTaskId: s000.id }
    : { ...base, id: `wt:${domainKey}:story000`, kind: 'story000', title: 'STORY-000 · Build your Command Center', open: false, why: 'STORY-000 is not on your project yet. Ask Ali or Kes to link it.', finished: false, prompt: '' });

  const research = RESEARCH_SUFFIXES.map((x) => stories.find((s) => s.storyId === `${domainKey}.${x}`)).filter((s): s is BoardStory => !!s);
  const rOpen = !!s000?.verified && research.length > 0;
  out.push({ ...base, id: `wt:${domainKey}:research`, kind: 'research', title: `Research · ${research.filter((s) => s.verified).length} of ${research.length} verified`,
    open: rOpen, finished: research.length > 0 && research.every((s) => s.verified),
    why: rOpen ? null : !s000?.verified ? 'Research opens once STORY-000 is verified: finish your Command Center first.' : 'The research stories are not on your project yet. Ask Ali or Kes.',
    prompt: research.length ? researchPrompt(domainKey, research, repos) : '' });

  const building = caps.filter((c) => c.status === 'approved').sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const active = building[0];
  for (const c of [...building, ...caps.filter((x) => x.status === 'delivered')]) {
    const tracker = trackerFor(domainKey, c.capabilityKey, stories);
    const delivered = c.status === 'delivered';
    const open = delivered || c === active;
    out.push({ ...base, id: `wt:${domainKey}:cap:${c.id}`, kind: 'capability', title: c.title, open, finished: delivered,
      why: open ? null : `One capability at a time: "${clip(active.title, 80)}" is still being built. Its tab opens this one's once your manager confirms it does the job.`,
      prompt: capabilityPrompt(domainKey, c, stories, repos), proposalId: c.id, capabilityKey: c.capabilityKey, tracker,
      stage: delivered ? 'done' : stageOf(tracker), paused: c.pausedNote });
  }
  return out;
}

/**
 * The project's own git repo, or why there is none. 'none': no github_connections row for the project; 'unknown': the read
 * failed. Agent projects only (Ali, 2026-12-13): no agent work starts without its own repo.
 */
export type ProjectRepo = { name: string; url: string } | 'none' | 'unknown';
export const NO_REPO_WHY = 'This project has no git repo yet. Every agent project needs its own GitHub repo before any work starts (STORY-000 included). Ask Ali or Kes to create it and link it to this project.';
export const REPO_UNKNOWN_WHY = 'Could not check this project\'s git repo just now. Refresh in a minute.';

/** Pure: close every unfinished tab of a project without its own repo. Finished tabs stay as they were (nothing to start). */
export function gateOnRepo(tabs: readonly WorkTab[], repo: ProjectRepo): WorkTab[] {
  if (typeof repo === 'object') return [...tabs];
  const why = repo === 'none' ? NO_REPO_WHY : REPO_UNKNOWN_WHY;
  return tabs.map((t) => (t.finished ? t : { ...t, open: false, why }));
}

/** Is L4 of this capability verified (the hand-over may happen)? False when it has no ladder. */
export function l4Verified(domainKey: string, capabilityKey: string, stories: readonly BoardStory[]): boolean {
  const t = trackerFor(domainKey, capabilityKey, stories);
  return !!t && t[4].state === 'done';
}

/** STORY-000's card links (AB3.3): the Command Center only once STORY-000 is verified, and only an https address. */
export function commandCenterLink(story000Verified: boolean, url: string | null | undefined): string | null {
  return story000Verified && typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : null;
}
