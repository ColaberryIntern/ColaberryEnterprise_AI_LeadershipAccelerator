/**
 * intakeBcFeed (EI4a, CC-20261205-sch1): "Latest from Basecamp" for one Enterprise intake. Ali 2026-12-08: "the Briefs
 * should be able to read the basecamp ticket to get up to date information". The intake's Basecamp list
 * (bc_todolist_id in the Enterprise Intake project) gives the feed: its latest 20 comments, its open to-dos, and its to-dos
 * completed in the last 14 days, newest first, as plain text. Read only (ops basecampClient GETs, as Ali's token); no
 * token or URL reaches the result.
 *
 * The same design as govBcFeed (GP2):
 *   - One in-memory copy per intake for 120 s; a hit makes no Basecamp call. Concurrent misses share one read.
 *   - Each read runs under a 10 s budget; ops basecampClient's own per-request timeout still stands behind it.
 *   - Timeout or error → the last copy with { stale: true, staleSince }; no copy → { items: [], unavailable: true }.
 *     Every failure logs one warn line with its error_class. Never throws.
 *   - No list → { items: [], noTicket: true } (not cached).
 *   - Comment HTML becomes text here (govBcFeed.htmlToText: script/style dropped, tags stripped, entities decoded,
 *     capped at 1,000); the Brief draws it with textContent.
 * Not handled: an edit made in Basecamp shows after at most 120 s; a restart drops the cache.
 */
import { htmlToText } from '../board/govBcFeed';

export interface IntakeFeedItem { kind: 'comment' | 'open' | 'completed'; id: string; at: string; who: string; text: string }
export interface IntakeBcFeed { items: IntakeFeedItem[]; stale?: true; staleSince?: string; unavailable?: true; noTicket?: true }
export interface IntakeFeedList { bucket: string; listId: string }

interface RawComment { id?: number | string; created_at?: string; content?: string; creator?: { name?: string } }
interface RawTodo { id?: number | string; created_at?: string; updated_at?: string; content?: string; title?: string; creator?: { name?: string };
  completion?: { created_at?: string; creator?: { name?: string } }; assignees?: Array<{ name?: string }> }

export interface IntakeFeedDeps {
  /** GET every page of a Basecamp collection (ops bcGetAll), capped at maxPages. */
  getAll: <T>(path: string, maxPages: number) => Promise<T[]>;
  now?: () => number;
  ttlMs?: number;
  budgetMs?: number;
  warn?: (event: string, context: Record<string, unknown>) => void;
}

export const INTAKE_FEED_TTL_MS = 120_000;
export const INTAKE_FEED_BUDGET_MS = 10_000;
export const INTAKE_FEED_COMMENTS = 20;
export const INTAKE_FEED_DONE_DAYS = 14;
const PAGES = 3;

const iso = (d: unknown): string => { const t = new Date(String(d ?? '')); return Number.isNaN(t.getTime()) ? '' : t.toISOString(); };
const errorClass = (err: unknown): string => {
  const e = err as { error_class?: string; errorClass?: string; name?: string } | null;
  return e?.error_class || e?.errorClass || (e?.name && e.name !== 'Error' ? e.name : '') || 'UpstreamUnavailable';
};
class FeedTimeout extends Error { constructor() { super('Basecamp read over budget'); this.name = 'TimeoutError'; } }
async function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new FeedTimeout()), ms); timer.unref?.(); });
  try { return await Promise.race([p, t]); } finally { if (timer) clearTimeout(timer); }
}

export function createIntakeBcFeed(deps: IntakeFeedDeps) {
  const now = deps.now ?? Date.now;
  const ttl = deps.ttlMs ?? INTAKE_FEED_TTL_MS;
  const budget = deps.budgetMs ?? INTAKE_FEED_BUDGET_MS;
  const cache = new Map<string, { at: number; items: IntakeFeedItem[] }>();
  const inflight = new Map<string, Promise<IntakeBcFeed>>();

  async function read(l: IntakeFeedList): Promise<IntakeFeedItem[]> {
    const since = new Date(now() - INTAKE_FEED_DONE_DAYS * 86_400_000).toISOString();
    const [comments, open, done] = await Promise.all([
      deps.getAll<RawComment>(`/buckets/${l.bucket}/recordings/${l.listId}/comments.json`, PAGES),
      deps.getAll<RawTodo>(`/buckets/${l.bucket}/todolists/${l.listId}/todos.json`, PAGES),
      deps.getAll<RawTodo>(`/buckets/${l.bucket}/todolists/${l.listId}/todos.json?completed=true`, PAGES),
    ]);
    const items: IntakeFeedItem[] = [
      ...comments.filter((c) => c?.id).map((c) => ({ kind: 'comment' as const, id: String(c.id), at: iso(c.created_at),
        who: htmlToText(String(c.creator?.name ?? 'Someone'), 80), text: htmlToText(String(c.content ?? '')) }))
        .sort((a, b) => b.at.localeCompare(a.at)).slice(0, INTAKE_FEED_COMMENTS),
      ...open.filter((t) => t?.id).map((t) => ({ kind: 'open' as const, id: String(t.id), at: iso(t.updated_at ?? t.created_at),
        who: htmlToText((t.assignees || []).map((a) => a?.name).filter(Boolean).join(', ') || 'Unassigned', 80), text: htmlToText(String(t.content ?? t.title ?? '')) })),
      ...done.filter((t) => t?.id).map((t) => ({ kind: 'completed' as const, id: String(t.id), at: iso(t.completion?.created_at ?? t.updated_at),
        who: htmlToText(String(t.completion?.creator?.name ?? 'Someone'), 80), text: htmlToText(String(t.content ?? t.title ?? '')) }))
        .filter((x) => x.at >= since),
    ];
    return items.sort((a, b) => b.at.localeCompare(a.at));
  }

  async function load(intakeId: string, l: IntakeFeedList): Promise<IntakeBcFeed> {
    const hit = cache.get(intakeId);
    try {
      const items = await within(read(l), budget);
      cache.set(intakeId, { at: now(), items });
      return { items };
    } catch (err) {
      deps.warn?.('intake_bc_feed_failed', { intake_id: intakeId, error_class: errorClass(err), served: hit ? 'stale' : 'unavailable' });
      return hit ? { items: hit.items, stale: true, staleSince: new Date(hit.at).toISOString() } : { items: [], unavailable: true };
    }
  }

  return {
    /** The feed for one intake; list null = no Basecamp list yet. Never throws. */
    async feed(intakeId: string, list: IntakeFeedList | null): Promise<IntakeBcFeed> {
      if (!list) return { items: [], noTicket: true };
      const hit = cache.get(intakeId);
      if (hit && now() - hit.at < ttl) return { items: hit.items };
      const running = inflight.get(intakeId);
      if (running) return running;
      const p = load(intakeId, list).finally(() => inflight.delete(intakeId));
      inflight.set(intakeId, p);
      return p;
    },
    clear(): void { cache.clear(); },
  };
}

let shared: ReturnType<typeof createIntakeBcFeed> | null = null;
/** The process-wide feed: ops basecampClient GETs (Ali's token), one cache for every Brief read. */
export function intakeBcFeed(): ReturnType<typeof createIntakeBcFeed> {
  if (shared) return shared;
  shared = createIntakeBcFeed({
    getAll: async <T>(p: string, maxPages: number) => (await import('../ops/basecampClient')).bcGetAll<T>(p, { maxPages }),
    warn: (event, context) => {
      // eslint-disable-next-line no-console
      console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event, outcome: 'failure',
        error_class: context.error_class, context }));
    },
  });
  return shared;
}
