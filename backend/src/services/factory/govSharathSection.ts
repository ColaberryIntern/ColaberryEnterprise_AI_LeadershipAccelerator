/**
 * govSharathSection (GV2.2, Gov Contracts process Release 2): the "Gov Contracts" section of a gov_proposals holder
 * (Sharath, the internal gov lead; M0 decision 5A). Four lists, built from what the platform already records:
 *
 *   needs      needs waiting on him across every live gov contract, OLDEST FIRST. The intern-safe projection
 *              (needsForViewer: no pricing, no approvals, those stay with Ali), each answered in place through the
 *              existing collection-form path (ingestCollectionAnswers -> resolveProjectNeed).
 *   packages   packages that reached the review point: every eligible document passes its checks (goldReady) and the
 *              gold gate is not yet given. GV2.3 enforces his facts review before Ali's gold gate; this only lists them.
 *   filings    contracts whose close date falls in THIS week in Central time (today through Sunday), not yet filed.
 *   results    contracts filed (externally_submitted / acknowledged) whose outcome is still 'pending'.
 *
 * Who sees what: the route is gated requireSection('gov_contracts') (owner, admin, gov_proposals). Every holder sees every
 * live contract, as the gov team does on the board (v1.40.0), because the gov lead answers for all of them.
 *
 * Failure: no gov workspace -> null (the route answers 503). One contract whose needs cannot be read is skipped and named
 * in `problems`; the other lists still load. The answer path is in answerSectionNeed below.
 * Times shown to people are Central ("Dec 8, 9:40 AM CT").
 */
import type { HumanNeed } from './proposal/proposalReviewTypes';
import { goldFullyApproved, goldReady, type GoldDocState } from './proposal/goldGate';
import type { CollectionAnswer, CollectionIngestResult } from './proposal/collectionForm';
import type { NeedSubmission, ResolveActor } from './proposal/resolveNeed';

export const TZ = 'America/Chicago';
const DAY = 86400e3;

export interface SectionContract {
  deliveryProjectId: string; title: string; agency: string | null; closeDate: string | null; updatedAt: string | null;
}
export interface SectionNeed {
  projectId: string; contract: string; key: string; ask: string; why: string; kind: string; format: string;
  blocking: 'fatal' | 'score'; options: string[]; recordFields: string[]; example: string | null;
  waitingSince: string | null; waitingSinceCt: string | null; daysWaiting: number | null;
}
export interface SectionPackage {
  projectId: string; contract: string; agency: string | null; documents: number; readySince: string | null; readySinceCt: string | null;
  closeDate: string | null; closeDateCt: string | null; daysLeft: number | null;
}
export interface SectionFiling {
  projectId: string; contract: string; agency: string | null; closeDate: string; closeDateCt: string; daysLeft: number; status: string;
}
export interface SectionResult {
  projectId: string; contract: string; agency: string | null; submittedAt: string | null; submittedAtCt: string | null; externalRef: string | null;
}
export interface GovSectionOut {
  generatedAt: string; generatedAtCt: string; week: { from: string; to: string };
  needs: SectionNeed[]; packages: SectionPackage[]; filings: SectionFiling[]; results: SectionResult[]; problems: string[];
  /** GP5b: the titles of the contracts whose needs could not be read (also in `problems`, as a sentence). */
  unreadable: string[];
}

export interface PackageDocRow { projectId: string; doc: GoldDocState; versionAt: string | null }
export interface SubmissionRow {
  projectId: string; status: string; outcome: string; externallySubmittedAt: string | null; externalRef: string | null;
}

/** Everything the section reads. The defaults (govSharathSectionData.ts) hit the database; tests pass fakes. */
export interface SectionDeps {
  contracts(): Promise<SectionContract[] | null>;
  needs(projectId: string): Promise<HumanNeed[]>;
  needSince(projectIds: string[]): Promise<Map<string, string>>;
  packageDocs(projectIds: string[]): Promise<PackageDocRow[]>;
  submissions(projectIds: string[]): Promise<SubmissionRow[]>;
  now(): number;
}

