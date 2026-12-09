/**
 * intakeBriefPost (EI2, CC-20261205-sch1): 📤 Post Brief puts one customer's Brief on their Basecamp list as one comment.
 * Ali 2026-12-08: "everything done automatically updates Basecamp".
 *
 * What is posted: a FIXED template the server fills from the intake's own client file. The client sends nothing (the
 * route takes an empty body), so no HTML or text from the board can reach Basecamp. The Basecamp feed (EI4a) is not in
 * it yet (build note 2). Kept OUT of Basecamp on purpose, because that list is read by more people than Ali:
 *   - every amount: pricing never goes to Basecamp. The pilot options, the options email and the proposal are left out
 *     whole, and every free-text line that names money is replaced WHOLE by HIDDEN (scrubLine). Money is govPricing's
 *     MONEY (symbols, codes, pricing words) plus, for an intake's own words (EI2 attempt 2): a scaled figure ("48k",
 *     "48 thousand", "2 million"; a bare "m" only on 2+ digits, so the company "3M" stays), a bare figure of 5+ digits or
 *     with thousands commas ("48000", "48,000"), and a figure of 4+ digits next to pay / spend / budget / cost / price /
 *     fee / rate / monthly / annually / a year / per ("we pay 9000 monthly");
 *   - contact details: every email address and phone number INSIDE any free-text field is replaced by "[contact hidden]"
 *     (scrubLine runs on every field the template prints: name, role, department, start, service, process, the write-up,
 *     every timeline line including the lost reason); emails and calls with them and transcripts are not in it at all.
 * Every value is HTML-escaped into the template; numbers we compute ourselves (people, hours a year) are printed only when
 * they are finite numbers, else "—".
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
export const CONTACT_HIDDEN = '[contact hidden]';
const BARE_AMOUNT = /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d{5,}(?:\.\d+)?\b/;
// A scaled figure: 48k, 48K, 4.5 mm, 2bn, 48 thousand, 2 million. "m" alone only after 2+ digits or a decimal (3M is a company).
const SCALED = /\b\d[\d.,]*\s?(?:k|mm|bn|thousand|million|billion)\b|\b(?:\d{2,}|\d+\.\d+)\s?m\b/i;
const MONEY_WORD = String.raw`(?:\b(?:pay|pays|paid|paying|spend|spends|spent|spending|budget(?:s|ed)?|costs?|costing|price[ds]?|fees?|rates?|monthly|annually|yearly|per)\b|\ba\s+(?:year|month)\b)`;
// A figure of 4+ digits within a few words of a money word, either side ("we pay 9000 monthly", "9000 a month").
const NEAR_MONEY = new RegExp(`${MONEY_WORD}[^.;\\n]{0,40}?\\b\\d{4,}\\b|\\b\\d{4,}\\b[^.;\\n]{0,40}?${MONEY_WORD}`, 'i');
const EMAIL = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[a-z]{2,}/gi;
// 214-555-1234, (214) 555-1234, 214.555.1234, +1 214 555 1234, 2145551234.
const PHONE = /(?:\+?\d{1,2}[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
const LINE_CAP = 300;

const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Pure. Does this text name an amount (govPricing MONEY, or one of the intake rules above)? */
export function namesAmount(s: string): boolean {
  return MONEY.test(s) || BARE_AMOUNT.test(s) || SCALED.test(s) || NEAR_MONEY.test(s);
}

/** Pure. One line of customer or AI text, safe for Basecamp: emails and phone numbers in it are replaced, then an amount
 * anywhere in what is left hides the whole line. */
export function scrubLine(v: unknown): string {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().replace(EMAIL, CONTACT_HIDDEN).replace(PHONE, CONTACT_HIDDEN).slice(0, LINE_CAP);
  return namesAmount(s) ? HIDDEN : s;
}
/** Pure. A count we print ourselves: a finite number, else "—" (never NaN). */
const count = (n: unknown): string => (n === null || n === undefined || n === '' || !Number.isFinite(Number(n)) ? '—' : String(Number(n)));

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
      li('People doing the work', count(b.peopleCount)),
      li('Hours a year', count(b.hoursPerYear)),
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
