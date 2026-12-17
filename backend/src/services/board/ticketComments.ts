/**
 * Reads new comments on a request's Basecamp ticket back into the request (Basecamp 10604723940 follow-up).
 *
 * The 15-minute sync only ever WROTE to the ticket. An intern who answered there (Kalkidan, 2026-12-13) was heard by nobody:
 * the request's thread, whose turn it is and the board all read the platform's own messages. Now, before a ticket's events:
 *   a comment by the requester   becomes a message on the request's thread, as them, at the time they wrote it. Everything that
 *                                already reads the thread (whose turn, "They replied", replies after a decision) then works.
 *   a comment by anyone else     is only noted (who is not stored), so the requester's board can mark the request Updated.
 *                                It never changes whose turn it is: a progress note is not a question.
 *
 * Once each: a comment is claimed by its id (`comment:<time>:<id>:<who>`). The message's own id is made FROM the comment's id, and
 * its `message:<id>` key is claimed first, so the sync never posts it back to Basecamp and a repeated write cannot add a second.
 * The sync's own comments are noted as `own:<id>` when posted and skipped here. An approver's own request: every comment is "anyone
 * else", because the sync and Ali's assistants write as Ali.
 *
 * First read of a ticket: `comments:from:<now>` is recorded and nothing older is taken, so old threads are not replayed.
 *
 * Failure: logged as `board_ticket_comments_failed`, the key released, and the next run is the retry. Never throws: the ticket's own
 * events still go out. Not handled: a comment edited or deleted after it was read; files on a comment (the message says to look on
 * the ticket); a requester whose Basecamp email differs from their request's (read as "anyone else", so only marked).
 */
import { createHash } from 'crypto';

export interface TicketComment { id: string; at: string; email: string; html: string }
export interface CommentDeps {
  comments: (todoId: string) => Promise<TicketComment[]>;
  requesterOf: (requestId: string) => Promise<string | null>;
  isApprover: (email: string) => boolean;
  /** Adds the message with this exact id. Adding it again changes nothing. */
  addMessage: (m: { id: string; requestId: string; author: string; body: string; at: string }) => Promise<void>;
  claim: (ticketId: string, key: string) => Promise<boolean>;
  release: (ticketId: string, key: string) => Promise<void>;
  now?: () => Date;
}

const FROM = 'comments:from:';
export const ownKey = (commentId: string): string => `own:${commentId}`;
const norm = (s: string): string => s.trim().toLowerCase();
/** Room under the thread's 4,000 character limit for the note that says where it came from. */
const TEXT_MAX = 3800;

/** Pure. The same comment always makes the same message id (a valid v5-shaped UUID). */
export function messageIdFor(commentId: string): string {
  const h = createHash('sha256').update(`basecamp-comment:${commentId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Pure. A Basecamp comment as plain text, its line breaks kept. A file or picture is named, never fetched. */
export function commentText(html: string): string {
  const file = /<bc-attachment\b(?![^>]*vnd\.basecamp\.mention)/i.test(html);
  const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" };
  const text = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<bc-attachment\b(?![^>]*vnd\.basecamp\.mention)[\s\S]*?<\/bc-attachment>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|blockquote|tr)>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|nbsp|#39);/gi, (_m, e: string) => ENT[e.toLowerCase()])
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const cut = text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}... (the rest is on the Basecamp ticket)` : text;
  return [cut, file ? '(With a file or picture: see the Basecamp ticket.)' : ''].filter(Boolean).join('\n') || '(An empty comment: see the Basecamp ticket.)';
}

/** Returns how many comments were taken. Adds the keys it claims to `done`, so this run's events see them. Never throws. */
export async function readTicketComments(t: { id: string; todoId: string; subjectId: string }, done: Set<string>, deps: CommentDeps): Promise<number> {
  let taken = 0;
  try {
    const keys = [...done], from = keys.find((k) => k.startsWith(FROM))?.slice(FROM.length);
    if (!from) {
      const key = FROM + (deps.now ?? (() => new Date()))().toISOString();
      await deps.claim(t.id, key);
      done.add(key);
      return 0;
    }
    const known = new Set(keys.flatMap((k) => (k.startsWith('own:') ? [k.slice(4)] : k.startsWith('comment:') ? [k.split(':').at(-2)!] : [])));
    const fresh = (await deps.comments(t.todoId)).filter((c) => Date.parse(c.at) > Date.parse(from) && !known.has(c.id))
      .sort((a, b) => a.at.localeCompare(b.at));
    if (!fresh.length) return 0;
    const requester = (await deps.requesterOf(t.subjectId) ?? '').trim();
    for (const c of fresh) {
      const mine = !!requester && norm(c.email) === norm(requester) && !deps.isApprover(requester);
      const key = `comment:${c.at}:${c.id}:${mine ? 'requester' : 'team'}`;
      if (!(await deps.claim(t.id, key))) continue;
      done.add(key);
      if (mine) {
        const id = messageIdFor(c.id), echo = `message:${id}`;
        try {
          await deps.claim(t.id, echo); // claimed before the message exists, so it is never posted back to Basecamp
          done.add(echo);
          await deps.addMessage({ id, requestId: t.subjectId, author: requester, body: commentText(c.html), at: c.at });
        } catch (err) {
          await deps.release(t.id, key);
          done.delete(key);
          throw err;
        }
      }
      taken++;
    }
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_ticket_comments_failed', outcome: 'failure',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { ticket: t.id, subject: t.subjectId } }));
  }
  return taken;
}
