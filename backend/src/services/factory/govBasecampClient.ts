/**
 * govBasecampClient (GV3.3): the Basecamp calls the gov contract automation needs, as an interface the runner takes
 * injected, plus the production adapter over Basecamp's API.
 *
 * Why its own adapter rather than services/ops/basecampClient: that client retries internally (up to 5 times, and
 * refreshes the token on a 401 then retries). GV3.3's contract is ONE attempt per call with a 30 s timeout, and the
 * runner owns the retry policy (max 3 attempts, exponential backoff, Retry-After honored on 429, no retry on another 4xx),
 * so the two layers would multiply. Token and identity come from services/ops/basecampToken.
 *
 * Posts ONLY as Ali: the token is the platform's Basecamp token, whose identity basecampToken verifies on every
 * rotation (EXPECTED_BC_PERSON_ID, Ali). When that check says the token belongs to someone else, every write here
 * refuses with BasecampIdentityMismatch (not retried) instead of posting as the wrong person.
 *
 * Closing: ONLY through the house gate, services/ops/basecampTickets.closeTicket (two distinct PDFs on the to-do, rules 1-3;
 * CI's lint-bc-close enforces it). The contract ticket closes on `submitted` (receipt, final Brief, package summary) and on
 * `result_recorded` (the final Brief plus the phase Briefs already on the ticket); a refusal is returned, never bypassed.
 * Sharath's needs to-do carries no PDFs, so it is never closed: at zero it is retitled "Nothing waiting" (govBasecamp).
 *
 * A 401 is not retried; it starts a background token refresh (the rotation self-heal) so the NEXT fire works.
 * Every error is a GovBcError carrying the status, Retry-After and a stable error_class; no secret is ever logged.
 */
import { getBcToken, lastBcIdentityCheck, refreshBcToken } from '../ops/basecampToken';
import { parseNextLink } from '../ops/bcRetry';
import { closeTicket, type BcGateApi } from '../ops/basecampTickets';

export const GOV_BC_TIMEOUT_MS = 30_000;
const MAX_PAGES = 20;
const ALI_PERSON_ID = 17454835;

export interface BcTodo { id: string; title: string; completed: boolean }

export interface GovBcClient {
  /** The comment on this recording whose content carries `marker`, or null. */
  findCommentWithMarker: (todoId: string, marker: string) => Promise<string | null>;
  postComment: (todoId: string, html: string) => Promise<string>;
  /** Upload PDF bytes; returns the attachable_sgid a comment embeds. */
  uploadPdf: (name: string, bytes: Buffer) => Promise<string>;
  /** A to-do in the list (open or completed) whose description carries `marker`, or null. */
  findTodoWithMarker: (listId: string, marker: string) => Promise<BcTodo | null>;
  getTodo: (todoId: string) => Promise<BcTodo>;
  createTodo: (listId: string, t: { title: string; description: string; assigneeEmail: string; dueOn: string }) => Promise<string>;
  retitleTodo: (todoId: string, title: string) => Promise<void>;
  /** Close through the house gate (two distinct PDFs). refusal: the gate's reason, nothing closed. */
  closeTicketGated: (todoId: string) => Promise<{ closed: boolean; refusal: string | null }>;
}

/** GV3.4: a to-do list in the same project (bucket), for the delivery build list an award approval opens. */
export interface BcList { id: string; url: string }
export interface GovBcListOps {
  /** An active list in the project's to-dos whose description carries `marker`, or null. */
  findListWithMarker: (marker: string) => Promise<BcList | null>;
  createList: (name: string, descriptionHtml: string) => Promise<BcList>;
}

/**
 * GP2 (CC-20261205-sch1): the read-only feed the board's "From Basecamp" shows for one contract. GET only, so the identity
 * guard is not involved; every call keeps the 30 s abort. Raw HTML comes back as-is: govBcFeed reduces it to text.
 */
