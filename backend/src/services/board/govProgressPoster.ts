import { maskMoney } from './govPricing';
import { ctParts, UPDATES_PAUSED_AFTER } from './govProgressFlags';
import { centralTime } from './govWorkTabs';

/**
 * govProgressPoster (GP4, CC-20261205-sch1; Ali: "make sure the interns gov project is updating bc consistently while the
 * intern is working ... No one should have to think about anything"). PULL, not hooks: nothing on the intern's side changes.
 *
 * Every run (GovProgressPoster cron, 3,18,33,48 * * * *), for each gov contract with a Basecamp ticket that is still in
 * progress (not retired, not submitted), it reads the activity since the contract's cursor and posts one short comment
 * per event on the contract's to-do, as Ali (httpGovBcClient: its identity guard refuses a token that is not Ali's):
 *   tab_started   a gov_work_tabs row            "▶️ Tab 2 Draft started by Ama · 3:40 PM CT"
 *   tab_done      a tab whose steps all verified "✅ Tab 2 Draft finished by Ama · 3:40 PM CT" (vs the cursor's snapshot)
 *   doc_version   a new document version (not author_kind 'system')   "📄 Technical Approach v3 saved by Ama"
 *   gap_resolved  a gap answered                 "💬 A question was answered by Kofi"
 *   bundle        a new source file              "📦 A new source file was added"
 * The text is names, labels and counts only: no free text from documents, gaps or files (so no pricing can ride along),
 * and every name and title still goes through maskMoney.
 *
 * Idempotency: each event is claimed first by a unique key (claimEvent: 'prog:<kind>:<sourceId>'); a failed post is
 * released, so the next run retries it. Every comment ends with the visible marker "ref [gov-prog:<claimKey>]" (attempt 2):
 * a post that TIMED OUT may still have landed, so the marker is looked up before the claim is given back; found → kept
 * as posted. Not found (or the look failed) → released, and the KEY is remembered in the cursor's 'unsure' list: the next
 * run looks for that key's marker before posting it, so it is never posted twice. Attempt 4 (diagnostic): ONLY unsure keys
 * are looked up. A fresh key is posted straight away, however many comments the to-do has (attempt 3 looked up every
 * post once a contract had one failure, and a busy to-do stopped all its posts).
 * AT-MOST-ONCE, by design: if the process dies between the claim and the post (a deploy's SIGTERM, an OOM), the claim
 * stays and that one note is never posted. It is not retried, because the claim cannot tell "never sent" from "sent, the
 * answer lost", and a missing progress note is cheaper than a duplicate on a customer-visible to-do. The cursor still
 * passes it; the digest and the next events carry the story on. No claim TTL (attempt 3 decision, logged in the ledger).
 * Identity: the run posts only when the Basecamp token is confirmed to be Ali's (deps.identity, checked first when
 * unknown); otherwise it skips with one 'gov_progress_identity_unconfirmed' warn. Rate cap: CAP_PER_HOUR posts per contract per rolling hour; what does not fit
 * waits, and the next run with room folds everything waiting into ONE "+N more updates" comment (each folded event is
 * then marked 'progf:<kind>:<sourceId>', never posted again). Nothing is lost, nothing floods.
 * The cursor (gov_progress_cursor) advances only past events that were posted, folded or already handled. A contract's
 * FIRST scan only sets its cursor (now, plus the tabs already done): history is never replayed into Basecamp.
 * Digest: the first run after 17:00 Central on a day with at least one event posts one "Today on this contract" summary,
 * keyed 'digest:<YYYY-MM-DD>'; nothing on a quiet day.
 *
 * Failure: Basecamp down or the identity guard → that event is released, the contract's run stops there and its cursor
 * does not pass it; the failure streak grows, and at UPDATES_PAUSED_AFTER in a row 'gov_progress_stalled' is logged
 * (the card shows "Basecamp updates paused"). A read failure skips that contract this run. GOV_PROGRESS_POSTS=off (the
 * backstop to pausing the agent in Admin > Agents) logs 'gov_progress_disabled' and posts nothing.
 */
export const CAP_PER_HOUR = 4;
export const DIGEST_HOUR_CT = 17;

