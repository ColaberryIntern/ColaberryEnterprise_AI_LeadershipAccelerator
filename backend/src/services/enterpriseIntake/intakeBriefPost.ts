/**
 * intakeBriefPost (EI2, CC-20261205-sch1): 📤 Post Brief puts one customer's Brief on their Basecamp list as one comment.
 * Ali 2026-12-08: "everything done automatically updates Basecamp".
 *
 * EI2 attempt 4 (option A, structured fields only; coordinator 2026-12-09): the Basecamp list is read by more people than
 * Ali, so the Brief posts ONLY the fields in BRIEF_FIELDS below, every one a name, an enum, a date, a count or our own
 * link. It prints NO free-text field the customer or the AI wrote: no role, process, write-up, notes, lost reason,
 * summaries, request or ask text, email bodies, subjects, transcripts, pilot options or proposal. Attempts 1-3 tried to
 * find amounts and phone numbers inside that text with patterns and kept missing formats; there is no pattern path now.
 *
 * How the allowlist holds:
 *   - briefFacts(file) is the ONLY reader of the client file. It copies each allowed field into BriefFacts by name, and an
 *     enum outside its known list (stage, engagement, build state) becomes null, never the raw string.
 *   - briefHtml(facts) takes BriefFacts only, never the client file or any other object, and renders through ROWS, a
 *     Record over every BriefFacts key: adding a field to BriefFacts does not compile until it has a row, and the tests
 *     pin BRIEF_FIELDS, so a new field fails a test until the allowlist is reviewed.
 *   - A missing or unreadable field leaves its row out (no "undefined", "null" or empty bullet).
 *   - The company name is the one customer-typed value, and it is on the allowlist (coordinator spec): whitespace
 *     collapsed, capped at COMPANY_CAP, HTML-escaped. Every other value is HTML-escaped too.
 * Left out because the data has no such field (logged assumptions, EI2 attempt 4): a staff owner (an intake has none)
 * and a web link to the in-app Brief (it is a SYNAPSE page; the extension's vscode:// handler only takes /auth). The
 * record link (/admin/enterprise-clients/:id) is the way into the customer from Basecamp.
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
import { errorClassOf } from '../board/bcTimeBudget';
import { isUnavailable, EMAIL_CAP, PORTAL_ROW_CAP, type ClientFile, type BuildState, type PortalRow } from './enterpriseClientFile';
import { isEngagement, ENGAGEMENT_LABEL, type Engagement } from './enterpriseEngagement';
import type { Stage } from './enterpriseIntakeSync';

const COMPANY_CAP = 120;

const STAGE_LABEL: Record<Stage, string> = {
  Form: 'Form submitted', Interviewed: 'Interviewed', 'Options drafted': 'Options drafted', 'Options sent': 'Options sent',
  'Proposal sent': 'Proposal sent', Signed: 'Signed', Lost: 'Lost',
};
const BUILD_LABEL: Record<BuildState, string> = {
  not_interviewed: 'not started (no AI interview yet)', waiting: 'waiting to start', started: 'started', refused: 'not started',
};
type NextKind = 'meeting' | 'interview' | 'request_due';
const NEXT_LABEL: Record<NextKind, string> = { meeting: 'meeting', interview: 'AI interview', request_due: 'request due' };
/** Requests still waiting on someone (clientHome.ts neededFromYou uses the same two). */
const OPEN_REQUEST = new Set(['open', 'submitted']);
const RECORD_URL = /^https:\/\/[a-z0-9.-]+(?::\d+)?\/admin\/enterprise-clients\/[0-9a-f-]{36}$/i;

/** A count we computed. capped: the section was read up to its cap, so there may be more. */
export interface Count { n: number; capped: boolean }
export interface NextStep { at: string; kind: NextKind }
/** Everything the Brief may print. Nothing else reaches Basecamp. */
export interface BriefFacts {
  readable: boolean;
  company: string | null;
  stage: Stage | null;
  engagement: Engagement | null;
  build: BuildState | null;
  created: string | null;
  lastActivity: string | null;
  nextStep: NextStep | null;
  emails: Count | null;
  meetings: Count | null;
  docs: Count | null;
  openAsks: Count | null;
  record: string | null;
}

