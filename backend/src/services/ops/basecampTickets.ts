/**
 * basecampTickets: the ONE way backend code creates or closes a Basecamp to-do (BT1.1, Ali 2026-12-04).
 *
 *     "You can't close tickets without 2 visual html's converted to pdf's. Where do those rules need to be stored?
 *      ... These tickets don't have any details. They should be detailed so the AI connecting to it can understand
 *      everything that's going on."
 *
 * The close rule already bound Claude Code sessions (~/.claude/hooks/bc-close-gate.js), but a backend service never
 * passes through a Claude hook, so services closed to-dos with no PDFs and created one-line to-dos. This module is the
 * runtime half of the rule; scripts/lint-bc-close.js fails CI on any completion call outside it, and
 * directives/create-and-close-basecamp-tickets.md writes it down.
 *
 * CREATE: createTicket refuses a body missing What, Why, Inputs, Done when or How this closes (Facts is optional).
 * CLOSE: closeTicket refuses unless (1) at least two distinct PDFs are on the to-do, (2) no PDF is on it twice,
 * (3) no PDF is used more than three times across its list. Identity of "the same PDF" is the lowercased file name
 * plus its byte size, exactly as the hook (bc-close.js) decides it, because Basecamp's attachment URLs cannot be
 * fetched with an API token, so the bytes cannot be hashed.
 *
 * BC_CLOSE_RULE_OVERRIDE: this module IS the audited close path. It issues the completion call only after the three
 * checks above pass, and it is the single allowlisted caller in scripts/lint-bc-close.js.
 *
 * Failure modes: a refusal is a typed answer, never a throw. A Basecamp error (timeout, 5xx after retries, auth) is
 * thrown by basecampClient with its error class, and the to-do is left exactly as it was (nothing closes on an error).
 * Retries and timeouts are basecampClient's (GET/PUT retried, POST never retried after a timeout).
 */
import { bcGet, bcGetAll, bcPost, bcUploadAttachment } from './basecampClient';

export const MIN_PDFS_PER_TASK = 2;
export const MAX_USES_PER_TASK = 1;
export const MAX_USES_PER_LIST = 3;

/* ------------------------------------------------------------------ create */

/** A ticket body in the kit-to-ladder shape (render_ladder.js), so any AI opening the to-do has the whole picture. */
export interface TicketBody {
  what: string;
  why: string;
  /** Links or facts to read first. `[label](https://...)` becomes a link. */
  inputs: string[];
  facts?: string[];
  doneWhen: string[];
  howCloses: string;
}

export const REQUIRED_SECTIONS = ['What', 'Why', 'Inputs', 'Done when', 'How this closes'] as const;

const filled = (v: unknown): boolean =>
  Array.isArray(v) ? v.some((x) => String(x ?? '').trim() !== '') : String(v ?? '').trim() !== '';

/** The required sections this body leaves empty (empty list = complete). */
export function missingSections(b: Partial<TicketBody>): string[] {
  const have: Record<(typeof REQUIRED_SECTIONS)[number], unknown> = {
    What: b.what, Why: b.why, Inputs: b.inputs, 'Done when': b.doneWhen, 'How this closes': b.howCloses,
  };
  return REQUIRED_SECTIONS.filter((k) => !filled(have[k]));
}

