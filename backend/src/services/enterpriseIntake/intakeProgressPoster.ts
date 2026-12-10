import { ctParts, UPDATES_PAUSED_AFTER } from '../board/govProgressFlags';
import { ctMidnight } from '../board/govProgressPoster';
import { centralTime } from '../board/govWorkTabs';
import { errorClassOf } from '../board/bcTimeBudget';
import type { TabActivityRow } from './intakeTabActivity';

/**
 * intakeProgressPoster (EI4b, CC-20261205-sch1; Ali 2026-12-08: "everything done automatically updates Basecamp ... a
 * constant loop that no one has to think about"). The GP4 design (govProgressPoster) for an Enterprise intake's list.
 *
 * Every run (IntakeProgressPoster cron, 4,19,34,49 * * * *), for each intake with a Basecamp list that is not signed or
 * lost, it posts one short comment per NEW event on the list, as Ali (identity confirmed first, or the run is skipped):
 *   tab_opened             "🖥️ Ali opened the work tab · Dec 8, 3:40 PM CT"
 *   brief_opened           "📋 Brief opened · …"
 *   tab_state needs        "⏳ The work tab is waiting on Ali. · …"
 *   tab_state stopped      "✅ The work tab finished a step. · …"
 *   cc_ready:<project id>  "🧭 The Command Center is ready" (the first time a build is ready for the intake)
 * ONLY these. 'working' is never posted (noise): it only counts as activity. Everything someone else already posts is
 * left out (the sweep: write-up, files, research, emails, calls, meetings; the action notes: options sent, proposal
 * drafted / sent, signed, lost; the stage, a list rename; Post Brief, itself a post): the disjointness test proves it.
 * EI4b attempt 2 (coordinator 2026-12-09, the EI2 option-A rule): a post NEVER carries the tab's ask or any other free
 * text. Every post is fixed text plus structured fields only: the time, and a footer with the intake's company name
 * (whitespace collapsed, capped at COMPANY_CAP, HTML-escaped) and its Customer record link (an https
 * /admin/enterprise-clients/<uuid> URL, else left out). The digest is counts and fixed text. The (scrubbed) ask stays
 * in intake_tab_activity for the in-app board only.
 *
 * Idempotency: each event is claimed first in intake_bc_events by a unique key (tab:<kind>:<state>:<minute ISO>,
 * cc_ready:<project id>, fold:<key>, digest:<YYYY-MM-DD>); a failed post is released so the next run retries. Every comment
 * ends with the visible marker "ref [intake-prog:<key>]": a post that TIMED OUT may have landed, so the marker is looked
 * up before the claim is given back; found → kept. Not found → released, and the key is kept 'unsure' in the cursor: the
 * next run looks for its marker before posting it again. AT-MOST-ONCE (as GP4): a process killed between claim and post
 * leaves the claim, and that one note is never posted, which is cheaper than a duplicate on a list the customer's team reads.
 * Rate cap: CAP_PER_HOUR posts per intake per rolling hour; the rest wait, and the next run with room folds everything
 * waiting into ONE "+N more" comment (each folded event claimed 'f:<key>', never posted again).
 * Cursor (intake_progress_cursor): advances only past rows posted, folded or not postable ('working'); a first scan
 * claims an already-ready Command Center silently, so history is never replayed into Basecamp.
 * Digest: the first run after 17:00 Central on a day with tab activity posts "🗓️ Today in the work tab: …"; nothing on
 * a quiet day.
 * Failure: Basecamp down → that event is released, the intake's run stops there and its cursor does not pass it; the
 * streak grows, and at UPDATES_PAUSED_AFTER runs 'intake_progress_stalled' is logged (the card shows "Basecamp updates
 * paused"). A read failure skips that intake this run. INTAKE_PROGRESS_POSTS=off (the backstop to pausing the agent in
 * Admin > Agents) logs 'intake_progress_disabled' and posts nothing.
 */
