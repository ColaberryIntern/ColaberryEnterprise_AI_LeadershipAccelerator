/**
 * pasteParser - turn a pasted job (URL + text, or a JSON export) into a normalized opportunity (Marketplace Intake
 * MK1.3, CC-20261206-ab28; build spec section 5 "Day-one fallback"). Pure: no I/O, no SQL, clock injected.
 *
 * The text is UNTRUSTED. It is never evaluated, no regex is built from it, input is capped at MAX_INPUT characters,
 * every pattern is fixed and line-scoped (lines over MAX_LINE are ignored for field extraction), so a hostile paste
 * cannot cause catastrophic backtracking. Anything the parser cannot find stays null/empty: a missing field never
 * throws. It throws PasteParseError (a 400 at the route) only for input it cannot use at all: no text and no JSON,
 * a url that is not http(s), or a JSON export that does not parse into an object.
 *
 * source_job_id: the platform id from the URL when there is one (Upwork job URLs end in ~<id>), otherwise a sha256
 * of the normalized URL + text, so the same paste twice is the same row (opportunityRepo dedupes on it).
 */
import { createHash } from 'crypto';
import type { BudgetType, ClientSignals, NewOpportunity, OpportunitySource } from './opportunityRepo';

export const MAX_INPUT = 100_000;
const MAX_LINE = 2_000;

export class PasteParseError extends Error {
  constructor(message: string) { super(message); this.name = 'PasteParseError'; }
}

export interface PasteInput { url?: string | null; text?: string | null; platform?: string | null; json?: unknown }

/** The parsed opportunity (no pulledBy: the intake service adds the person). */
export type ParsedOpportunity = Omit<NewOpportunity, 'pulledBy'>;

// ── numbers ─────────────────────────────────────────────────────────────────
/** "5,000" -> 5000; "1.2" + "k" -> 1200; "10K" -> 10000. Returns null when not a finite number >= 0. */
export function toAmount(digits: string, suffix?: string | null): number | null {
  const n = Number(digits.replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) return null;
  const mult = !suffix ? 1 : /^k$/i.test(suffix) ? 1_000 : /^m$/i.test(suffix) ? 1_000_000 : 1;
  return Math.round(n * mult * 100) / 100;
}

const NUM = String.raw`(\d[\d,]{0,12}(?:\.\d{1,2})?)`;
const HOURLY_RANGE = new RegExp(String.raw`\$\s?${NUM}\s?(?:-|–|to)\s?\$?\s?${NUM}\s?(?:\/\s?(?:hr|hour)\b|per hour|hourly)`, 'i');
const HOURLY_SINGLE = new RegExp(String.raw`\$\s?${NUM}\s?(?:\/\s?(?:hr|hour)\b|per hour)`, 'i');
const HOURLY_LABEL_RANGE = new RegExp(String.raw`hourly(?: range| rate)?\s?:?\s?\$\s?${NUM}\s?(?:-|–|to)\s?\$?\s?${NUM}`, 'i');
const BUDGET_LABEL = new RegExp(String.raw`budget\s?:?\s?(?:usd\s?)?\$?\s?${NUM}\s?([km])?\b`, 'i');
const DOLLAR = new RegExp(String.raw`\$\s?${NUM}\s?([km])?\b`, 'i');
const FIXED_WORD = /fixed[- ]?price|\bfixed\b/i;
/** Client-panel lines (what the buyer has paid before) are never the job's own budget. */
const CLIENT_PANEL = /avg hourly rate|hourly rate paid|total spent|\bspent\b|hire rate|jobs? posted|member since|\breviews?\b|open jobs?/i;
/** A line that is only an amount ("$5,000", "$5,000 Fixed-price"): how Upwork lays out a fixed budget. */
const AMOUNT_ONLY = new RegExp(String.raw`^\$\s?${NUM}\s?([km])?\s?(?:fixed[- ]?price|fixed|usd)?$`, 'i');

