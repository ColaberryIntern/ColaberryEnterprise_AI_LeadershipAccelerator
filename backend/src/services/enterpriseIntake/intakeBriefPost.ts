/**
 * intakeBriefPost (EI2, CC-20261205-sch1): 📤 Post Brief puts one customer's Brief on their Basecamp list as one comment.
 * Ali 2026-12-08: "everything done automatically updates Basecamp".
 *
 * What is posted: a FIXED template the server fills from the intake's own client file. The client sends nothing (the
 * route takes an empty body), so no HTML or text from the board can reach Basecamp. The Basecamp feed (EI4a) is not in
 * it yet (build note 2). Kept OUT of Basecamp on purpose, because that list is read by more people than Ali:
 *   - every amount: pricing never goes to Basecamp. The pilot options, the options email and the proposal are left out
 *     whole, and every free-text line that names money (govPricing MONEY, or a bare figure like "48000") is replaced;
 *   - contact details (email, phone), emails and calls with them, transcripts.
 * Every value is HTML-escaped into the template; numbers we compute ourselves (people, hours a year) are not scrubbed.
 *
 * Idempotency: claimed first in intake_bc_events (lazy, PRIMARY KEY (intake_id, event_key)) by
 * 'brief:<YYYY-MM-DD Central>:<sha256(html)[0:16]>': the same Brief twice a day posts once ("just posted"); a changed
 * Brief posts. The comment ends with a visible "ref [intake-brief:<key>]" marker.
 * Failure: a failed post releases the claim, so pressing again retries. A TIMED-OUT post may have landed (bcPost never
 * retries a POST), so the list's comments are searched for the marker first: found → kept as posted. If that search
 * fails too, the claim is released and the error returned (a second press may then post twice: logged as the one
 * known duplicate window). Identity: when the last Basecamp identity check says the token is not Ali's, nothing is
 * posted (502 BasecampIdentityMismatch), the govBasecampClient pattern (build note 3).
 */
import { createHash } from 'crypto';
import { MONEY } from '../board/govPricing';
import { isUnavailable, type ClientFile } from './enterpriseClientFile';

export const HIDDEN = '[left out: amounts stay off Basecamp]';
const BARE_AMOUNT = /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d{5,}(?:\.\d+)?\b/;
const LINE_CAP = 300;

const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Pure. One line of customer or AI text, safe for Basecamp: an amount anywhere in it hides the whole line. */
export function scrubLine(v: unknown): string {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, LINE_CAP);
  return MONEY.test(s) || BARE_AMOUNT.test(s) ? HIDDEN : s;
}

export const centralDay = (d: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const when = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' }).format(d);
};
const BUILD: Record<string, string> = { not_interviewed: 'not started (no AI interview yet)', waiting: 'waiting to start', started: 'started', refused: 'not started' };