export const CAP_PER_HOUR = 4;
export const DIGEST_HOUR_CT = 17;
export const UNSURE_MAX = 50;
export const COMPANY_CAP = 120;

/** company and recordUrl: the structured footer every post carries (absent → left out). */
export interface ProgressIntake { id: string; bucket: string; listId: string; understandingId: string | null; company?: string | null; recordUrl?: string | null }
export interface IntakeCursor { lastActivityAt: string | null; lastDigestOn: string | null; failures: number; overflow: boolean; unsure: string[] }
export interface IntakeProgressDeps {
  enabled(): boolean;
  intakes(): Promise<ProgressIntake[]>;
  cursor(intakeId: string): Promise<IntakeCursor | null>;
  saveCursor(intakeId: string, c: IntakeCursor): Promise<void>;
  /** Tab activity rows at or after sinceIso (null: all), oldest first. */
  activity(intakeId: string, sinceIso: string | null): Promise<TabActivityRow[]>;
  /** The Command Center's project id when its build is ready, else null. */
  ccReady(i: ProgressIntake): Promise<string | null>;
  handledKeys(intakeId: string): Promise<Set<string>>;
  /** How many of THIS poster's comments (not 'f:' fold claims, not Post Brief) landed at or after sinceIso. */
  recentPosts(intakeId: string, sinceIso: string): Promise<number>;
  claim(intakeId: string, key: string): Promise<boolean>;
  release(intakeId: string, key: string): Promise<void>;
  post(i: ProgressIntake, html: string): Promise<void>;
  findMarker(i: ProgressIntake, marker: string): Promise<boolean>;
  identity(): Promise<'match' | 'mismatch' | 'unknown'>;
  now(): Date;
  log(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void;
}
export interface IntakeRunSummary { intakes: number; posted: number; folded: number; digests: number; failed: number; skipped: number }
export interface IntakeEvent { key: string; at: string; text: string }

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const errorClass = (err: unknown): string => errorClassOf(err);
const isoOf = (v: unknown): string => { const d = new Date(v as string); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); };

export const intakeMarker = (key: string): string => `[intake-prog:${key}]`;
export const withRef = (text: string, key: string): string => `${text}<br><em>ref ${esc(intakeMarker(key))}</em>`;
const RECORD_URL = /^https:\/\/[a-z0-9.-]+(?::\d+)?\/admin\/enterprise-clients\/[0-9a-f-]{36}$/i;
/** PURE. The structured footer: the company name and the Customer record link, each only when present and valid. */
export function intakeFooter(i: Pick<ProgressIntake, 'company' | 'recordUrl'>): string {
  const company = String(i.company ?? '').replace(/\s+/g, ' ').trim().slice(0, COMPANY_CAP);
  const parts = [company ? esc(company) : '', i.recordUrl && RECORD_URL.test(i.recordUrl) ? `<a href="${esc(i.recordUrl)}">Customer record</a>` : ''].filter(Boolean);
  return parts.length ? `<br>${parts.join(' · ')}` : '';
}
export const foldedKey = (key: string): string => `f:${key}`;
export const tabKey = (r: Pick<TabActivityRow, 'kind' | 'state' | 'at_minute'>): string => `tab:${r.kind}:${r.state || '-'}:${isoOf(r.at_minute)}`;

/** PURE. One tab row's comment, or null when it is not posted ('working', an unknown kind). Fixed text and the time: it
 * never reads the ask (the type does not even take it). */
export function tabText(r: Pick<TabActivityRow, 'kind' | 'state' | 'at_minute'>): string | null {
  const when = ` · ${esc(centralTime(isoOf(r.at_minute)))}`;
  if (r.kind === 'tab_opened') return `🖥️ Ali opened the work tab${when}`;
  if (r.kind === 'brief_opened') return `📋 Brief opened${when}`;
  if (r.kind === 'tab_state' && r.state === 'needs') return `⏳ The work tab is waiting on Ali.${when}`;
  if (r.kind === 'tab_state' && r.state === 'stopped') return `✅ The work tab finished a step.${when}`;
  return null;
}
export const CC_READY_TEXT = '🧭 The Command Center is ready';
export const foldText = (n: number, sinceIso: string): string =>
  `➕ ${n} more update${n === 1 ? '' : 's'} from the work tab since ${esc(centralTime(sinceIso))}`;

