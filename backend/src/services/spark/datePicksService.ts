/**
 * Date Night Picks - storage, the weekly run, the email and the votes. Logic lives in datePicksLogic.ts,
 * the web search in datePicksSearch.ts, the HTML in datePicksEmail.ts.
 *
 * PHASE 1 (Ali, 2026-12-28: "don't add Addie yet until I look it over"): VOTERS is Ali alone. The picks go
 * in a Monday email to ali@colaberry.com ONLY, never in the Family Dashboard (that email is cc'd to Addie),
 * and nothing is put on a calendar. Adding Addie is a deliberate one-line change to VOTERS after Ali's
 * review, plus the booking step that uses datePicksLogic.mutualPicks.
 *
 * Storage reuses Spark's spark_records table: one `datepicks` row per week (unique, so a second run of the
 * job finds it instead of searching and emailing again) and one `datevote` row per (person, week, option)
 * (unique, so a second tap replaces the first vote instead of adding one).
 *
 * Failure path:
 * 1. Search fails or finds fewer than MIN_TO_SEND usable options: nothing is stored or sent; the job logs
 *    the reason and the next Monday tries again. Never a thin or invented list.
 * 2. The email fails: the row stays with no sentAt, so a re-run of the job sends it once.
 * 3. The family calendar is unreadable: windows are computed without it (logged), since an option at a
 *    clashing time is just voted down, not harmful.
 * Not handled: a showtime that changes after the search (each option links to its page to check).
 */
import { QueryTypes } from 'sequelize';
import { google } from 'googleapis';
import { sequelize } from '../../config/database';
import { env } from '../../config/env';
import { ensureTable, Person, PEOPLE } from './sparkService';
import { Busy, ctNow, mondayOf, addDays } from './sparkLogic';
import { DateOption, DateWindow, Vote, VoteClaim, dateWindows, rejectReason, chooseFive, signVote, verifyVote, VOTES } from './datePicksLogic';
import { searchDateOptions, urlKey, Create } from './datePicksSearch';
import { renderPicksEmail } from './datePicksEmail';

/** Who gets picks and vote links. Phase 1: Ali only. */
export const VOTERS: readonly Person[] = ['ali'];
/** Fewer usable options than this and the week is skipped rather than sent half-empty. */
export const MIN_TO_SEND = 3;
const HISTORY_WEEKS = 4;

export interface WeekPicks { week: string; windows: DateWindow[]; options: DateOption[]; model: string; dropped: Record<string, number>; generatedAt: string; sentAt?: string }

let indexesReady: Promise<void> | null = null;
function ensureIndexes(): Promise<void> {
  if (!indexesReady) {
    indexesReady = (async () => {
      await ensureTable();
      await sequelize.query("CREATE UNIQUE INDEX IF NOT EXISTS spark_datepicks_week_uq ON spark_records (week) WHERE kind = 'datepicks'");
      await sequelize.query("CREATE UNIQUE INDEX IF NOT EXISTS spark_datevote_uq ON spark_records (person, week, day) WHERE kind = 'datevote'");
    })().catch((e) => { indexesReady = null; throw e; });
  }
  return indexesReady;
}

export async function getWeek(week: string): Promise<WeekPicks | null> {
  await ensureIndexes();
  const r = await sequelize.query<{ data: WeekPicks }>("SELECT data FROM spark_records WHERE kind = 'datepicks' AND week = :week LIMIT 1", { replacements: { week }, type: QueryTypes.SELECT });
  return r[0]?.data || null;
}

async function saveWeek(p: WeekPicks): Promise<void> {
  // ON CONFLICT DO NOTHING: two overlapping runs store one row, and the loser reads the winner's.
  await sequelize.query(
    "INSERT INTO spark_records (kind, person, week, day, data) VALUES ('datepicks', NULL, :week, NULL, CAST(:data AS jsonb)) ON CONFLICT (week) WHERE kind = 'datepicks' DO NOTHING",
    { replacements: { week: p.week, data: JSON.stringify(p) } },
  );
}