/** Pure. The Brief as Basecamp comment HTML (without the ref marker). */
export function briefHtml(f: ClientFile, now: Date): string {
  const b = f.base;
  const li = (k: string, v: string) => `<li><strong>${esc(k)}:</strong> ${esc(v || 'not stated')}</li>`;
  const out: string[] = [];
  if (isUnavailable(b)) {
    out.push(`<div><strong>📋 Brief · ${esc(when(now.toISOString()))}</strong></div>`, `<div>The customer record could not be read just now.</div>`);
  } else {
    out.push(`<div><strong>📋 Brief: ${esc(scrubLine(b.company || b.fullName))} · ${esc(when(now.toISOString()))}</strong></div>`);
    out.push('<ul>',
      li('Stage', scrubLine(b.stage)),
      li('Contact', scrubLine([b.fullName, b.role].filter(Boolean).join(', '))),
      li('Department', scrubLine(b.department)),
      li('People doing the work', b.peopleCount == null ? '' : String(Number(b.peopleCount))),
      li('Hours a year', b.hoursPerYear == null ? '' : String(Number(b.hoursPerYear))),
      li('Wants to start', scrubLine(b.startTiming)),
      li('Service', scrubLine(b.service)),
      '</ul>');
    out.push(`<div><strong>What they told us</strong></div><div>${esc(scrubLine(b.process) || 'not stated')}</div>`);
    const w = (b.writeup || []).slice(0, 12);
    if (w.length) out.push('<div><strong>Interview write-up</strong></div><ul>', ...w.map((x) => li(scrubLine(x.dimension), scrubLine(x.value))), '</ul>');
  }
  out.push(`<div><strong>Command Center and demo:</strong> ${esc(BUILD[f.build.state] || 'unknown')}</div>`);
  const t = f.timeline.filter((x) => !/^Email /.test(x.what)).slice(-8);
  if (t.length) out.push('<div><strong>Latest</strong></div><ul>', ...t.map((x) => `<li>${esc(when(x.at))}: ${esc(scrubLine(x.what))}</li>`), '</ul>');
  if (/^https:\/\//.test(f.urls.enterprise)) out.push(`<div><a href="${esc(f.urls.enterprise)}">Enterprise record</a></div>`);
  out.push('<div><em>Posted from SYNAPSE. Amounts and contact details are kept off Basecamp.</em></div>');
  return out.join('');
}

export const briefKey = (html: string, now: Date): string =>
  `brief:${centralDay(now)}:${createHash('sha256').update(html).digest('hex').slice(0, 16)}`;
export const briefMarker = (key: string): string => `[intake-brief:${key}]`;

export interface BriefPostDeps {
  /** The last Basecamp identity verdict, or null when none has run (govBasecampClient.ts pattern). */
  identity(): 'match' | 'mismatch' | 'unknown' | null;
  claim(intakeId: string, key: string): Promise<boolean>;
  release(intakeId: string, key: string): Promise<void>;
  post(html: string): Promise<void>;
  /** Is a comment carrying this marker already on the list? */
  findMarker(marker: string): Promise<boolean>;
  log(event: string, context: Record<string, unknown>, errorClass?: string): void;
}
export type BriefPostOutcome = { posted: true; key: string } | { posted: false; reason: 'just_posted' | 'identity_mismatch' };

const errorClassOf = (err: unknown): string => (err as { error_class?: string; errorClass?: string; name?: string })?.error_class
  || (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

/** Post one Brief. The caller has already checked that the intake has a Basecamp list. Throws on a failed post. */
export async function postBrief(intakeId: string, file: ClientFile, now: Date, deps: BriefPostDeps): Promise<BriefPostOutcome> {
  if (deps.identity() === 'mismatch') {
    deps.log('intake_brief_post_refused', { intake_id: intakeId }, 'BasecampIdentityMismatch');
    return { posted: false, reason: 'identity_mismatch' };
  }
  const html = briefHtml(file, now);
  const key = briefKey(html, now);
  if (!(await deps.claim(intakeId, key))) return { posted: false, reason: 'just_posted' };
  const marker = briefMarker(key);
  try {
    await deps.post(`${html}<div><em>ref ${esc(marker)}</em></div>`);
    return { posted: true, key };
  } catch (err) {
    const cls = errorClassOf(err);
    if (cls === 'TimeoutError') { // ops bcPost: BcTimeoutError.error_class
      try { if (await deps.findMarker(marker)) return { posted: true, key }; } catch (e) {
        deps.log('intake_brief_lookup_failed', { intake_id: intakeId }, errorClassOf(e));
      }
    }
    await deps.release(intakeId, key);
    deps.log('intake_brief_post_failed', { intake_id: intakeId }, cls);
    throw new BriefPostFailed(cls);
  }
}

/** Basecamp did not take the Brief; the claim is released. timedOut: it may still have landed (the lookup failed too). */
export class BriefPostFailed extends Error {
  readonly name = 'BriefPostFailed';
  readonly timedOut: boolean;
  constructor(readonly errorClass: string) {
    super(`Basecamp did not take the Brief (${errorClass}).`);
    this.timedOut = errorClass === 'TimeoutError';
  }
}
