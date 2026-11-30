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
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Pure: the prompt a "Start a story tab" button hands Claude Code. Short on purpose; see the file header. */
export function storyPrompt(story: BoardStory, ctx: PromptContext): string {
  const id = story.storyId ?? story.id;
  const where = ctx.program === 'agent'
    ? `the capability ladder for the ${ctx.projectLabel} agent domain`
    : `the proposal-readiness stories for ${ctx.projectLabel}`;
  const lines = [
    `Story ${id}: ${clip(story.title, 160)} (${where}).`,
    'Read the story text in my Enterprise project before doing anything; the repo is the one this story belongs to.',
    `Done means: a commit whose message names ${id}, and .colaberry/progress.json updated, then push or Sync so Enterprise verifies it.`,
    story.isTurn ? 'Whose turn: mine. Help me finish it.' : 'This is not my turn yet; tell me what it waits on before we start.',
  ];
  if (ctx.nextAction) lines.push(`Platform says next: ${clip(ctx.nextAction, 400)}`);
  lines.push('If I need something from Ali or Kes, help me file it from the Tab Board (Enterprise tab), not by email.');
  return lines.join('\n');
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
