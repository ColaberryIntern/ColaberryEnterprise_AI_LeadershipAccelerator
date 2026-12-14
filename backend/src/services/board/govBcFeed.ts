import type { GovBcFeedOps } from '../factory/govBasecampClient';
import { within, errorClassOf } from './bcTimeBudget';
import { basecampActivityAt } from './govProgressFlags';

/**
 * govBcFeed (GP2, CC-20261205-sch1): "From Basecamp" for one gov contract. The contract's gov ticket (board_tickets) names
 * its to-do and list; the feed is the latest 20 comments on that to-do plus the to-dos completed in its list in the last
 * 14 days, newest first, as plain text. Read only (GET), as Ali's platform token; the token never reaches the result.
 *
 * Failure-first:
 *   - One in-memory copy per project for 120 s; a hit makes no Basecamp call. Concurrent misses share one read.
 *   - Each read runs under a 10 s budget (Promise.race with a timer); the client's own 30 s abort still stands behind it.
 *   - Timeout or error → the last copy with { stale: true, staleSince } (when that copy was read); with no copy →
 *     { items: [], unavailable: true }. Every failure logs one warn line with its error_class. Never throws.
 *   - No ticket → { items: [], noTicket: true } (not cached: a ticket opened a minute later shows on the next read).
 * Not handled: a Basecamp comment edited after it was cached shows its old text for up to 120 s. A process restart drops
 * the cache (the next read is a fresh one).
 */
export interface FeedItem { kind: 'comment' | 'completed'; id: string; at: string; who: string; text: string }
export interface BcFeed { items: FeedItem[]; stale?: true; staleSince?: string; unavailable?: true; noTicket?: true }
export interface FeedTicket { bucket: string; todoId: string; listId: string | null }

export interface FeedDeps {
  ticket: (projectId: string) => Promise<FeedTicket | null>;
  client: (bucket: string) => GovBcFeedOps | Promise<GovBcFeedOps>;
  now?: () => number;
  ttlMs?: number;
  budgetMs?: number;
  warn?: (event: string, err: unknown, context: Record<string, unknown>) => void;
}

export const FEED_TTL_MS = 120_000;
export const FEED_BUDGET_MS = 10_000;
export const FEED_COMMENTS = 20;
export const FEED_DONE_DAYS = 14;
export const TEXT_CAP = 1000;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Basecamp's rich-text HTML as plain text: no script/style content, no tags, entities decoded, whitespace collapsed, capped. */
export function htmlToText(html: string, cap = TEXT_CAP): string {
  const text = String(html ?? '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(br|p|div|li|h\d|blockquote|tr)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ').trim();
  return text.length > cap ? `${text.slice(0, cap - 1)}…` : text;
}

/** Errors as a stable class for the warn line (never the message, which may carry a URL). within: bcTimeBudget.ts. */
const errorClass = (err: unknown): string => errorClassOf(err, { snake: false });

export function createGovBcFeed(deps: FeedDeps) {
  const now = deps.now ?? Date.now;
  const ttl = deps.ttlMs ?? FEED_TTL_MS;
  const budget = deps.budgetMs ?? FEED_BUDGET_MS;
  const cache = new Map<string, { at: number; items: FeedItem[] }>();
  const inflight = new Map<string, Promise<BcFeed>>();

  async function read(projectId: string, ticket: FeedTicket): Promise<FeedItem[]> {
    const c = await deps.client(ticket.bucket);
    const since = new Date(now() - FEED_DONE_DAYS * 86_400_000).toISOString();
    const [comments, done] = await Promise.all([
      c.recentComments(ticket.todoId, FEED_COMMENTS),
      ticket.listId ? c.completedTodos(ticket.listId) : Promise.resolve([]),
    ]);
    const items: FeedItem[] = [
      ...comments.map((x) => ({ kind: 'comment' as const, id: x.id, at: x.at, who: htmlToText(x.who, 80), text: htmlToText(x.html) })),
      ...done.filter((x) => x.at >= since).map((x) => ({ kind: 'completed' as const, id: x.id, at: x.at, who: htmlToText(x.who, 80), text: htmlToText(x.title) })),
    ];
    return items.sort((a, b) => b.at.localeCompare(a.at));
  }

  async function load(projectId: string): Promise<BcFeed> {
    const hit = cache.get(projectId);
    try {
      const ticket = await within(deps.ticket(projectId), budget);
      if (!ticket) return { items: [], noTicket: true };
      const items = await within(read(projectId, ticket), budget);
      cache.set(projectId, { at: now(), items });
      return { items };
    } catch (err) {
      deps.warn?.('gov_bc_feed_failed', err, { projectId, error_class: errorClass(err), served: hit ? 'stale' : 'unavailable' });
      return hit ? { items: hit.items, stale: true, staleSince: new Date(hit.at).toISOString() } : { items: [], unavailable: true };
    }
  }

  return {
    /** The feed for one contract. Never throws. */
    async feed(projectId: string): Promise<BcFeed> {
      const hit = cache.get(projectId);
      if (hit && now() - hit.at < ttl) return { items: hit.items };
      const running = inflight.get(projectId);
      if (running) return running;
      const p = load(projectId).finally(() => inflight.delete(projectId));
      inflight.set(projectId, p);
      return p;
    },
    /**
     * CC-20261211-7558: the newest Basecamp activity in the cached copy (any age), for the queue's cards, which must never
     * wait on Basecamp. A copy older than the TTL (or none) starts one background read so the next poll has it. Never throws.
     */
    peekActivityAt(projectId: string): string | null {
      const hit = cache.get(projectId);
      if ((!hit || now() - hit.at >= ttl) && !inflight.has(projectId)) {
        const p = load(projectId).finally(() => inflight.delete(projectId));
        inflight.set(projectId, p);
        p.catch(() => undefined); // load never rejects; this keeps an unexpected one from becoming unhandled
      }
      return hit ? basecampActivityAt(hit.items) : null;
    },
    clear(): void { cache.clear(); },
  };
}

let shared: ReturnType<typeof createGovBcFeed> | null = null;

/** The process-wide feed (one cache for the route and the Brief): the stored gov ticket, read through httpGovBcClient. */
export function govBcFeed(): ReturnType<typeof createGovBcFeed> {
  if (shared) return shared;
  shared = createGovBcFeed({
    ticket: async (id) => {
      const { getTicket } = await import('./ticketStore');
      const t = await getTicket('gov', id);
      return t ? { bucket: t.bucket, todoId: t.todoId, listId: t.listId } : null;
    },
    client: async (bucket) => (await import('../factory/govBasecampClient')).httpGovBcClient(bucket),
    warn: (event, _err, context) => {
      // eslint-disable-next-line no-console
      console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event, outcome: 'failure',
        error_class: context.error_class, context }));
    },
  });
  return shared;
}