// ---------------------------------------------------------------- pure helpers

/** "Dec 8, 9:40 AM CT" for an instant; null for nothing or an unreadable value. */
export function ctTime(iso: string | null | undefined): string | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return null;
  return `${new Date(t).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} CT`;
}

/** The Central calendar date (YYYY-MM-DD) of a close date. A bare date is already a calendar date and is kept as is. */
export function centralDate(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-CA', { timeZone: TZ }) : null;
}

/** "Dec 11" for a calendar date (read as that day, not shifted by a time zone). */
export function ctDay(date: string | null): string | null {
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
}

/** Whole days from one calendar date to another. */
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);

/** This week in Central: today through Sunday (a Sunday's week is that Sunday alone). */
export function centralWeek(now: number): { from: string; to: string } {
  const today = new Date(now).toLocaleDateString('en-CA', { timeZone: TZ });
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  const end = new Date(Date.parse(`${today}T12:00:00Z`) + ((7 - dow) % 7) * DAY).toISOString().slice(0, 10);
  return { from: today, to: end };
}

/** Oldest first; an unknown wait goes last; ties: fatal first, then contract, then key (deterministic). */
export function sortNeedsOldestFirst(needs: SectionNeed[]): SectionNeed[] {
  const at = (n: SectionNeed) => (n.waitingSince ? Date.parse(n.waitingSince) : Infinity);
  return [...needs].sort((a, b) => (at(a) - at(b))
    || (a.blocking === b.blocking ? 0 : a.blocking === 'fatal' ? -1 : 1)
    || a.contract.localeCompare(b.contract) || a.key.localeCompare(b.key));
}

const FILED = new Set(['externally_submitted', 'acknowledged']);

function toNeed(c: SectionContract, n: HumanNeed, since: string | null, now: number): SectionNeed {
  const t = since ? Date.parse(since) : NaN;
  return {
    projectId: c.deliveryProjectId, contract: c.title, key: n.key, ask: n.ask, why: n.why ?? '', kind: n.kind, format: n.format ?? '',
    blocking: n.blocking === 'fatal' ? 'fatal' : 'score', options: Array.isArray(n.options) ? n.options : [],
    recordFields: Array.isArray(n.recordFields) ? n.recordFields : [], example: n.suggestions && n.suggestions[0] ? n.suggestions[0] : null,
    waitingSince: since, waitingSinceCt: ctTime(since), daysWaiting: Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : null,
  };
}

/** PURE: packages at the review point (every eligible document passes, gold not yet given), soonest close first. */
export function packagesAtReview(contracts: SectionContract[], rows: PackageDocRow[], today: string): SectionPackage[] {
  const byProject = new Map<string, PackageDocRow[]>();
  for (const r of rows) byProject.set(r.projectId, [...(byProject.get(r.projectId) ?? []), r]);
  const out: SectionPackage[] = [];
  for (const c of contracts) {
    const docs = byProject.get(c.deliveryProjectId) ?? [];
    const states = docs.map((d) => d.doc);
    if (!goldReady(states) || goldFullyApproved(states)) continue;
    const latest = docs.map((d) => d.versionAt).filter((x): x is string => !!x).sort().pop() ?? null;
    const close = centralDate(c.closeDate);
    out.push({ projectId: c.deliveryProjectId, contract: c.title, agency: c.agency, documents: states.filter((s) => !s.superseded).length,
      readySince: latest, readySinceCt: ctTime(latest), closeDate: close, closeDateCt: ctDay(close), daysLeft: close ? daysBetween(today, close) : null });
  }
  return out.sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.contract.localeCompare(b.contract));
}

