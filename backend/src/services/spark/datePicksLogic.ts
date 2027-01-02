/**
 * Date Night Picks - pure logic (no database, no network), so every rule here is unit tested.
 *
 * Ali, 2026-12-28: "add possible date nights during the week but mostly on the weekend. It should find 5
 * actual ones per week and then we can vote on them. It should be able to pick good movies, could be
 * massages... It can be just going to get ice cream. We should be able to easily vote within our daily
 * email." Phase 1 (this code): Ali alone votes, from a Monday email sent only to him; nothing is put on a
 * calendar and Addie receives nothing until Ali has reviewed it.
 *
 * The model proposes candidates found by web search; THIS file decides which five survive. The code, not
 * the model, enforces the time windows, the budget cap, the weekly mix and "nothing the model merely typed".
 */
import crypto from 'crypto';
import { Busy, addDays, mergeBusy, toMin, fromMin } from './sparkLogic';

export type Band = 'weeknight' | 'friday' | 'weekend';
export type DateKind = 'movie' | 'massage' | 'treat' | 'dinner' | 'outdoor' | 'event' | 'other';
export type Vote = 'love' | 'sure' | 'no';
export const VOTES: readonly Vote[] = ['love', 'sure', 'no'];

/** A stretch of time both are free, inside the date-night hours for that day. */
export interface DateWindow { id: string; band: Band; date: string; start: string; end: string }

export interface DateOption {
  id: string;
  windowId: string;
  band: Band;
  date: string;
  start: string;
  title: string;
  kind: DateKind;
  venue: string;
  url: string;
  costUsd: number;
  why: string;
}

/** Date-night hours per weekday (0 = Monday). Weeknights are evenings; the weekend is the main event. */
const HOURS: Array<{ band: Band; from: string; to: string }> = [
  { band: 'weeknight', from: '18:00', to: '21:30' },
  { band: 'weeknight', from: '18:00', to: '21:30' },
  { band: 'weeknight', from: '18:00', to: '21:30' },
  { band: 'weeknight', from: '18:00', to: '21:30' },
  { band: 'friday', from: '18:00', to: '22:30' },
  { band: 'weekend', from: '10:00', to: '22:00' },
  { band: 'weekend', from: '11:00', to: '20:30' },
];
/** A date needs at least this long free to be worth offering. */
export const MIN_WINDOW_MINUTES = 90;
/** Ali's starting budget (decision 5A): no single option over $250. */
export const MAX_COST_USD = 250;
/** "cheap and easy (ice cream counts)". */
export const EASY_MAX_USD = 30;
/** "something special". */
export const SPECIAL_MIN_USD = 120;
export const PICKS_PER_WEEK = 5;
/** The order bands are filled in: one of each first, then the weekend gets the extra slots. */
const QUOTA: Band[] = ['weekend', 'friday', 'weeknight', 'weekend', 'weekend'];