export interface BcFeedComment { id: string; at: string; who: string; html: string }
export interface BcFeedTodo { id: string; at: string; who: string; title: string }
export interface GovBcFeedOps {
  /** The latest `limit` comments on this recording, newest first. */
  recentComments: (todoId: string, limit: number) => Promise<BcFeedComment[]>;
  /** Completed to-dos in this list (at most FEED_PAGES pages), with when and by whom each was completed. */
  completedTodos: (listId: string) => Promise<BcFeedTodo[]>;
}
const FEED_PAGES = 3;

/** GP3 (Ask): the project's people with the attachable_sgid a Basecamp @mention embeds. GET only. */
export interface GovBcAskOps {
  projectPeople: () => Promise<{ email: string; sgid: string }[]>;
}

/** One failed Basecamp call. status 0 = no HTTP answer (timeout, network, identity refusal). */
export class GovBcError extends Error {
  constructor(message: string, public status: number, public errorClass: string, public retryAfterSec: number | null = null) {
    super(message);
    this.name = 'GovBcError';
  }
}

/** Pure. A stable error_class for an HTTP status. */
export function classifyStatus(status: number): string {
  if (status === 429) return 'RateLimitError';
  if (status === 401 || status === 403) return 'AuthError';
  if (status === 404) return 'NotFoundError';
  if (status >= 500) return 'UpstreamUnavailable';
  return 'ValidationError';
}

/** Pure. Retry-After in seconds (Basecamp sends seconds), or null. */
export function parseRetryAfter(v: string | null): number | null {
  const n = Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const log = (event: string, context: Record<string, unknown>, errorClass?: string): void => {
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'gov-basecamp', event,
    outcome: 'failure', ...(errorClass ? { error_class: errorClass } : {}), context }));
};

interface RawTodo { id?: number; content?: string; title?: string; completed?: boolean; description?: string;
  assignees?: { id: number }[]; due_on?: string | null }
interface RawComment { id?: number; content?: string; created_at?: string; creator?: { name?: string } }
interface RawDone { id?: number; content?: string; title?: string; updated_at?: string; completion?: { created_at?: string; creator?: { name?: string } } }
const iso = (v: unknown): string => { const d = new Date(String(v ?? '')); return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString(); };