const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
export const centralDay = (d: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const isoOf = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const when = (iso: string): string =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
const has = <K extends string, V>(m: Record<K, V>, k: unknown): k is K => typeof k === 'string' && Object.prototype.hasOwnProperty.call(m, k);
const countOf = (n: number, cap: number): Count => ({ n, capped: n >= cap });
const rowsOf = (f: ClientFile, label: string): PortalRow[] | null => {
  const p = f.portal;
  if (!p || isUnavailable(p)) return null;
  return Array.isArray(p.sections[label]) ? p.sections[label] : [];
};

function nextStepOf(f: ClientFile, now: Date): NextStep | null {
  const b = f.base;
  const cands: NextStep[] = [];
  const add = (v: unknown, kind: NextKind) => { const at = isoOf(v); if (at && at >= now.toISOString()) cands.push({ at, kind }); };
  if (!isUnavailable(b)) { add(b.plan?.meeting?.start, 'meeting'); add(b.plan?.interviewScheduledFor, 'interview'); }
  for (const r of rowsOf(f, 'Meetings') || []) add(r.date, 'meeting');
  for (const r of rowsOf(f, 'Requests') || []) if (OPEN_REQUEST.has(String(r.status))) add(r.date, 'request_due');
  cands.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
  return cands[0] || null;
}

/** Pure. The ONLY reader of the client file: copies each allowed field by name. */
export function briefFacts(f: ClientFile, now: Date): BriefFacts {
  const b = f.base;
  const ok = !isUnavailable(b);
  const company = ok ? String(b.company ?? '').replace(/\s+/g, ' ').trim().slice(0, COMPANY_CAP) : '';
  const meetings = rowsOf(f, 'Meetings');
  const requests = rowsOf(f, 'Requests');
  const portalFiles = rowsOf(f, 'Files');
  const at = f.timeline.map((t) => isoOf(t.at)).filter((x): x is string => !!x).sort();
  return {
    readable: ok,
    company: company || null,
    stage: ok && has(STAGE_LABEL, b.stage) ? b.stage : null,
    engagement: ok && isEngagement(b.engagement) ? b.engagement : null,
    build: has(BUILD_LABEL, f.build?.state) ? f.build.state : null,
    created: ok ? isoOf(b.createdAt) : null,
    lastActivity: at.length ? at[at.length - 1] : null,
    nextStep: nextStepOf(f, now),
    emails: isUnavailable(f.emails) ? null : countOf(f.emails.length, EMAIL_CAP),
    meetings: meetings ? countOf(meetings.length, PORTAL_ROW_CAP) : null,
    docs: ok ? { n: (b.plan?.files?.length || 0) + (portalFiles?.length || 0), capped: (portalFiles?.length || 0) >= PORTAL_ROW_CAP } : null,
    openAsks: requests ? { n: requests.filter((r) => OPEN_REQUEST.has(String(r.status))).length, capped: requests.length >= PORTAL_ROW_CAP } : null,
    record: RECORD_URL.test(f.urls?.enterprise || '') ? f.urls.enterprise : null,
  };
}

const li = (label: string, valueHtml: string): string => `<li><strong>${esc(label)}:</strong> ${valueHtml}</li>`;
const num = (c: Count): string => esc(`${c.n}${c.capped ? '+' : ''}`);
const day = (iso: string | null, label: string): string | null => (iso ? li(label, esc(when(iso))) : null);

/** One renderer per allowed field, in print order. A field without a row here does not compile. */
const ROWS: Record<keyof BriefFacts, (f: BriefFacts) => string | null> = {
  readable: (f) => (f.readable ? null : '<li>The customer record could not be read just now.</li>'),
  company: (f) => (f.company ? li('Company', esc(f.company)) : null),
  stage: (f) => (f.stage ? li('Stage', esc(STAGE_LABEL[f.stage])) : null),
  engagement: (f) => (f.engagement ? li('Service', esc(ENGAGEMENT_LABEL[f.engagement])) : null),
  build: (f) => (f.build ? li('Command Center and demo', esc(BUILD_LABEL[f.build])) : null),
  created: (f) => day(f.created, 'Came in'),
  lastActivity: (f) => day(f.lastActivity, 'Last activity'),
  nextStep: (f) => (f.nextStep ? li('Next date', esc(`${when(f.nextStep.at)} (${NEXT_LABEL[f.nextStep.kind]})`)) : null),
  emails: (f) => (f.emails ? li('Emails', num(f.emails)) : null),
  meetings: (f) => (f.meetings ? li('Meetings', num(f.meetings)) : null),
  docs: (f) => (f.docs ? li('Documents', num(f.docs)) : null),
  openAsks: (f) => (f.openAsks ? li('Open requests', num(f.openAsks)) : null),
  record: (f) => (f.record ? `<li><a href="${esc(f.record)}">Customer record</a></li>` : null),
};
/** The allowlist, in print order. Pinned by a test: a new field must be added there on purpose. */
export const BRIEF_FIELDS = Object.keys(ROWS) as Array<keyof BriefFacts>;

/** Pure. The Brief as Basecamp comment HTML (without the ref marker). Takes the allowlisted facts and nothing else. */
export function briefHtml(facts: BriefFacts, now: Date): string {
  const items = BRIEF_FIELDS.map((k) => ROWS[k](facts)).filter((x): x is string => !!x);
  return [
    `<div><strong>📋 Brief · ${esc(when(now.toISOString()))}</strong></div>`,
    `<ul>${items.join('')}</ul>`,
    '<div><em>Posted from SYNAPSE. Only fixed fields are posted here: no notes, messages, contact details or amounts.</em></div>',
  ].join('');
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


/** Post one Brief. The caller has already checked that the intake has a Basecamp list. Throws on a failed post. */
export async function postBrief(intakeId: string, file: ClientFile, now: Date, deps: BriefPostDeps): Promise<BriefPostOutcome> {
  if (deps.identity() === 'mismatch') {
    deps.log('intake_brief_post_refused', { intake_id: intakeId }, 'BasecampIdentityMismatch');
    return { posted: false, reason: 'identity_mismatch' };
  }
  const html = briefHtml(briefFacts(file, now), now);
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
