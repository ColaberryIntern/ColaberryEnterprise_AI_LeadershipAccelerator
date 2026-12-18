/**
 * Makes sure the person who filed a request really follows its Basecamp ticket (CC-20261215-f7qn).
 *
 * Ali, 2026-12-15: "fix the follower problem for all interns". The ticket subscribes its requester when it opens, but an
 * intern who is not yet a person in the internship Basecamp project cannot be subscribed, and nothing tried again: the
 * ticket said "follows this ticket, so every update posted here reaches them" while Ali was its only follower. The same
 * gap was left by a subscribe that failed (best effort, logged).
 *
 * The 15-minute sync calls this for each request ticket, before it posts anything, so the first update already reaches them:
 *   in the project      subscribe them, record `follower`, done for good (someone who later unfollows stays unfollowed);
 *   not in the project  say so ONCE on the ticket (`follower:missing`), and look again every run until they are added.
 *
 * Failure: a people read, subscribe or note that fails is logged, its key is released, and the next run is the retry. It
 * never throws: a follower problem must not hold back the ticket's decisions and messages. Subscribing twice is the same
 * end state in Basecamp. Not handled: a requester identity that is not an email on file in Basecamp reads as "not in the
 * project", which is what the note says.
 */
export type FollowResult = 'following' | 'not_in_project';

export const FOLLOWER_KEY = 'follower';
export const FOLLOWER_MISSING_KEY = 'follower:missing';

export interface FollowerDeps {
  /** The request's requester identity (email). Null when the request is gone. */
  requesterOf: (requestId: string) => Promise<string | null>;
  follow: (todoId: string, email: string) => Promise<FollowResult>;
  nameOf: (ids: string[]) => Promise<(id: string) => string>;
  claim: (ticketId: string, key: string) => Promise<boolean>;
  release: (ticketId: string, key: string) => Promise<void>;
  post: (todoId: string, html: string) => Promise<void>;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Pure. The one note on a ticket whose requester cannot follow it yet. */
export function missingFollowerHtml(name: string): string {
  const who = esc(name);
  return `<p><strong>${who} is not getting these updates yet:</strong> they are not a person in this Basecamp project. `
    + 'Once they are added to the project, they will follow this ticket automatically.</p>';
}

/** Returns how many comments it posted (0 or 1). Never throws. */
export async function ensureRequesterFollows(
  t: { id: string; todoId: string; subjectId: string }, done: ReadonlySet<string>, deps: FollowerDeps,
): Promise<number> {
  if (done.has(FOLLOWER_KEY)) return 0;
  try {
    const email = (await deps.requesterOf(t.subjectId) ?? '').trim();
    if (!email) return 0;
    // Subscribe first, record after: a crash in between only repeats a subscribe that changes nothing.
    if (await deps.follow(t.todoId, email) === 'following') {
      await deps.claim(t.id, FOLLOWER_KEY);
      return 0;
    }
    if (done.has(FOLLOWER_MISSING_KEY) || !(await deps.claim(t.id, FOLLOWER_MISSING_KEY))) return 0;
    try {
      await deps.post(t.todoId, missingFollowerHtml((await deps.nameOf([email]))(email)));
      return 1;
    } catch (err) {
      await deps.release(t.id, FOLLOWER_MISSING_KEY);
      throw err;
    }
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_ticket_follower_failed',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { ticket: t.id, subject: t.subjectId } }));
    return 0;
  }
}