async function markSent(week: string, at: string): Promise<void> {
  await sequelize.query(
    "UPDATE spark_records SET data = jsonb_set(data, '{sentAt}', to_jsonb(CAST(:at AS text))), updated_at = now() WHERE kind = 'datepicks' AND week = :week",
    { replacements: { week, at } },
  );
}

/** Titles offered in the last few weeks: never offered again this soon. */
async function recentTitles(week: string): Promise<string[]> {
  const r = await sequelize.query<{ data: WeekPicks }>(
    "SELECT data FROM spark_records WHERE kind = 'datepicks' AND week >= :from AND week < :week",
    { replacements: { from: addDays(week, -7 * HISTORY_WEEKS), week }, type: QueryTypes.SELECT },
  );
  return r.flatMap((x) => (x.data.options || []).map((o) => o.title));
}

/** Timed events on the shared family calendar, as Central busy blocks. Ali's work calendar is NOT used:
 *  its free/busy reports him busy around the clock (year-long room bookings), and date windows are
 *  evenings and weekends anyway. */
/** Full 'calendar' scope, NOT calendar.readonly: the domain-wide delegation allowlist has only the full
 *  string, and readonly fails with unauthorized_client (seen in prod 2027-01-02). We still only list events. */
export const FAMILY_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';

async function familyBusy(week: string): Promise<Busy[]> {
  if (!env.googleFamilyCalendarId || !env.googleServiceAccountEmail) return [];
  try {
    const auth = new google.auth.JWT({ email: env.googleServiceAccountEmail, key: env.googlePrivateKey, scopes: [FAMILY_CALENDAR_SCOPE], subject: env.googleCalendarOwnerEmail });
    const cal = google.calendar({ version: 'v3', auth });
    const ev = await cal.events.list({ calendarId: env.googleFamilyCalendarId, timeMin: `${week}T00:00:00-06:00`, timeMax: `${addDays(week, 7)}T06:00:00Z`, singleEvents: true, maxResults: 250 }, { timeout: 20_000 });
    const out: Busy[] = [];
    for (const e of ev.data.items || []) {
      if (!e.start?.dateTime || !e.end?.dateTime) continue;
      const a = ctNow(new Date(e.start.dateTime)); const b = ctNow(new Date(e.end.dateTime));
      if (a.date === b.date) out.push({ date: a.date, start: a.time, end: b.time });
      else out.push({ date: a.date, start: a.time, end: '23:59' }, { date: b.date, start: '00:00', end: b.time });
    }
    return out;
  } catch (e) {
    console.warn(JSON.stringify({ level: 'warn', service: 'spark-date-picks', event: 'family_calendar_unreadable', error_class: (e as Error)?.name, context: { message: String((e as Error)?.message).slice(0, 160) } }));
    return [];
  }
}

export type GenerateOutcome = { ok: true; picks: WeekPicks; reused: boolean } | { ok: false; reason: string };

/** This week's five, generated once. A second call returns the stored week (idempotent). */
export async function generateWeek(week: string, deps: { busy?: Busy[]; create?: Create } = {}): Promise<GenerateOutcome> {
  const existing = await getWeek(week);
  if (existing) return { ok: true, picks: existing, reused: true };
  const windows = dateWindows(week, deps.busy ?? await familyBusy(week)).filter((w) => w.date >= ctNow().date);
  const avoid = await recentTitles(week);
  const found = await searchDateOptions(windows, avoid, deps.create);
  if (!found.ok) return found;
  const dropped: Record<string, number> = {};
  const usable = found.candidates.filter((o) => {
    const why = rejectReason(o, windows, found.sourced, urlKey, avoid);
    if (why) dropped[why] = (dropped[why] || 0) + 1;
    return !why;
  });
  const options = chooseFive(usable);
  if (options.length < MIN_TO_SEND) return { ok: false, reason: `only ${options.length} usable options (dropped ${JSON.stringify(dropped)})` };
  const picks: WeekPicks = { week, windows, options, model: found.model, dropped, generatedAt: new Date().toISOString() };
  await saveWeek(picks);
  return { ok: true, picks: (await getWeek(week)) || picks, reused: false };
}