/** The production client for one Basecamp project (bucket), acting with the platform token (Ali). */
export function httpGovBcClient(bucket: string, fetchImpl: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): GovBcClient & GovBcListOps & GovBcFeedOps & GovBcAskOps {
  const api = `https://3.basecampapi.com/${env.BASECAMP_ACCOUNT_ID || '3945211'}`;
  const ua = env.BASECAMP_USER_AGENT || 'Colaberry AI Ops Command Center (ali@colaberry.com)';
  const url = (p: string): string => (p.startsWith('http') ? p : `${api}${p}`);

  async function call(method: string, path: string, body?: { json?: unknown; bytes?: Buffer; type?: string }): Promise<Response> {
    if (method !== 'GET' && lastBcIdentityCheck()?.outcome === 'mismatch') {
      throw new GovBcError(`Refusing ${method}: the Basecamp token is not Ali's.`, 0, 'BasecampIdentityMismatch');
    }
    const u = url(path);
    const headers: Record<string, string> = { Authorization: `Bearer ${getBcToken()}`, 'User-Agent': ua, Accept: 'application/json' };
    let payload: string | Blob | undefined; // Blob: a Uint8Array body does not type-check as BodyInit under TS 5.9
    if (body?.json !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body.json); }
    if (body?.bytes) { headers['Content-Type'] = body.type ?? 'application/octet-stream'; headers['Content-Length'] = String(body.bytes.length); payload = new Blob([new Uint8Array(body.bytes)]); }
    let r: Response;
    try {
      r = await fetchImpl(u, { method, headers, body: payload, signal: AbortSignal.timeout(GOV_BC_TIMEOUT_MS) });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      const timeout = name === 'TimeoutError' || name === 'AbortError';
      throw new GovBcError(`BC ${method} ${path} ${timeout ? 'timed out' : 'failed'}`, 0, timeout ? 'TimeoutError' : 'UpstreamUnavailable');
    }
    if (r.ok) return r;
    const text = await r.text().catch(() => '');
    if (r.status === 401) {
      refreshBcToken().catch((e) => log('gov_basecamp_token_refresh_failed', { message: (e as Error)?.message }, 'AuthError'));
    }
    throw new GovBcError(`BC ${method} ${path} -> ${r.status} ${text.slice(0, 200)}`, r.status, classifyStatus(r.status),
      parseRetryAfter(r.headers.get('Retry-After')));
  }

  async function getAll<T>(path: string, maxPages = MAX_PAGES): Promise<T[]> {
    return (await pages<T>(path, maxPages)).items;
  }
  /** Every page up to maxPages; capped: there were more pages than were read. */
  async function pages<T>(path: string, maxPages = MAX_PAGES): Promise<{ items: T[]; capped: boolean }> {
    const out: T[] = [];
    let next: string | null = url(path);
    for (let page = 0; next && page < maxPages; page++) {
      const r: Response = await call('GET', next);
      const items = (await r.json()) as T[];
      if (Array.isArray(items)) out.push(...items);
      next = parseNextLink(r.headers.get('Link'));
    }
    if (next) log('gov_basecamp_pagination_capped', { path, pages: maxPages }, 'PaginationCapped');
    return { items: out, capped: !!next };
  }

  const toTodo = (t: RawTodo): BcTodo => ({ id: String(t.id), title: String(t.content ?? t.title ?? ''), completed: Boolean(t.completed) });
  const rawTodo = async (id: string): Promise<RawTodo> => (await call('GET', `/buckets/${bucket}/todos/${id}.json`)).json() as Promise<RawTodo>;
  interface RawList { id?: number; description?: string; app_url?: string }
  const toList = (l: RawList): BcList => ({ id: String(l.id),
    url: String(l.app_url ?? `https://3.basecamp.com/${env.BASECAMP_ACCOUNT_ID || '3945211'}/buckets/${bucket}/todolists/${l.id}`) });
  // GV3.4: the project's to-dos tool (todoset) holds its lists.
  const todolistsPath = async (): Promise<string> => {
    const project = (await (await call('GET', `/projects/${bucket}.json`)).json()) as { dock?: { name?: string; id?: number }[] };
    const ts = (project.dock ?? []).find((d) => d.name === 'todoset')?.id;
    if (!ts) throw new GovBcError(`Basecamp project ${bucket} has no to-dos tool.`, 0, 'ContractViolation');
    return `/buckets/${bucket}/todosets/${ts}/todolists.json`;
  };
  // The house close gate reads and writes through THIS adapter, so its calls keep the 30 s timeout and the Ali-only check.
  const gateApi: BcGateApi = {
    get: async <T>(p: string) => (await (await call('GET', p)).json()) as T,
    getAll: <T>(p: string) => getAll<T>(p),
    post: async <T>(p: string, b: unknown) => { const t = await (await call('POST', p, { json: b })).text(); return t ? (JSON.parse(t) as T) : null; },
  };

  return {
    async recentComments(todoId, limit) {
      const all = await getAll<RawComment>(`/buckets/${bucket}/recordings/${todoId}/comments.json`);
      return all.filter((c) => c?.id).map((c) => ({ id: String(c.id), at: iso(c.created_at), who: String(c.creator?.name ?? 'Someone'), html: String(c.content ?? '') }))
        .sort((a, b) => b.at.localeCompare(a.at)).slice(0, Math.max(0, limit));
    },
    async completedTodos(listId) {
      const done = await getAll<RawDone>(`/buckets/${bucket}/todolists/${listId}/todos.json?completed=true`, FEED_PAGES);
      return done.filter((t) => t?.id).map((t) => ({ id: String(t.id), at: iso(t.completion?.created_at ?? t.updated_at),
        who: String(t.completion?.creator?.name ?? 'Someone'), title: String(t.content ?? t.title ?? '') }));
    },
    async projectPeople() {
      const people = await getAll<{ email_address?: string; attachable_sgid?: string }>(`/projects/${bucket}/people.json`);
      return people.filter((p) => p.email_address && p.attachable_sgid)
        .map((p) => ({ email: String(p.email_address).trim().toLowerCase(), sgid: String(p.attachable_sgid) }));
    },
    // GP4 attempt 3: Basecamp lists comments oldest first, and only MAX_PAGES are read. On a busy to-do a recent marker can sit
    // past the cap, so "not found" there is not "not posted": it throws PaginationCapped (unknown), and every caller (the
    // progress poster, Ask, the factory runner) then posts nothing rather than post twice. Found anywhere: the answer is sure.
    async findCommentWithMarker(todoId, marker) {
      const { items, capped } = await pages<RawComment>(`/buckets/${bucket}/recordings/${todoId}/comments.json`);
      const hit = items.find((c) => String(c.content ?? '').includes(marker));
      if (hit?.id) return String(hit.id);
      if (capped) throw new GovBcError(`More than ${MAX_PAGES} pages of comments: could not tell whether this note was already posted.`, 0, 'PaginationCapped');
      return null;
    },
    async postComment(todoId, html) {
      const made = (await (await call('POST', `/buckets/${bucket}/recordings/${todoId}/comments.json`, { json: { content: html } })).json()) as RawComment;
      if (!made?.id) throw new GovBcError('Basecamp did not return the new comment.', 0, 'ContractViolation');
      return String(made.id);
    },
    async uploadPdf(name, bytes) {
      const r = await call('POST', `/attachments.json?name=${encodeURIComponent(name)}`, { bytes, type: 'application/pdf' });
      const sgid = ((await r.json()) as { attachable_sgid?: string }).attachable_sgid;
      if (!sgid) throw new GovBcError('Basecamp did not return an attachable_sgid.', 0, 'ContractViolation');
      return sgid;
    },
    async findTodoWithMarker(listId, marker) {
      for (const completed of ['false', 'true']) {
        const todos = await getAll<RawTodo>(`/buckets/${bucket}/todolists/${listId}/todos.json?completed=${completed}`);
        const hit = todos.find((t) => String(t.description ?? '').includes(marker));
        if (hit?.id) return toTodo(hit);
      }
      return null;
    },
    async getTodo(todoId) { return toTodo(await rawTodo(todoId)); },
    async createTodo(listId, t) {
      const people = await getAll<{ id: number; email_address?: string }>(`/projects/${bucket}/people.json`);
      const who = people.find((p) => String(p.email_address ?? '').trim().toLowerCase() === t.assigneeEmail.trim().toLowerCase())?.id;
      if (!who) log('gov_basecamp_assignee_missing', { bucket, assignee: t.assigneeEmail, fallback: 'ali' }, 'AssigneeNotInProject');
      const made = (await (await call('POST', `/buckets/${bucket}/todolists/${listId}/todos.json`, { json: {
        content: t.title, description: t.description, assignee_ids: [who ?? ALI_PERSON_ID], due_on: t.dueOn } })).json()) as RawTodo;
      if (!made?.id) throw new GovBcError('Basecamp did not return the new to-do.', 0, 'ContractViolation');
      return String(made.id);
    },
    async retitleTodo(todoId, title) {
      // Basecamp's to-do PUT clears any field it is not sent, so the current description, assignees and due date go back.
      const cur = await rawTodo(todoId);
      await call('PUT', `/buckets/${bucket}/todos/${todoId}.json`, { json: { content: title, description: cur.description ?? '',
        assignee_ids: (cur.assignees ?? []).map((a) => a.id), due_on: cur.due_on ?? null } });
    },
    async closeTicketGated(todoId) {
      const v = await closeTicket(bucket, todoId, gateApi);
      return v.ok ? { closed: !v.already, refusal: null } : { closed: false, refusal: `rule ${v.rule}: ${v.reason}` };
    },
    async findListWithMarker(marker) {
      const hit = (await getAll<RawList>(await todolistsPath())).find((l) => String(l.description ?? '').includes(marker));
      return hit?.id ? toList(hit) : null;
    },
    async createList(name, descriptionHtml) {
      const made = (await (await call('POST', await todolistsPath(), { json: { name, description: descriptionHtml } })).json()) as RawList;
      if (!made?.id) throw new GovBcError('Basecamp did not return the new list.', 0, 'ContractViolation');
      return toList(made);
    },
  };
}