/** PURE. The day's summary from its tab rows, or null on a quiet day. */
export function digestText(rows: readonly Pick<TabActivityRow, 'kind' | 'state'>[]): string | null {
  if (!rows.length) return null;
  const n = (k: string, s?: string) => rows.filter((r) => r.kind === k && (s === undefined || r.state === s)).length;
  const parts: Array<[number, string, string]> = [[n('tab_opened'), 'time the tab was opened', 'times the tab was opened'],
    [n('brief_opened'), 'Brief opened', 'Briefs opened'], [n('tab_state', 'needs'), 'wait on Ali', 'waits on Ali'],
    [n('tab_state', 'stopped'), 'step finished', 'steps finished'], [n('tab_state', 'working'), 'working spell', 'working spells']];
  const list = parts.filter(([c]) => c > 0).map(([c, one, many]) => `${c} ${c === 1 ? one : many}`);
  return `🗓️ Today in the work tab: ${list.join(', ')}.`;
}

type Outcome = 'posted' | 'held' | 'failed';
/** Claim, post with its marker; on a TimeoutError look for the marker before giving the claim back (govProgressPoster). */
async function postOnce(i: ProgressIntake, key: string, text: string, unsure: Set<string>, deps: IntakeProgressDeps, event: string): Promise<Outcome> {
  if (!(await deps.claim(i.id, key))) return 'held';
  const marker = intakeMarker(key);
  try {
    if (unsure.has(key) && await deps.findMarker(i, marker)) { unsure.delete(key); return 'posted'; }
    await deps.post(i, withRef(text + intakeFooter(i), key));
    unsure.delete(key);
    return 'posted';
  } catch (err) {
    if (errorClass(err) === 'TimeoutError') {
      try { if (await deps.findMarker(i, marker)) { unsure.delete(key); return 'posted'; } } catch (e) {
        deps.log('warn', 'intake_progress_lookup_failed', { intake_id: i.id, key }, errorClass(e));
      }
      unsure.add(key);
    }
    await deps.release(i.id, key);
    deps.log('warn', event, { intake_id: i.id, key }, errorClass(err));
    return 'failed';
  }
}

