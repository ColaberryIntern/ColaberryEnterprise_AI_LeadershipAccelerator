import { CENTRAL_TZ, instantToWallClock } from '../centralDate';
import { clockLabel, dayLabel } from './approvalDigestMail';
import { APPROVED_STATUSES } from './missedSlot';
import type { Published, Snapshot } from './performanceStore';
import { buildResults, count, type Count, type Line, type ResultRow, type Results } from './results';
import type { ClickRow, SignupRow, SlotRow } from './resultsStore';
import { DAYS } from './slotGrid';
import { addDays, isoWeekday, zonedToUtc } from './zonedTime';

/**
 * The Monday scorecard (BE7.3, BCE-31): last week, Monday to Sunday Central, in the order of the kit's table
 * (docs/06_TRACKING_AND_LANDING_PAGE.md). Pure: rows in, numbers and plain text out.
 *
 * Every number is a Count: how many rows, and which ones. They are stored with the sent scorecard, so any figure in the
 * email can be traced later. Nothing is estimated: a number nobody has given reads "not entered".
 */
export interface ScorecardInput {
  brandName: string; weekStart: string; resultsUrl: string;
  published: readonly Published[]; clicks: readonly ClickRow[]; signups: readonly SignupRow[]; snapshots: readonly Snapshot[];
  /** Last week's slots, and the slots of the week that starts today. */
  slots: readonly SlotRow[]; nextSlots: readonly SlotRow[];
}

export interface Top { names: string[]; by: 'sign-ups' | 'clicks' | null; n: number }
export interface Scorecard {
  week_start: string; week_end: string;
  plan: { planned: Count; approved: Count; published: Count; missed: Count; outside_plan: Count };
  results: Results;
  youtube: { videos: Count; views: number | null; watch_minutes: number | null; subscribers_gained: number | null };
  top_pillar: Top; top_format: Top;
  next: { planned: Count; open: Count };
  changes: Array<{ slot_id: string; local_date: string; time: string; reason: string }>;
  /** LinkedIn gives the app no impressions or engagement: they arrive only as Ali's weekly export file. */
  linkedin: { last_import: string | null; covers_week: boolean };
}

/** The newest day a LinkedIn export was imported for, and whether it reaches the week's Sunday. Pure. */
export function linkedInImport(snapshots: readonly Snapshot[], weekEnd: string): Scorecard['linkedin'] {
  const days = snapshots.filter((s) => s.source === 'import' && s.subject.kind === 'post').map((s) => s.captured_on).sort();
  const last = days.length ? days[days.length - 1] : null;
  return { last_import: last, covers_week: last !== null && last >= weekEnd };
}

/** "proof_offer" as "Proof offer". */
const words = (s: string): string => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** The pillar (or format) with the most sign-ups, or, when nobody signed up, the most clicks. A tie names all of them. */
export function topOf(rows: readonly ResultRow[], of: 'pillar' | 'format'): Top {
  for (const by of ['sign-ups', 'clicks'] as const) {
    const sums = new Map<string, number>();
    for (const r of rows) {
      const name = r[of];
      const n = by === 'sign-ups' ? r.leads.n : r.clicks.n;
      if (name && n > 0) sums.set(name, (sums.get(name) ?? 0) + n);
    }
    const n = Math.max(0, ...sums.values());
    if (n > 0) return { names: [...sums].filter(([, v]) => v === n).map(([k]) => words(k)).sort(), by, n };
  }
  return { names: [], by: null, n: 0 };
}

const PUBLISHED = new Set(['published', 'partially_published']);
const isApprovedItem = (s: SlotRow): boolean => !!s.item_id && s.human_approved && (APPROVED_STATUSES as readonly string[]).includes(s.item_status ?? '');

export function buildScorecard(i: ScorecardInput): Scorecard {
  const from = zonedToUtc(i.weekStart, '00:00', CENTRAL_TZ).getTime();
  const to = zonedToUtc(addDays(i.weekStart, 7), '00:00', CENTRAL_TZ).getTime();
  const inWeek = (at: string): boolean => Date.parse(at) >= from && Date.parse(at) < to;
  // Posts from any week: last month's post can still bring a click or a sign-up this week.
  const results = buildResults(i.published, i.clicks.filter((c) => inWeek(c.at)), i.signups.filter((s) => inWeek(s.signed_up_at)), i.snapshots);
  const ids = (rows: readonly SlotRow[]): Count => count(rows.map((s) => s.id));
  const planned = new Set(i.slots.map((s) => s.item_id).filter(Boolean));
  const videos = results.rows.filter((r) => r.kind === 'video' && r.numbers);
  const total = (k: 'views' | 'watch_minutes' | 'subscribers_gained'): number | null => {
    const given = videos.map((v) => v.numbers?.[k]).filter((n): n is number => typeof n === 'number');
    return given.length ? given.reduce((a, b) => a + b, 0) : null;
  };
  return {
    week_start: i.weekStart, week_end: addDays(i.weekStart, 6),
    plan: {
      planned: ids(i.slots.filter((s) => s.item_id)),
      approved: ids(i.slots.filter(isApprovedItem)),
      published: ids(i.slots.filter((s) => PUBLISHED.has(s.item_status ?? ''))),
      missed: ids(i.slots.filter((s) => s.state === 'missed')),
      outside_plan: count(i.published.filter((p) => p.subject.kind === 'post' && inWeek(p.published_at) && !planned.has(p.subject.id)).map((p) => p.subject.id)),
    },
    results,
    youtube: { videos: count(videos.map((v) => (v.numbers as { id: string }).id)), views: total('views'), watch_minutes: total('watch_minutes'), subscribers_gained: total('subscribers_gained') },
    top_pillar: topOf(results.rows, 'pillar'), top_format: topOf(results.rows, 'format'),
    next: { planned: ids(i.nextSlots.filter((s) => s.state !== 'open' && s.state !== 'skipped')), open: ids(i.nextSlots.filter((s) => s.state === 'open')) },
    linkedin: linkedInImport(i.snapshots, addDays(i.weekStart, 6)),
    changes: i.nextSlots.filter((s) => s.reason && s.state !== 'skipped').map((s) => ({ slot_id: s.id, local_date: s.local_date, time: centralTime(s.scheduled_for), reason: s.reason as string })),
  };
}