const esc = (s: unknown): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Escaped text; `[label](https://url)` becomes a link (the only markup a body may carry). */
const inline = (s: string): string => esc(s).replace(/\[([^\]]+)\]\((https:\/\/[^)\s"]+)\)/g, '<a href="$2">$1</a>');
const head = (t: string) => `<div><strong>${esc(t)}</strong></div>`;
const para = (s: string) => `<div>${inline(s)}</div>`;
const list = (xs: string[]) => `<ul>${xs.filter((x) => String(x).trim()).map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`;

/** Basecamp rich text for a complete body. Call missingSections first; createTicket does. */
export function renderTicketBody(b: TicketBody): string {
  return [
    head('What'), para(b.what), '<br>',
    head('Why'), para(b.why), '<br>',
    head('Inputs (read these first)'), list(b.inputs), '<br>',
    ...(b.facts && filled(b.facts) ? [head('Facts'), list(b.facts), '<br>'] : []),
    head('Done when'), list(b.doneWhen), '<br>',
    head('How this closes'), para(b.howCloses),
  ].join('');
}

export interface CreateTicketInput {
  project: string;
  listId: string;
  title: string;
  body: TicketBody;
  assigneeIds: number[];
  dueOn: string;
  notify?: boolean;
}
export type CreateTicketResult = { ok: true; id: number } | { ok: false; reason: 'missing_sections'; missing: string[] };

export async function createTicket(t: CreateTicketInput): Promise<CreateTicketResult> {
  const missing = missingSections(t.body);
  if (!String(t.title || '').trim()) missing.unshift('Title');
  if (missing.length) return { ok: false, reason: 'missing_sections', missing };
  const todo = await bcPost<{ id: number }>(`/buckets/${t.project}/todolists/${t.listId}/todos.json`, {
    content: t.title,
    description: renderTicketBody(t.body),
    assignee_ids: t.assigneeIds,
    due_on: t.dueOn,
    notify: t.notify ?? false,
  });
  return { ok: true, id: todo.id };
}

/* ------------------------------------------------------------------- PDFs */

export interface PdfOnTodo { filename: string; filesize: number; blob: string }

/** Every PDF <bc-attachment> in one rich-text body (ported from bc-close.js extractPdfAttachments). */
export function extractPdfAttachments(html: string | null | undefined): PdfOnTodo[] {
  const out: PdfOnTodo[] = [];
  for (const m of String(html || '').matchAll(/<bc-attachment\b[^>]*>/gi)) {
    const tag = m[0];
    const attr = (n: string) => (tag.match(new RegExp(`${n}="([^"]*)"`, 'i')) || [])[1] || '';
    const filename = attr('filename');
    const url = attr('url') || attr('href') || attr('download-url');
    if (!attr('content-type').toLowerCase().includes('pdf') && !/\.pdf$/i.test(filename)) continue;
    out.push({ filename, filesize: Number(attr('filesize')) || 0, blob: (url.match(/\/blobs\/([0-9a-f-]{36})\//i) || [])[1] || '' });
  }
  return out;
}

/** "<lowercased name>:<bytes>", or the blob id when either is missing; null when it cannot be identified. */
export function pdfIdentity(p: PdfOnTodo): string | null {
  const name = String(p.filename || '').trim().toLowerCase();
  if (name && p.filesize > 0) return `${name}:${p.filesize}`;
  return p.blob ? `blob:${p.blob}` : null;
}

interface TodoJson { id: number; completed: boolean; description?: string; comments_count?: number; parent?: { id: number } }

/**
 * The Basecamp calls the gate makes. Default: this backend's basecampClient. A script that holds its own token (for
 * example a skill script run in the container) passes its own, so the rules are the same whoever closes.
 */
export interface BcGateApi {
  get<T>(path: string): Promise<T>;
  getAll<T>(path: string): Promise<T[]>;
  post<T>(path: string, body: unknown): Promise<T | null>;
}
const defaultApi: BcGateApi = { get: bcGet, getAll: bcGetAll, post: bcPost };

/** The to-do and every PDF on it (its description and all its comments). */
export async function pdfsOnTodo(project: string, todoId: number | string, api: BcGateApi = defaultApi): Promise<{ todo: TodoJson; pdfs: PdfOnTodo[] }> {
  const todo = await api.get<TodoJson>(`/buckets/${project}/todos/${todoId}.json`);
  return { todo, pdfs: await pdfsIn(project, todo, api) };
}

async function pdfsIn(project: string, todo: TodoJson, api: BcGateApi = defaultApi): Promise<PdfOnTodo[]> {
  const found = extractPdfAttachments(todo.description);
  if (todo.comments_count === 0) return found; // nothing more to read
  const comments = await api.getAll<{ content?: string }>(`/buckets/${project}/recordings/${todo.id}/comments.json`);
  for (const c of comments) found.push(...extractPdfAttachments(c.content));
  return found;
}

export interface PdfFile { name: string; bytes: Buffer; caption: string }

/**
 * Put PDFs on a to-do, each at most once: a file whose name is already on the to-do is skipped, so a retry after a
 * partial upload attaches only what is missing. One comment carries everything new.
 */
export async function attachPdfs(project: string, todoId: number | string, files: PdfFile[]): Promise<{ attached: string[]; skipped: string[]; commentId?: number }> {
  const { pdfs } = await pdfsOnTodo(project, todoId);
  const have = new Set(pdfs.map((p) => p.filename.trim().toLowerCase()));
  const todo = files.filter((f) => !have.has(f.name.trim().toLowerCase()));
  const skipped = files.filter((f) => have.has(f.name.trim().toLowerCase())).map((f) => f.name);
  if (!todo.length) return { attached: [], skipped };
  const parts: string[] = [];
  for (const f of todo) {
    const sgid = await bcUploadAttachment(f.name, f.bytes, 'application/pdf');
    parts.push(`<div><strong>${esc(f.caption)}</strong></div><bc-attachment sgid="${esc(sgid)}"></bc-attachment>`);
  }
  const c = await bcPost<{ id?: number } | null>(`/buckets/${project}/recordings/${todoId}/comments.json`, { content: parts.join('<br>') });
  return { attached: todo.map((f) => f.name), skipped, ...(c?.id ? { commentId: c.id } : {}) };
}

/* ------------------------------------------------------------------ close */

export type CloseRefusal = { ok: false; rule: 1 | 2 | 3 | 'unidentified' | 'no_list'; reason: string };
export type CloseTicketResult = { ok: true; already: boolean } | CloseRefusal;

const refuse = (rule: CloseRefusal['rule'], reason: string): CloseRefusal => ({ ok: false, rule, reason });

/**
 * The three rules, without closing: { ok: true, already } when the to-do may close (or already is), else the refusal.
 * Lets a caller check before it posts anything that says "closing this".
 */
export async function checkClose(project: string, todoId: number | string, api: BcGateApi = defaultApi): Promise<CloseTicketResult> {
  const { todo, pdfs } = await pdfsOnTodo(project, todoId, api);
  if (todo.completed) return { ok: true, already: true };
  if (pdfs.length < MIN_PDFS_PER_TASK) {
    return refuse(1, `A to-do needs at least ${MIN_PDFS_PER_TASK} visual PDFs to close; this one has ${pdfs.length}.`);
  }
  const perTask = new Map<string, number>();
  for (const p of pdfs) {
    const id = pdfIdentity(p);
    if (!id) return refuse('unidentified', 'An attachment has neither a file name with a size nor a blob id, so it cannot be identified.');
    perTask.set(id, (perTask.get(id) || 0) + 1);
  }
  const twice = [...perTask].filter(([, n]) => n > MAX_USES_PER_TASK);
  if (twice.length) return refuse(2, `The same PDF may appear at most once on a to-do. Repeated: ${twice.map(([h, n]) => `${h} x${n}`).join(', ')}.`);
  if (perTask.size < MIN_PDFS_PER_TASK) return refuse(1, `${pdfs.length} attachments are only ${perTask.size} distinct PDF(s).`);

  const listId = todo.parent?.id;
  if (!listId) return refuse('no_list', 'Could not tell which list this to-do is on, so rule 3 cannot be checked.');
  const base = `/buckets/${project}/todolists/${listId}/todos.json`;
  const siblings = [...(await api.getAll<TodoJson>(base)), ...(await api.getAll<TodoJson>(`${base}?completed=true`))];
  const usage = new Map([...perTask.keys()].map((h) => [h, 0]));
  const seen = new Set<number>();
  for (const s of siblings) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    for (const p of await pdfsIn(project, s, api)) {
      const h = pdfIdentity(p);
      if (h && usage.has(h)) usage.set(h, (usage.get(h) || 0) + 1);
    }
  }
  const over = [...usage].filter(([, n]) => n > MAX_USES_PER_LIST);
  if (over.length) return refuse(3, `A PDF may be used at most ${MAX_USES_PER_LIST} times across one list. Over: ${over.map(([h, n]) => `${h} used ${n}`).join(', ')}.`);

  return { ok: true, already: false };
}

/** Close a to-do only if the three rules hold (checkClose). Already closed = success with `already: true`. */
export async function closeTicket(project: string, todoId: number | string, api: BcGateApi = defaultApi): Promise<CloseTicketResult> {
  const verdict = await checkClose(project, todoId, api);
  if (!verdict.ok || verdict.already) return verdict;
  await api.post(`/buckets/${project}/todos/${todoId}/completion.json`, {});
  return { ok: true, already: false };
}