export interface ParsedBudget { budgetType: BudgetType; budgetMin: number | null; budgetMax: number | null }

/**
 * Budget from free text. Client-panel lines are dropped first. Then hourly ranges, a labelled budget, and on a
 * "fixed" job an amount-only line before any $ figure inside the description prose.
 */
export function parseBudget(allLines: string[]): ParsedBudget {
  const lines = allLines.filter((l) => !CLIENT_PANEL.test(l));
  for (const l of lines) {
    const m = HOURLY_RANGE.exec(l) ?? HOURLY_LABEL_RANGE.exec(l);
    if (m) return { budgetType: 'hourly', budgetMin: toAmount(m[1]), budgetMax: toAmount(m[2]) };
  }
  for (const l of lines) {
    const m = HOURLY_SINGLE.exec(l);
    if (m) { const v = toAmount(m[1]); return { budgetType: 'hourly', budgetMin: v, budgetMax: v }; }
  }
  for (const l of lines) {
    const m = BUDGET_LABEL.exec(l);
    if (m) { const v = toAmount(m[1], m[2]); return { budgetType: 'fixed', budgetMin: v, budgetMax: v }; }
  }
  if (lines.some((l) => FIXED_WORD.test(l))) {
    for (const l of lines) {
      const m = AMOUNT_ONLY.exec(l);
      if (m) { const v = toAmount(m[1], m[2]); return { budgetType: 'fixed', budgetMin: v, budgetMax: v }; }
    }
    for (const l of lines) {
      const m = DOLLAR.exec(l);
      if (m) { const v = toAmount(m[1], m[2]); return { budgetType: 'fixed', budgetMin: v, budgetMax: v }; }
    }
    return { budgetType: 'fixed', budgetMin: null, budgetMax: null };
  }
  return { budgetType: 'unknown', budgetMin: null, budgetMax: null };
}

// ── other fields ────────────────────────────────────────────────────────────
/** "Proposals: 10 to 15" -> 10; "Proposals: Less than 5" -> 0; "Proposals: 50+" -> 50. */
export function parseProposals(lines: string[]): number | null {
  for (const l of lines) {
    if (!/proposals?/i.test(l)) continue;
    if (/less than\s?\d/i.test(l)) return 0;
    const m = /proposals?\s?:?\s?(\d{1,4})/i.exec(l);
    if (m) return Number(m[1]);
  }
  return null;
}

const UNIT_MS: Record<string, number> = {
  minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000,
};

/** "Posted 2 hours ago" relative to now; "yesterday"; "just now". Null when absent. */
export function parsePostedAt(lines: string[], now: Date): Date | null {
  for (const l of lines) {
    if (!/posted|ago|yesterday|just now/i.test(l)) continue;
    if (/just now/i.test(l)) return new Date(now.getTime());
    if (/yesterday/i.test(l)) return new Date(now.getTime() - UNIT_MS.day);
    const m = /(\d{1,3}|an?)\s?(minute|hour|day|week|month)s?\s?ago/i.exec(l);
    if (m) {
      const n = /^an?$/i.test(m[1]) ? 1 : Number(m[1]);
      return new Date(now.getTime() - n * UNIT_MS[m[2].toLowerCase()]);
    }
  }
  return null;
}

/** "Skills: Python, LLM, RAG" (or "Skills and Expertise: ..."), comma/pipe/bullet separated, max 50. */
export function parseSkills(lines: string[]): string[] {
  for (const l of lines) {
    const m = /^\s*skills(?: and expertise)?\s?:\s?(.+)$/i.exec(l);
    if (m) return m[1].split(/[,|•·;]/).map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 80).slice(0, 50);
  }
  return [];
}