/** PURE: contracts closing this week (Central) that are not filed yet, soonest first. */
export function filingsThisWeek(contracts: SectionContract[], subs: SubmissionRow[], week: { from: string; to: string }): SectionFiling[] {
  const status = new Map(subs.map((s) => [s.projectId, s.status]));
  const out: SectionFiling[] = [];
  for (const c of contracts) {
    const close = centralDate(c.closeDate);
    const st = status.get(c.deliveryProjectId) ?? 'preparing';
    if (!close || close < week.from || close > week.to || FILED.has(st)) continue;
    out.push({ projectId: c.deliveryProjectId, contract: c.title, agency: c.agency, closeDate: close, closeDateCt: ctDay(close)!,
      daysLeft: daysBetween(week.from, close), status: st });
  }
  return out.sort((a, b) => a.closeDate.localeCompare(b.closeDate) || a.contract.localeCompare(b.contract));
}

/** PURE: filed contracts with no result recorded yet, oldest filing first. */
export function resultsToRecord(contracts: SectionContract[], subs: SubmissionRow[]): SectionResult[] {
  const byId = new Map(contracts.map((c) => [c.deliveryProjectId, c]));
  return subs.filter((s) => FILED.has(s.status) && s.outcome === 'pending' && byId.has(s.projectId))
    .map((s) => {
      const c = byId.get(s.projectId)!;
      return { projectId: s.projectId, contract: c.title, agency: c.agency, submittedAt: s.externallySubmittedAt,
        submittedAtCt: ctTime(s.externallySubmittedAt), externalRef: s.externalRef };
    })
    .sort((a, b) => (a.submittedAt ?? '9').localeCompare(b.submittedAt ?? '9') || a.contract.localeCompare(b.contract));
}

// ---------------------------------------------------------------- the four lists

/** The section for a holder of gov_contracts. null = the gov workspace is not configured. */
export async function buildGovSection(deps: SectionDeps): Promise<GovSectionOut | null> {
  const contracts = await deps.contracts();
  if (!contracts) return null;
  const now = deps.now();
  const week = centralWeek(now);
  const ids = contracts.map((c) => c.deliveryProjectId);
  const problems: string[] = [];
  const unreadable: string[] = [];
  const [since, docRows, subs] = ids.length
    ? await Promise.all([deps.needSince(ids), deps.packageDocs(ids), deps.submissions(ids)])
    : [new Map<string, string>(), [] as PackageDocRow[], [] as SubmissionRow[]];
  const needs: SectionNeed[] = [];
  for (const c of contracts) {
    try {
      for (const n of await deps.needs(c.deliveryProjectId)) needs.push(toNeed(c, n, since.get(`${c.deliveryProjectId}:${n.key}`) ?? c.updatedAt, now));
    } catch (err) {
      logEvent('error', 'gov_section_needs_failed', { project: c.deliveryProjectId }, errorClass(err));
      problems.push(`The needs for "${c.title}" could not be read just now.`);
      unreadable.push(c.title);
    }
  }
  return {
    generatedAt: new Date(now).toISOString(), generatedAtCt: ctTime(new Date(now).toISOString())!, week,
    needs: sortNeedsOldestFirst(needs), packages: packagesAtReview(contracts, docRows, week.from),
    filings: filingsThisWeek(contracts, subs, week), results: resultsToRecord(contracts, subs), problems, unreadable,
  };
}

// ---------------------------------------------------------------- answering one need

export interface AnswerInput { projectId: string; key: string; submission: NeedSubmission }
export interface AnswerViewer { email: string }
export type ClaimState = 'pending' | 'answered';

