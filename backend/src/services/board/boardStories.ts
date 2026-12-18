import { Op } from 'sequelize';

/**
 * A person's project stories as the Tab Board shows them (TB1.2, CC-20261130-u0st).
 *
 * The stories are the platform's own `student_tasks` rows (the agent capability ladder for a builder's domain, R0/R1 for
 * a gov contract). The board never writes them: proof still lands only by a commit naming the story id plus
 * `.colaberry/progress.json`, verified on push or Sync, which sets `verified_at`.
 *
 * "Your turn" is the first story, in position order, that is not verified and whose `blocked_by` story ids are all
 * verified. There is at most one, so the board can say plainly what to do next.
 *
 * The Claude Code prompt is deliberately short (Ali's Mollick check, 2026-11-30: skills that spell out steps lose
 * influence as models improve; what lasts is where the data lives and what done means). It names the story, where its
 * text lives, how it is proven, and whose turn it is. It never carries a token, an email or a price.
 */
export interface StoryRowLike {
  id: string;
  project_id: string;
  story_id: string | null;
  title: string;
  status: string;
  position: number;
  verified_at: Date | string | null;
  blocked_by: string[] | null;
  due_on: Date | string | null;
  release_key: string | null;
}

export interface BoardStory {
  id: string;
  projectId: string;
  storyId: string | null;
  title: string;
  status: string;
  position: number;
  verified: boolean;
  verifiedAt: string | null;
  dueOn: string | null;
  blockedBy: string[];
  release: string | null;
  isTurn: boolean;
}

const iso = (v: Date | string | null): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const day = (v: Date | string | null): string | null => (v == null ? null : iso(v)!.slice(0, 10));

/** Pure: rows of ONE project, in any order, to board stories with exactly one turn (or none when all are done/blocked). */
export function toStories(rows: StoryRowLike[]): BoardStory[] {
  const sorted = [...rows].sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
  const verified = new Set(sorted.filter((r) => r.verified_at != null).flatMap((r) => [r.id, r.story_id].filter(Boolean) as string[]));
  let turnGiven = false;
  return sorted.map((r) => {
    const blockedBy = Array.isArray(r.blocked_by) ? r.blocked_by.filter((x) => typeof x === 'string') : [];
    const done = r.verified_at != null;
    const free = blockedBy.every((b) => verified.has(b));
    const isTurn = !turnGiven && !done && free;
    if (isTurn) turnGiven = true;
    return {
      id: String(r.id), projectId: String(r.project_id), storyId: r.story_id, title: r.title, status: r.status,
      position: r.position, verified: done, verifiedAt: iso(r.verified_at), dueOn: day(r.due_on), blockedBy,
      release: r.release_key, isTurn,
    };
  });
}

export interface PromptContext {
  program: 'agent' | 'gov';
  /** A domain key or a contract title: what the person calls this project. */
  projectLabel: string;
  /** The platform's own next action when it has one (candidateFlow.nextStep().action). */
  nextAction?: string | null;
  /**
   * IC1.4: the person's own repos (boardPresence.reposFor: plain https GitHub addresses, never a token). Undefined = could
   * not be read (the old wording is kept); [] = none on file (Claude is told to have them ask Ali, not to guess).
   */
  repos?: ReadonlyArray<{ name: string; url: string }>;
}

/** Pure: the repo line of a story prompt (IC1.4, Harpreet on the 2026-12-07 call: Claude asked her which repository). */
export function repoLine(repos: PromptContext['repos']): string {
  if (repos === undefined) return 'Read the story text in my Enterprise project before doing anything; the repo is the one this story belongs to.';
  if (repos.length === 0) {
    return 'Read the story text in my Enterprise project before doing anything. No repo is on file for me yet: do not guess one; help me ask Ali for it with "Ask for a tool or a change" on the Enterprise tab.';
  }
  const list = repos.slice(0, 3).map((r) => r.url).join(', ');
  return `Read the story text in my Enterprise project before doing anything. My repo${repos.length > 1 ? 's' : ''}: ${list}. Work in ${repos.length > 1 ? 'the one this story belongs to' : 'it'}: if it is not open in this window, clone it and open it first.`;
}

/**
 * Pure: where an agent story's full text and the progress.json format live. The platform commits both to the project's repo
 * (renderDocs: docs/stories/<story id>.md) on Sync, so the prompt points at them instead of carrying them. Null
 * when no repo is known: a path in a repo nobody can name helps no one.
 */