/** Free windows for the week starting `monday`, after removing everything on the shared calendar. */
export function dateWindows(monday: string, busy: Busy[]): DateWindow[] {
  const out: DateWindow[] = [];
  HOURS.forEach((h, i) => {
    const date = addDays(monday, i);
    let cursor = toMin(h.from);
    const close = toMin(h.to);
    const gaps: Array<[number, number]> = [];
    for (const [s, e] of mergeBusy(busy, date)) {
      if (e <= cursor) continue;
      if (s >= close) break;
      if (s > cursor) gaps.push([cursor, Math.min(s, close)]);
      cursor = Math.max(cursor, e);
    }
    if (cursor < close) gaps.push([cursor, close]);
    gaps.filter(([s, e]) => e - s >= MIN_WINDOW_MINUTES).forEach(([s, e], n) => {
      out.push({ id: `${date}-${n + 1}`, band: h.band, date, start: fromMin(s), end: fromMin(e) });
    });
  });
  return out;
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Why a candidate was refused, or null when it is usable. `sourced` is the set of page keys the search
 * actually returned (see datePicksSearch.urlKey); a URL outside it is something the model typed.
 */
export function rejectReason(o: DateOption, windows: DateWindow[], sourced: Set<string>, keyOf: (u: string) => string | null, avoid: string[]): string | null {
  const w = windows.find((x) => x.id === o.windowId);
  if (!w || w.date !== o.date) return 'no such window';
  if (!/^\d{2}:\d{2}$/.test(o.start) || toMin(o.start) < toMin(w.start) || toMin(o.start) + 60 > toMin(w.end)) return 'outside the window';
  if (!Number.isFinite(o.costUsd) || o.costUsd < 0 || o.costUsd > MAX_COST_USD) return 'over budget';
  const k = keyOf(o.url);
  if (!k || !sourced.has(k)) return 'unsourced';
  const t = norm(o.title);
  if (!t || avoid.some((a) => norm(a) === t)) return 'repeat';
  return null;
}

const isEasy = (o: DateOption): boolean => o.costUsd <= EASY_MAX_USD;
const isSpecial = (o: DateOption): boolean => o.costUsd >= SPECIAL_MIN_USD || o.kind === 'massage';

/**
 * The five, from candidates already filtered by rejectReason and listed in the model's order of preference.
 * One per band first (weekend, Friday, weeknight), the extra slots to the weekend, then at least one easy
 * and one special option are swapped in when the list lacks them and a candidate exists. Never two options
 * with the same title or the same start on the same day.
 */
export function chooseFive(candidates: DateOption[]): DateOption[] {
  const chosen: DateOption[] = [];
  const clash = (o: DateOption) => chosen.some((c) => norm(c.title) === norm(o.title) || (c.date === o.date && c.start === o.start));
  for (const band of QUOTA) {
    const next = candidates.find((o) => o.band === band && !chosen.includes(o) && !clash(o));
    if (next) chosen.push(next);
  }
  for (const o of candidates) {
    if (chosen.length >= PICKS_PER_WEEK) break;
    if (!chosen.includes(o) && !clash(o)) chosen.push(o);
  }
  const ensure = (test: (o: DateOption) => boolean, keep: (o: DateOption) => boolean) => {
    if (chosen.some(test)) return;
    const add = candidates.find((o) => test(o) && !chosen.includes(o));
    if (!add) return;
    // Replace the least-preferred pick that is not the only one in its band and is not protected.
    for (let i = chosen.length - 1; i >= 0; i -= 1) {
      const c = chosen[i];
      const alone = chosen.filter((x) => x.band === c.band).length === 1 && c.band !== add.band;
      if (keep(c) || alone) continue;
      const rest = chosen.filter((x) => x !== c);
      if (rest.some((x) => norm(x.title) === norm(add.title) || (x.date === add.date && x.start === add.start))) continue;
      chosen.splice(i, 1, add);
      return;
    }
  };
  ensure(isEasy, () => false);
  ensure(isSpecial, isEasy);
  return chosen.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

// ------------------------------------------------------------------------------------------- vote links

export interface VoteClaim { week: string; option: string; person: 'ali' | 'addie'; vote: Vote }

const b64u = (b: Buffer): string => b.toString('base64url');
const mac = (body: string, secret: string): string => b64u(crypto.createHmac('sha256', `spark-date-vote:${secret}`).update(body).digest()).slice(0, 22);

/** A one-tap link token: the claim plus an HMAC, so a vote cannot be forged or edited in the URL. */
export function signVote(c: VoteClaim, secret: string): string {
  const body = b64u(Buffer.from(JSON.stringify([c.week, c.option, c.person, c.vote])));
  return `${body}.${mac(body, secret)}`;
}

/** Links stop working two weeks after the week they belong to. */
export const VOTE_LINK_DAYS = 21;

/** The claim, or null when the token is malformed, tampered with or expired. */
export function verifyVote(token: unknown, secret: string, today: string): VoteClaim | null {
  if (typeof token !== 'string' || token.length > 400) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = mac(body, secret);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const [week, option, person, vote] = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || typeof option !== 'string' || option.length > 40) return null;
    if (person !== 'ali' && person !== 'addie') return null;
    if (!VOTES.includes(vote)) return null;
    if (today > addDays(week, VOTE_LINK_DAYS)) return null;
    return { week, option, person, vote };
  } catch {
    return null;
  }
}

/**
 * Options both people said yes to (love or sure), most loves first. Used in Phase 2, when Addie votes too;
 * a one-sided yes is never booked and never shown to the other person.
 */
export function mutualPicks(options: DateOption[], votes: Record<'ali' | 'addie', Record<string, Vote | undefined>>): DateOption[] {
  const yes = (v: Vote | undefined) => v === 'love' || v === 'sure';
  const loves = (id: string) => (votes.ali[id] === 'love' ? 1 : 0) + (votes.addie[id] === 'love' ? 1 : 0);
  return options.filter((o) => yes(votes.ali[o.id]) && yes(votes.addie[o.id])).sort((a, b) => loves(b.id) - loves(a.id));
}