export type ActivityKind = 'tab_started' | 'tab_done' | 'doc_version' | 'gap_resolved' | 'bundle';
export interface Activity {
  kind: ActivityKind; id: string; at: string; who: string | null;
  tabNumber?: number; tabLabel?: string; docTitle?: string; version?: number;
}
export interface DoneTab { key: string; number: number; label: string; who: string | null }
export interface ProgressTicket { id: string; bucket: string; todoId: string }
export interface ProgressContract { projectId: string; title: string; ticket: ProgressTicket }
export interface Cursor {
  lastScanAt: string; lastActivityAt: string | null; lastDigestOn: string | null; doneTabs: string[]; overflow: boolean; failures: number;
  /** GP4 attempt 4: keys whose post timed out and was not seen on Basecamp; each is looked up before it is posted again. */
  unsure?: string[];
}
/** At most this many unsure keys are kept (oldest dropped, with one gov_progress_unsure_dropped warn per run). */
export const UNSURE_MAX = 50;
export interface ProgressDeps {
  enabled(): boolean;
  contracts(): Promise<ProgressContract[]>;
  cursor(projectId: string): Promise<Cursor | null>;
  saveCursor(projectId: string, c: Cursor): Promise<void>;
  /** tab_started / doc_version / gap_resolved / bundle with at >= sinceIso, oldest first. */
  activity(projectId: string, sinceIso: string): Promise<Activity[]>;
  doneTabs(projectId: string): Promise<DoneTab[]>;
  handledKeys(ticketId: string): Promise<Set<string>>;
  recentPosts(ticketId: string, sinceIso: string): Promise<number>;
  claim(ticketId: string, key: string): Promise<boolean>;
  release(ticketId: string, key: string): Promise<void>;
  post(ticket: ProgressTicket, html: string): Promise<string>;
  /** GP4 attempt 2: is a comment carrying this marker already on the to-do? (httpGovBcClient.findCommentWithMarker) */
  findMarker(ticket: ProgressTicket, marker: string): Promise<boolean>;
  /** GP4 attempt 2: the Basecamp token's identity, checked first when unknown. Only 'match' posts. */
  identity(): Promise<'match' | 'mismatch' | 'unknown'>;
  now(): Date;
  log(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void;
}
export interface RunSummary { contracts: number; posted: number; folded: number; digests: number; failed: number; skipped: number }

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const clean = (s: string | null | undefined, fallback: string): string => esc(maskMoney(String(s ?? '').trim()) || fallback);
const errorClass = (err: unknown): string => (err as { errorClass?: string; name?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

/** GP4 attempt 2: the visible marker every progress, fold and digest comment ends with (Basecamp drops hidden markup).
 * Bracketed so one key is never a prefix match of another. */
export const progressMarker = (claimKey: string): string => `[gov-prog:${claimKey}]`;
export const withRef = (text: string, claimKey: string): string => `${text}<br><em>ref ${esc(progressMarker(claimKey))}</em>`;

type Outcome = 'posted' | 'held' | 'failed';
/**
 * Claim, post (with its marker), and on a TimeoutError look for the marker before giving the claim back: a post that
 * timed out may have landed. Not seen → released AND added to 'unsure'; an unsure key is looked up BEFORE it is posted
 * again. Only unsure keys are ever looked up first. Marker found → kept, counted as posted.
 */
async function postOnce(c: ProgressContract, key: string, text: string, unsure: Set<string>, deps: ProgressDeps, event: string): Promise<Outcome> {
  if (!(await deps.claim(c.ticket.id, key))) return 'held'; // an overlapping run has it
  const marker = progressMarker(key);
  try {
    if (unsure.has(key) && await deps.findMarker(c.ticket, marker)) { unsure.delete(key); return 'posted'; }
    await deps.post(c.ticket, withRef(text, key));
    unsure.delete(key);
    return 'posted';
  } catch (err) {
    if (errorClass(err) === 'TimeoutError') {
      try { if (await deps.findMarker(c.ticket, marker)) { unsure.delete(key); return 'posted'; } } catch { /* unknown: unsure below */ }
      unsure.add(key); // it may still land: the next run looks before posting it
    }
    await deps.release(c.ticket.id, key);
    deps.log('warn', event, { project: c.projectId, key }, errorClass(err));
    return 'failed';
  }
}

export const eventKey = (a: Pick<Activity, 'kind' | 'id'>): string => `prog:${a.kind}:${a.id}`;
export const foldedKey = (a: Pick<Activity, 'kind' | 'id'>): string => `progf:${a.kind}:${a.id}`;

/** PURE. One event's comment (names, labels and counts only). */
export function eventText(a: Activity): string {
  const by = a.who ? ` by ${clean(a.who, 'the team')}` : '';
  const when = ` · ${esc(centralTime(a.at))}`;
  const tab = `Tab ${Number(a.tabNumber) || ''} ${clean(a.tabLabel, '')}`.replace(/\s+/g, ' ').trim();
  switch (a.kind) {
    case 'tab_started': return `▶️ ${tab} started${by}${when}`;
    case 'tab_done': return `✅ ${tab} finished${by}${when}`;
    case 'doc_version': return `📄 ${clean(a.docTitle, 'A document')} v${Number(a.version) || 1} saved${by}${when}`;
    case 'gap_resolved': return `💬 A question was answered${by}${when}`;
    case 'bundle': return `📦 A new source file was added${when}`;
    default: return `An update on this contract${when}`;
  }
}

/** PURE. The fold comment. */
export const foldText = (n: number, sinceIso: string): string =>
  `➕ ${n} more update${n === 1 ? '' : 's'} on this contract since ${esc(centralTime(sinceIso))}`;

/** PURE. The day's summary, or null on a quiet day. */
export function digestText(acts: readonly Activity[]): string | null {
  if (!acts.length) return null;
  const n = (k: ActivityKind) => acts.filter((a) => a.kind === k).length;
  const parts: Array<[number, string, string]> = [[n('tab_started'), 'tab started', 'tabs started'], [n('tab_done'), 'tab finished', 'tabs finished'],
    [n('doc_version'), 'document version saved', 'document versions saved'], [n('gap_resolved'), 'question answered', 'questions answered'],
    [n('bundle'), 'source file added', 'source files added']];
  const list = parts.filter(([c]) => c > 0).map(([c, one, many]) => `${c} ${c === 1 ? one : many}`);
  return `🗓️ Today on this contract: ${list.join(', ')}.`;
}

/** PURE. The instant Central midnight starts the date `ymd`. */
export function ctMidnight(ymd: string): Date {
  for (const h of ['05', '06']) { const d = new Date(`${ymd}T${h}:00:00Z`); const p = ctParts(d); if (p.ymd === ymd && p.hour === 0) return d; }
  return new Date(`${ymd}T06:00:00Z`);
}

const byTime = (a: Activity, b: Activity) => a.at.localeCompare(b.at) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id);
const maxAt = (xs: readonly string[], floor: string): string => xs.reduce((m, x) => (x > m ? x : m), floor);

/** One contract's run. Returns what it did; never throws for a Basecamp failure (that is counted). */
export async function runProject(c: ProgressContract, deps: ProgressDeps, sum: RunSummary): Promise<void> {
  const now = deps.now(), nowIso = now.toISOString();
  const cur = await deps.cursor(c.projectId);
  if (!cur) { // first scan: a baseline, nothing replayed
    const done = await deps.doneTabs(c.projectId);
    await deps.saveCursor(c.projectId, { lastScanAt: nowIso, lastActivityAt: null, lastDigestOn: null, doneTabs: done.map((t) => t.key), overflow: false, failures: 0, unsure: [] });
    return;
  }
  const [acts, done, handled] = await Promise.all([deps.activity(c.projectId, cur.lastScanAt), deps.doneTabs(c.projectId), deps.handledKeys(c.ticket.id)]);
  const doneEvents: Activity[] = done.filter((t) => !cur.doneTabs.includes(t.key))
    .map((t) => ({ kind: 'tab_done', id: t.key, at: nowIso, who: t.who, tabNumber: t.number, tabLabel: t.label }));
  const events = [...acts, ...doneEvents].sort(byTime);
  const isHandled = (a: Activity) => handled.has(eventKey(a)) || handled.has(foldedKey(a));
  const pending = events.filter((a) => !isHandled(a));
  const handledNow: Activity[] = events.filter(isHandled);
  let overflow = cur.overflow, failed = false, posted = false;
  const unsure = new Set(cur.unsure ?? []); // keys whose earlier post may have landed: only these are looked up first

  const room = pending.length ? CAP_PER_HOUR - await deps.recentPosts(c.ticket.id, new Date(now.getTime() - 3_600_000).toISOString()) : 0;
  if (pending.length && room > 0 && cur.overflow) {
    const last = pending[pending.length - 1];
    const r = await postOnce(c, `prog:fold:${last.kind}:${last.id}`, foldText(pending.length, pending[0].at), unsure, deps, 'gov_progress_post_failed');
    if (r === 'failed') failed = true;
    else {
      if (r === 'posted') { posted = true; sum.folded += pending.length; for (const a of pending) await deps.claim(c.ticket.id, foldedKey(a)); }
      handledNow.push(...pending); overflow = false;
    }
  } else if (pending.length && room > 0) {
    for (const a of pending.slice(0, room)) {
      const r = await postOnce(c, eventKey(a), eventText(a), unsure, deps, 'gov_progress_post_failed');
      if (r === 'failed') { failed = true; break; }
      if (r === 'posted') { posted = true; sum.posted++; }
      handledNow.push(a);
    }
    overflow = !failed && pending.length > room;
  }

  let lastDigestOn = cur.lastDigestOn;
  const today = ctParts(now);
  if (!failed && today.hour >= DIGEST_HOUR_CT && lastDigestOn !== today.ymd) {
    const todays = [...(await deps.activity(c.projectId, ctMidnight(today.ymd).toISOString())), ...doneEvents];
    const text = digestText(todays);
    if (text) {
      const r = await postOnce(c, `digest:${today.ymd}`, text, unsure, deps, 'gov_progress_digest_failed');
      if (r === 'failed') failed = true;
      else { if (r === 'posted') { posted = true; sum.digests++; } lastDigestOn = today.ymd; } // 'held': an earlier run has it
    }
  }

  const failures = failed ? cur.failures + 1 : posted ? 0 : cur.failures;
  if (failed) { sum.failed++; if (failures === UPDATES_PAUSED_AFTER) deps.log('error', 'gov_progress_stalled', { project: c.projectId, failures }, 'UpstreamUnavailable'); }
  // The cursor stops AT the oldest activity still waiting (the read is >=, keys dedupe), else moves to the newest seen.
  const waiting = acts.filter((a) => !handledNow.includes(a)).sort(byTime);
  const unsureKept = [...unsure].filter((k) => !k.includes(','));
  if (unsureKept.length > UNSURE_MAX) { // GP4 attempt 5: the oldest are dropped; say so once (a dropped key posts without a look)
    deps.log('warn', 'gov_progress_unsure_dropped', { project: c.projectId, dropped: unsureKept.length - UNSURE_MAX, kept: UNSURE_MAX }, 'UnsureCapReached');
  }
  await deps.saveCursor(c.projectId, {
    lastScanAt: waiting.length ? waiting[0].at : maxAt(acts.map((a) => a.at), cur.lastScanAt),
    lastActivityAt: maxAt(acts.map((a) => a.at), cur.lastActivityAt ?? '') || null,
    lastDigestOn,
    doneTabs: [...new Set([...cur.doneTabs, ...handledNow.filter((a) => a.kind === 'tab_done').map((a) => a.id)])],
    overflow, failures, unsure: unsureKept.slice(-UNSURE_MAX),
  });
}

export async function runGovProgress(deps: ProgressDeps): Promise<RunSummary> {
  const sum: RunSummary = { contracts: 0, posted: 0, folded: 0, digests: 0, failed: 0, skipped: 0 };
  if (!deps.enabled()) { deps.log('info', 'gov_progress_disabled', {}); return sum; }
  const contracts = await deps.contracts();
  // GP4 attempt 2: unattended, so it posts only on a confirmed Ali token. Unknown → checked first (deps.identity);
  // still not 'match' → the whole run is skipped with one warn, and nothing moves (the next run tries again).
  if (contracts.length) {
    const who = await deps.identity().catch(() => 'unknown' as const);
    if (who !== 'match') { deps.log('warn', 'gov_progress_identity_unconfirmed', { identity: who, contracts: contracts.length }, 'BasecampIdentityUnconfirmed'); return sum; }
  }
  for (const c of contracts) {
    sum.contracts++;
    try { await runProject(c, deps, sum); } catch (err) {
      sum.skipped++;
      deps.log('warn', 'gov_progress_contract_skipped', { project: c.projectId }, errorClass(err));
    }
  }
  deps.log('info', 'gov_progress_run', { ...sum });
  return sum;
}