/** The one-tap link for one person, option and vote. */
export function voteUrl(c: VoteClaim): string {
  return `${env.frontendUrl.replace(/\/+$/, '')}/api/spark/date-vote?t=${encodeURIComponent(signVote(c, env.jwtSecret))}`;
}

export type SendOutcome = { sent: string[]; skipped: string };

/** Email the week's picks to each voter once. A re-run after a success sends nothing. */
export async function sendWeek(picks: WeekPicks, send?: (to: string, subject: string, html: string) => Promise<boolean>): Promise<SendOutcome> {
  if (picks.sentAt) return { sent: [], skipped: `already sent ${picks.sentAt}` };
  const deliver = send || (async (to: string, subject: string, html: string) => {
    const { guardedSendMail, resolveEmailRecipient, htmlToPlainText } = await import('../emailService');
    const { blockedSendResult } = await import('../email/emailPurpose');
    const r = await resolveEmailRecipient(to, subject);
    const info = await guardedSendMail({ from: `"Spark" <${env.emailFrom}>`, to: r.to, subject: r.subject, html, text: htmlToPlainText(html) }, 'staff');
    return !blockedSendResult(info);
  });
  const sent: string[] = [];
  for (const p of VOTERS) {
    const link = (option: string, vote: Vote) => voteUrl({ week: picks.week, option, person: p, vote });
    const { subject, html } = renderPicksEmail(picks, link);
    if (await deliver(PEOPLE[p].email, subject, html)) sent.push(p);
  }
  if (sent.length === VOTERS.length) await markSent(picks.week, new Date().toISOString());
  return { sent, skipped: '' };
}

/** The Monday job: generate this week's picks (once) and email them (once). */
export async function runWeeklyPicks(deps: { create?: Create } = {}): Promise<{ week: string; outcome: string }> {
  const week = mondayOf(ctNow().date);
  const g = await generateWeek(week, deps);
  if (!g.ok) return { week, outcome: `skipped: ${g.reason}` };
  const s = await sendWeek(g.picks);
  return { week, outcome: s.skipped || `sent to ${s.sent.join(', ') || 'nobody'} (${g.picks.options.length} options${g.reused ? ', reused' : ''})` };
}

export type VoteOutcome = { ok: true; option: DateOption; vote: Vote } | { ok: false; reason: 'invalid' | 'unknown option' | 'not a voter' };

/** Read a vote link without recording it (the confirm page). */
export async function readVote(token: unknown): Promise<VoteOutcome & { claim?: VoteClaim }> {
  const claim = verifyVote(token, env.jwtSecret, ctNow().date);
  if (!claim) return { ok: false, reason: 'invalid' };
  if (!VOTERS.includes(claim.person)) return { ok: false, reason: 'not a voter' };
  const week = await getWeek(claim.week);
  const option = week?.options.find((o) => o.id === claim.option);
  if (!option) return { ok: false, reason: 'unknown option' };
  return { ok: true, option, vote: claim.vote, claim };
}

/** Record a vote. One row per (person, week, option): tapping again replaces the earlier vote. */
export async function castVote(token: unknown): Promise<VoteOutcome> {
  const r = await readVote(token);
  if (!r.ok || !r.claim) return r.ok ? { ok: false, reason: 'invalid' } : r;
  const c = r.claim;
  await sequelize.query(
    `INSERT INTO spark_records (kind, person, week, day, data) VALUES ('datevote', :person, :week, :option, CAST(:data AS jsonb))
     ON CONFLICT (person, week, day) WHERE kind = 'datevote' DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    { replacements: { person: c.person, week: c.week, option: c.option, data: JSON.stringify({ vote: c.vote, at: new Date().toISOString() }) } },
  );
  return { ok: true, option: r.option, vote: c.vote };
}

export { VOTES };