/** Client signals when the paste shows them; every field optional. */
export function parseClient(lines: string[]): ClientSignals | null {
  const c: ClientSignals = {};
  for (const l of lines) {
    if (/payment (?:method )?(?:un|not )verified/i.test(l)) c.payment_verified = false;
    else if (/payment (?:method )?verified/i.test(l)) c.payment_verified = true;
    const spent = new RegExp(String.raw`\$\s?${NUM}\s?([km])?\+?\s?total spent`, 'i').exec(l);
    if (spent) c.total_spent = toAmount(spent[1], spent[2]) ?? undefined;
    const hire = /(\d{1,3})\s?%\s?hire rate/i.exec(l);
    if (hire && Number(hire[1]) <= 100) c.hire_rate = Number(hire[1]);
    const jobs = /(\d{1,5})\s?jobs? posted/i.exec(l);
    if (jobs) c.jobs_posted = Number(jobs[1]);
    // Only on a line about reviews, rating or stars, so "work 4/5 days a week" is never read as a rating.
    const rev = /review|rating|stars?\b/i.test(l)
      ? (/(\d(?:\.\d{1,2})?)\s?(?:of 5|\/\s?5)/i.exec(l) ?? /rating\s?:?\s?(\d(?:\.\d{1,2})?)/i.exec(l))
      : null;
    if (rev && Number(rev[1]) <= 5) c.reviews = Number(rev[1]);
  }
  return Object.keys(c).length ? c : null;
}

// ── identity ────────────────────────────────────────────────────────────────
/** Parse and check a url: http(s) only. Throws PasteParseError for anything else. */
export function checkUrl(url: string): URL {
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new PasteParseError('url must be a full http(s) link'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new PasteParseError('url must be a full http(s) link');
  return u;
}

export function platformFor(u: URL | null, hint?: string | null): OpportunitySource {
  const host = u?.hostname.toLowerCase() ?? '';
  if (host === 'upwork.com' || host.endsWith('.upwork.com')) return 'upwork';
  if (host === 'freelancer.com' || host.endsWith('.freelancer.com')) return 'freelancer';
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) return 'linkedin';
  const h = (hint ?? '').toLowerCase();
  return h === 'upwork' || h === 'freelancer' || h === 'linkedin' ? h : 'manual';
}

/** Upwork job URLs end in ~<id> (e.g. /jobs/Build-agent_~01abc23). Returns the id or null. */
export function upworkJobId(u: URL): string | null {
  const m = /~([0-9a-z]{6,40})\/?$/i.exec(decodeURIComponent(u.pathname));
  return m ? `~${m[1]}` : null;
}