const centralTime = (at: string): string => instantToWallClock(new Date(at), CENTRAL_TZ).slice(11, 16);
const shortDay = (date: string): string => { const d = DAYS[isoWeekday(date)]; return `${d[0].toUpperCase()}${d.slice(1)}`; };
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const monthDay = (date: string): string => dayLabel(date).split(', ')[1];

const LINES_MAX = 10;
const shown = (l: Line): string => [plural(l.clicks.n, 'click'), plural(l.leads.n, 'sign-up'), plural(l.booked.n, 'booked call')].join(', ');
const topLine = (what: string, t: Top): string => (t.by ? `Top ${what}: ${t.names.join(' and ')} (${t.n} ${t.n === 1 ? t.by.replace(/s$/, '') : t.by}${t.names.length > 1 ? ' each' : ''}).` : `Top ${what}: not enough to say yet.`);

/** The reminder Ali asked for (2026-12-22): every Monday, say whether last week's LinkedIn file is in, and how to add it. */
function linkedInLines(c: Scorecard): string[] {
  const how = 'Export it on LinkedIn (Analytics, Post impressions, Export, past 7 days) and import it on Results, link below.';
  if (c.linkedin.covers_week) return [`Impressions and engagement are in through ${monthDay(c.linkedin.last_import as string)}. Next file: after ${monthDay(addDays(c.week_end, 7))}.`];
  const last = c.linkedin.last_import ? `The newest file covers through ${monthDay(c.linkedin.last_import)}.` : 'No LinkedIn file has been imported yet.';
  return [`Last week's impressions and engagement are missing. ${last}`, how];
}

export function renderScorecard(c: Scorecard, p: { brandName: string; resultsUrl: string }): { subject: string; text: string; quoted: string[] } {
  const week = `${monthDay(c.week_start)} to ${monthDay(c.week_end)}`;
  const r = c.results;
  const active = r.rows.filter((x) => x.clicks.n || x.leads.n || x.booked.n).sort((a, b) => b.leads.n - a.leads.n || b.clicks.n - a.clicks.n || a.key.localeCompare(b.key));
  const bullets = active.slice(0, LINES_MAX).map((x) => `- ${x.kind === 'video' ? 'Video' : 'Post'}, ${x.title}: ${shown(x)}`);
  const rest = active.slice(LINES_MAX);
  if (rest.length) bullets.push(`- ${plural(rest.length, 'more post or video', 'more posts and videos')}: see Results.`);
  for (const [name, l] of [['Your LinkedIn profile link', r.profile], ['Posts that are no longer live', r.gone], ['Direct or unknown', r.direct]] as const) {
    if (l.clicks.n || l.leads.n || l.booked.n) bullets.push(`- ${name}: ${l.key === r.profile.key ? shown(l) : `${plural(l.leads.n, 'sign-up')}, ${plural(l.booked.n, 'booked call')}`}`);
  }
  const n = (v: number | null): string => (v === null ? 'not entered' : v.toLocaleString('en-US'));
  const lines = [
    `${p.brandName}, ${week}.`, '',
    `${plural(r.totals.leads, 'sign-up')}, ${plural(r.totals.booked, 'booked call')} and ${plural(r.totals.clicks, 'click')} from your posts and videos.`, '',
    'THE WEEK',
    `Planned ${c.plan.planned.n}, approved ${c.plan.approved.n}, published ${c.plan.published.n}, missed ${c.plan.missed.n}.${c.plan.outside_plan.n ? ` ${plural(c.plan.outside_plan.n, 'more post')} went out outside the plan.` : ''}`, '',
    'BY POST AND VIDEO', ...(bullets.length ? bullets : ['No clicks or sign-ups came through a tracked link last week.']), '',
    'LINKEDIN NUMBERS', ...linkedInLines(c), '',
    'YOUTUBE, TOTALS TO DATE',
    c.youtube.videos.n ? `Views ${n(c.youtube.views)}, minutes watched ${n(c.youtube.watch_minutes)}, subscribers gained ${n(c.youtube.subscribers_gained)}, over ${plural(c.youtube.videos.n, 'video')} with numbers.` : 'No YouTube numbers were entered.', '',
    'WHAT WORKED', topLine('subject', c.top_pillar), topLine('format', c.top_format), '',
    'THIS WEEK', `${plural(c.next.planned.n, 'slot')} planned, ${c.next.open.n} open.`,
    ...c.changes.map((x) => `- ${shortDay(x.local_date)} ${clockLabel(x.time)}: ${x.reason}`),
    ...(c.changes.length ? [] : ['The planner changed nothing in your weekly grid.']), '',
    `Booked calls are counted for the people who signed up last week.`,
    `Every number, and adding LinkedIn and YouTube numbers: ${p.resultsUrl}`, '',
  ];
  return { subject: `Scorecard: ${p.brandName}, ${week}`, text: lines.join('\n'), quoted: [p.brandName, ...active.map((x) => x.title)] };
}