/** The claim store (govSharathSectionData.ts: one row per (project, need key), unique). */
export interface AnswerDeps {
  contracts(): Promise<SectionContract[] | null>;
  needs(projectId: string): Promise<HumanNeed[]>;
  /** The recorded state for this need, or null. A pending claim older than the stale window reads as null. */
  existing(projectId: string, key: string): Promise<{ state: ClaimState; answeredAt: string | null } | null>;
  /** INSERT ... ON CONFLICT DO NOTHING: true only for the caller that claimed it. */
  claim(projectId: string, key: string, by: string): Promise<boolean>;
  markAnswered(projectId: string, key: string): Promise<string>;
  release(projectId: string, key: string): Promise<void>;
  /** Drop an old 'answered' row for a need that is open again (a re-analysis brought the same key back). */
  forget(projectId: string, key: string): Promise<void>;
  ingest(projectId: string, answers: CollectionAnswer[], actor: ResolveActor): Promise<CollectionIngestResult>;
}

export interface AnswerOut { status: number; body: Record<string, unknown> }

const notOpen = (): AnswerOut => ({ status: 404, body: { error: 'That need is not open for you (answered already, or not one of yours).', error_class: 'NeedNotOpen' } });

/**
 * Answer one need, once. Second call for the same need: 200 { answered: true, already: true } and nothing is written again.
 * Two at once: one claims, the other gets 409 InProgress. A failed answer releases its claim so it can be answered again.
 * The actor never approves (canApprove false): a fact goes to the company library as pending for Ali, as on the board.
 */
export async function answerSectionNeed(viewer: AnswerViewer, input: AnswerInput, deps: AnswerDeps): Promise<AnswerOut> {
  const contracts = await deps.contracts();
  if (!contracts) return { status: 503, body: { error: 'The government contracts workspace is not configured.', error_class: 'UpstreamUnavailable' } };
  if (!contracts.some((c) => c.deliveryProjectId === input.projectId)) return { status: 404, body: { error: 'That is not a live gov contract.', error_class: 'NotFound' } };
  const open = (await deps.needs(input.projectId)).some((n) => n.key === input.key);
  const prior = await deps.existing(input.projectId, input.key);
  if (!open) {
    if (prior?.state === 'answered') return { status: 200, body: { answered: true, already: true, answeredAt: prior.answeredAt, answeredAtCt: ctTime(prior.answeredAt) } };
    return notOpen();
  }
  if (prior?.state === 'pending') return { status: 409, body: { error: 'That need is being answered right now.', error_class: 'InProgress' } };
  if (prior?.state === 'answered') await deps.forget(input.projectId, input.key);
  if (!(await deps.claim(input.projectId, input.key, viewer.email))) return { status: 409, body: { error: 'That need is being answered right now.', error_class: 'InProgress' } };
  let result: CollectionIngestResult;
  try {
    result = await deps.ingest(input.projectId, [{ key: input.key, submission: input.submission }], { email: viewer.email, canApprove: false });
  } catch (err) {
    await deps.release(input.projectId, input.key);
    throw err;
  }
  const status = result.results[0]?.status ?? 500;
  if (status >= 200 && status < 300) {
    const at = await deps.markAnswered(input.projectId, input.key);
    logEvent('info', 'gov_section_need_answered', { project: input.projectId, key: input.key });
    return { status: 200, body: { answered: true, already: false, answeredAt: at, answeredAtCt: ctTime(at) } };
  }
  await deps.release(input.projectId, input.key);
  if (status === 400) return { status: 400, body: { error: 'That answer is not in the form this need asks for.', error_class: 'ValidationError' } };
  if (status === 404) return notOpen();
  logEvent('error', 'gov_section_need_answer_failed', { project: input.projectId, key: input.key, status }, 'UpstreamUnavailable');
  return { status: 502, body: { error: 'The answer could not be saved just now. Try again.', error_class: 'UpstreamUnavailable' } };
}

// ---------------------------------------------------------------- logging

export function errorClass(err: unknown): string {
  return (err as { constructor?: { name?: string } })?.constructor?.name || 'UnknownError';
}

export function logEvent(level: 'info' | 'error', event: string, context: Record<string, unknown>, errClass?: string): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'gov-section', event,
    outcome: level === 'error' ? 'failure' : 'success', ...(errClass ? { error_class: errClass } : {}), context }));
}