/** One intake's run. Never throws for a Basecamp failure (counted); a read failure throws (the caller skips it). */
export async function runIntake(i: ProgressIntake, deps: IntakeProgressDeps, sum: IntakeRunSummary): Promise<void> {
  const now = deps.now();
  let cur = await deps.cursor(i.id);
  if (!cur) { // first scan: a Command Center that is already ready is history, claimed without a post
    const pid = await deps.ccReady(i);
    if (pid) await deps.claim(i.id, `cc_ready:${pid}`);
    cur = { lastActivityAt: null, lastDigestOn: null, failures: 0, overflow: false, unsure: [] };
  }
  const [rows, pid, handled] = await Promise.all([deps.activity(i.id, cur.lastActivityAt), deps.ccReady(i), deps.handledKeys(i.id)]);
  const events: IntakeEvent[] = [];
  for (const r of rows) { const text = tabText(r); if (text) events.push({ key: tabKey(r), at: isoOf(r.at_minute), text }); }
  if (pid) events.push({ key: `cc_ready:${pid}`, at: now.toISOString(), text: CC_READY_TEXT });
  const isHandled = (e: IntakeEvent) => handled.has(e.key) || handled.has(foldedKey(e.key));
  const pending = events.filter((e) => !isHandled(e));
  const done = new Set(events.filter(isHandled).map((e) => e.key));
  const unsure = new Set(cur.unsure);
  let overflow = cur.overflow, failed = false, posted = false;

  const room = pending.length ? CAP_PER_HOUR - await deps.recentPosts(i.id, new Date(now.getTime() - 3_600_000).toISOString()) : 0;
  if (pending.length && room > 0 && cur.overflow) {
    const last = pending[pending.length - 1];
    const r = await postOnce(i, `fold:${last.key}`, foldText(pending.length, pending[0].at), unsure, deps, 'intake_progress_post_failed');
    if (r === 'failed') failed = true;
    else {
      if (r === 'posted') { posted = true; sum.folded += pending.length; for (const e of pending) await deps.claim(i.id, foldedKey(e.key)); }
      for (const e of pending) done.add(e.key);
      overflow = false;
    }
  } else if (pending.length && room > 0) {
    for (const e of pending.slice(0, room)) {
      const r = await postOnce(i, e.key, e.text, unsure, deps, 'intake_progress_post_failed');
      if (r === 'failed') { failed = true; break; }
      if (r === 'posted') { posted = true; sum.posted++; }
      done.add(e.key);
    }
    overflow = !failed && pending.length > room;
  }

  let lastDigestOn = cur.lastDigestOn;
  const today = ctParts(now);
  if (!failed && today.hour >= DIGEST_HOUR_CT && lastDigestOn !== today.ymd) {
    const text = digestText(await deps.activity(i.id, ctMidnight(today.ymd).toISOString()));
    if (text) {
      const r = await postOnce(i, `digest:${today.ymd}`, text, unsure, deps, 'intake_progress_digest_failed');
      if (r === 'failed') failed = true;
      else { if (r === 'posted') { posted = true; sum.digests++; } lastDigestOn = today.ymd; }
    }
  }

  const failures = failed ? cur.failures + 1 : posted ? 0 : cur.failures;
  if (failed) { sum.failed++; if (failures === UPDATES_PAUSED_AFTER) deps.log('error', 'intake_progress_stalled', { intake_id: i.id, failures }, 'UpstreamUnavailable'); }
  // The cursor stops AT the oldest postable row still waiting (the read is >=, keys dedupe), else at the newest row seen.
  const waiting = rows.filter((r) => { const t = tabText(r); return t && !done.has(tabKey(r)); }).map((r) => isoOf(r.at_minute)).sort();
  const newest = rows.map((r) => isoOf(r.at_minute)).sort().pop();
  const unsureKept = [...unsure];
  if (unsureKept.length > UNSURE_MAX) deps.log('warn', 'intake_progress_unsure_dropped', { intake_id: i.id, dropped: unsureKept.length - UNSURE_MAX, kept: UNSURE_MAX }, 'UnsureCapReached');
  await deps.saveCursor(i.id, {
    lastActivityAt: waiting.length ? waiting[0] : newest ?? cur.lastActivityAt,
    lastDigestOn, failures, overflow, unsure: unsureKept.slice(-UNSURE_MAX),
  });
}

export async function runIntakeProgress(deps: IntakeProgressDeps): Promise<IntakeRunSummary> {
  const sum: IntakeRunSummary = { intakes: 0, posted: 0, folded: 0, digests: 0, failed: 0, skipped: 0 };
  if (!deps.enabled()) { deps.log('info', 'intake_progress_disabled', {}); return sum; }
  const intakes = await deps.intakes();
  if (intakes.length) { // unattended: only on a confirmed Ali token (govProgressPoster attempt 2)
    const who = await deps.identity().catch(() => 'unknown' as const);
    if (who !== 'match') { deps.log('warn', 'intake_progress_identity_unconfirmed', { identity: who, intakes: intakes.length }, 'BasecampIdentityUnconfirmed'); return sum; }
  }
  for (const i of intakes) {
    sum.intakes++;
    try { await runIntake(i, deps, sum); } catch (err) {
      sum.skipped++;
      deps.log('warn', 'intake_progress_intake_skipped', { intake_id: i.id }, errorClass(err));
    }
  }
  deps.log('info', 'intake_progress_run', { ...sum });
  return sum;
}