/** Normalized URL for hashing: lower-case host, no query/fragment, no trailing slash. */
export function normalizeUrl(u: URL | null): string {
  if (!u) return '';
  return `${u.protocol}//${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
}

export function contentHash(u: URL | null, text: string): string {
  const norm = text.replace(/\s+/g, ' ').trim().toLowerCase();
  return `sha256:${createHash('sha256').update(`${normalizeUrl(u)}\n${norm}`).digest('hex')}`;
}

// ── entry points ────────────────────────────────────────────────────────────
function linesOf(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0 && l.length <= MAX_LINE);
}

/** Parse pasted text (with an optional URL). Throws PasteParseError on empty text or a bad URL. */
export function parsePastedText(input: PasteInput, now: Date = new Date()): ParsedOpportunity {
  const text = String(input.text ?? '').slice(0, MAX_INPUT).trim();
  if (!text) throw new PasteParseError('Paste the job text (it was empty).');
  const u = input.url ? checkUrl(String(input.url)) : null;
  const source = platformFor(u, input.platform);
  const lines = linesOf(text);
  const titleLine = lines.find((l) => !/^(?:https?:\/\/|posted|budget|skills)/i.test(l)) ?? lines[0] ?? 'Untitled job';
  return {
    source,
    sourceJobId: (u && source === 'upwork' && upworkJobId(u)) || contentHash(u, text),
    url: u ? u.toString() : null,
    title: titleLine.slice(0, 500),
    description: text,
    ...parseBudget(lines),
    skills: parseSkills(lines),
    proposalsCount: parseProposals(lines),
    postedAt: parsePostedAt(lines, now),
    client: parseClient(lines),
    raw: { kind: 'paste', url: input.url ?? null, platform: input.platform ?? null, text },
  };
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v.replace(/[$,]/g, '')) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Parse a JSON export (string or object). Snake_case or camelCase keys; unknown keys ignored. */
export function parseJsonExport(json: unknown, platformHint?: string | null): ParsedOpportunity {
  let o: unknown = json;
  if (typeof json === 'string') {
    if (json.length > MAX_INPUT) throw new PasteParseError(`The JSON export is over ${MAX_INPUT} characters.`);
    try { o = JSON.parse(json); } catch { throw new PasteParseError('The JSON export does not parse.'); }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new PasteParseError('The JSON export must be one job object.');
  const j = o as Record<string, unknown>;
  const budget = (j.budget && typeof j.budget === 'object' ? j.budget : {}) as Record<string, unknown>;
  const url = str(j.url);
  const u = url ? checkUrl(url) : null;
  const source = platformFor(u, str(j.platform) ?? str(j.source) ?? platformHint);
  const title = str(j.title);
  if (!title) throw new PasteParseError('The JSON export has no title.');
  const description = str(j.description);
  const rawType = str(budget.type) ?? str(j.budget_type) ?? str(j.budgetType);
  const budgetType: BudgetType = rawType === 'fixed' || rawType === 'hourly' ? rawType : 'unknown';
  const posted = str(j.posted_at) ?? str(j.postedAt);
  const postedAt = posted && !Number.isNaN(Date.parse(posted)) ? new Date(posted) : null;
  const skills = Array.isArray(j.skills) ? j.skills.map((s) => String(s).trim()).filter(Boolean).slice(0, 50) : [];
  const client = j.client && typeof j.client === 'object' && !Array.isArray(j.client) ? pickClient(j.client as Record<string, unknown>) : null;
  const platformId = str(j.id) ?? str(j.job_id) ?? str(j.jobId);
  return {
    source,
    sourceJobId: platformId ?? (u && source === 'upwork' ? upworkJobId(u) : null) ?? contentHash(u, `${title}\n${description ?? ''}`),
    url: u ? u.toString() : null,
    title: title.slice(0, 500),
    description,
    budgetType,
    budgetMin: numOrNull(budget.min ?? j.budget_min ?? j.budgetMin),
    budgetMax: numOrNull(budget.max ?? j.budget_max ?? j.budgetMax),
    skills,
    proposalsCount: numOrNull(j.proposals_count ?? j.proposalsCount),
    postedAt,
    client,
    raw: { kind: 'json', json: o },
  };
}

function pickClient(c: Record<string, unknown>): ClientSignals | null {
  const out: ClientSignals = {};
  const pv = c.payment_verified ?? c.paymentVerified;
  if (typeof pv === 'boolean') out.payment_verified = pv;
  const country = str(c.country); if (country) out.country = country;
  const map: Array<[keyof ClientSignals, unknown]> = [
    ['total_spent', c.total_spent ?? c.totalSpent], ['hire_rate', c.hire_rate ?? c.hireRate],
    ['jobs_posted', c.jobs_posted ?? c.jobsPosted], ['reviews', c.reviews ?? c.rating],
  ];
  for (const [k, v] of map) { const n = numOrNull(v); if (n !== null) (out as Record<string, unknown>)[k] = n; }
  return Object.keys(out).length ? out : null;
}

/** One entry point: a JSON export when json is given, otherwise pasted text. */
export function parsePaste(input: PasteInput, now: Date = new Date()): ParsedOpportunity {
  if (input.json !== undefined && input.json !== null && input.json !== '') return parseJsonExport(input.json, input.platform);
  return parsePastedText(input, now);
}