export function storyFilesLine(storyId: string, repos: PromptContext['repos']): string | null {
  if (!repos?.length) return null;
  return `The full story and its acceptance criteria are in docs/stories/${storyId}.md in that repo, and .colaberry/progress.json there already has the required format. If either is missing, have me press Sync on my Enterprise project and pull; do not write them from memory.`;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Pure: the prompt a "Start a story tab" button hands Claude Code. Short on purpose; see the file header. */
export function storyPrompt(story: BoardStory, ctx: PromptContext): string {
  const id = story.storyId ?? story.id;
  const where = ctx.program === 'agent'
    ? `the capability ladder for the ${ctx.projectLabel} agent domain`
    : `the proposal-readiness stories for ${ctx.projectLabel}`;
  const filesLine = ctx.program === 'agent' && story.storyId ? storyFilesLine(story.storyId, ctx.repos) : null;
  const lines = [
    `Story ${id}: ${clip(story.title, 160)} (${where}).`,
    repoLine(ctx.repos),
    ...(filesLine ? [filesLine] : []),
    `Done means: a commit whose message names ${id}, and .colaberry/progress.json updated, then push or Sync so Enterprise verifies it.`,
    story.isTurn ? 'Whose turn: mine. Help me finish it.' : 'This is not my turn yet; tell me what it waits on before we start.',
  ];
  if (ctx.nextAction) lines.push(`Platform says next: ${clip(ctx.nextAction, 400)}`);
  lines.push('If I need something from Ali or Kes, help me file it from the Tab Board (Enterprise tab), not by email.');
  return lines.join('\n');
}

/**
 * IC1.5 (Ali on the 2026-12-07 internship call: "the L0, choose the scope sheet, all of those things probably needs to be all
 * in one task"). Pure, display-side only: the student_tasks rows stay as they are (the ladder generator never deletes rows,
 * and proof still lands per step). The L0 rungs of ONE capability (`<domain>.CAP.<capability>.L0-*`, e.g. L0-CHOOSE,
 * L0-SCOPE-SHEET, L0-ASK-FOR-A-SCREEN) become one row "Get ready: <capability> (n of N done)" at the first one's place.
 * Its id and storyId are the first OPEN step's (so Start works the next step), it is verified only when every step is,
 * it is the turn when any step was, and its prompt is that step's prompt plus the list of all the steps. A capability with
 * a single L0 row, and every non-L0 row, pass through unchanged.
 */
const L0 = /^(.*\.CAP\.[^.]+)\.(L0-[A-Z0-9-]+)$/;

export function foldReadySteps<T extends BoardStory & { prompt: string }>(list: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const s of list) { const m = L0.exec(s.storyId ?? ''); if (m) groups.set(m[1], [...(groups.get(m[1]) ?? []), s]); }
  const out: T[] = [];
  const placed = new Set<string>();
  for (const s of list) {
    const m = L0.exec(s.storyId ?? '');
    const steps = m ? groups.get(m[1])! : null;
    if (!m || !steps || steps.length < 2) { out.push(s); continue; }
    if (placed.has(m[1])) continue;
    placed.add(m[1]);
    const done = steps.filter((x) => x.verified).length;
    const next = steps.find((x) => !x.verified) ?? steps[steps.length - 1];
    const label = (steps[0].title.split(' · ')[0] || m[1].split('.').pop()!.replace(/_/g, ' ')).trim();
    const listLines = steps.map((x, i) => `  ${i + 1}. ${x.storyId}${x.verified ? ' (done)' : x === next ? ' (this one now)' : ''}: ${clip(x.title, 120)}`);
    out.push({
      ...next,
      title: `Get ready: ${clip(label, 120)} (${done} of ${steps.length} done)`,
      verified: done === steps.length,
      isTurn: steps.some((x) => x.isTurn),
      prompt: [next.prompt, '', `This is one task with ${steps.length} getting-ready steps, done in order and each proven by its own commit:`, ...listLines].join('\n'),
    });
  }
  return out;
}

/**
 * IC1.4: the person's own repos for story prompts, or undefined when they could not be read (the prompt then keeps its old
 * wording). A failure never costs the story list: it is logged with its error class and the list still loads.
 */
export async function myRepos(email: string): Promise<Array<{ name: string; url: string }> | undefined> {
  try {
    const { reposFor } = await import('./boardPresence');
    return await reposFor(email);
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_story_repos_failed', outcome: 'failure',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError' }));
    return undefined;
  }
}

/** Every story in these student projects, grouped by project. An empty id list reads nothing. */
export async function loadStories(projectIds: readonly string[]): Promise<Map<string, BoardStory[]>> {
  const ids = [...new Set(projectIds.filter(Boolean))];
  const out = new Map<string, BoardStory[]>();
  if (ids.length === 0) return out;
  const { default: StudentTask } = await import('../../models/StudentTask');
  // `any[]`: the rows are narrowed to StoryRowLike by `get({ plain: true })` below; nothing else is read from them.
  const rows: any[] = await StudentTask.findAll({
    where: { project_id: { [Op.in]: ids } },
    attributes: ['id', 'project_id', 'story_id', 'title', 'status', 'position', 'verified_at', 'blocked_by', 'due_on', 'release_key'],
    order: [['position', 'ASC']],
  });
  for (const id of ids) out.set(id, toStories(rows.filter((r) => String(r.project_id) === id).map((r) => r.get ? r.get({ plain: true }) : r)));
  return out;
}
