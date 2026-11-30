/**
 * The morning briefing (AO8.3). PURE: open alerts in, a short deterministic briefing out: how many things need her,
 * by section, and which to start with. No language model, no guessing.
 *
 * Which to start with: money first (payments), then admissions, then students, then the rest; within a section the
 * oldest alert first; at most three. A day with no open alert says so plainly.
 * When it is due: the schedule is a Central wall-clock time (HH:MM). centralClock gives the Central date and time for any
 * instant, so a DST change never moves the briefing by an hour.
 */
export interface OpenAlert { id: string; trigger: string; section: string; subject_label: string; reason: string; alert_day: string }
export interface BriefingBody {
  day: string; total: number; by_section: Array<{ section: string; n: number }>;
  start_with: Array<{ alert_id: string; section: string; subject: string; reason: string }>; headline: string;
}

const ORDER = ['payments', 'admissions', 'students', 'academics', 'communications', 'compliance', 'support'];
const rank = (s: string) => { const i = ORDER.indexOf(s); return i === -1 ? ORDER.length : i; };
const LABEL: Record<string, string> = { payments: 'Payments', admissions: 'Admissions', students: 'Students', academics: 'Academics', communications: 'Communications', compliance: 'Compliance', support: 'Support' };

export function composeBriefing(day: string, alerts: OpenAlert[]): BriefingBody {
  const counts = new Map<string, number>();
  for (const a of alerts) counts.set(a.section, (counts.get(a.section) ?? 0) + 1);
  const by_section = [...counts.entries()].map(([section, n]) => ({ section, n })).sort((a, b) => rank(a.section) - rank(b.section) || b.n - a.n);
  const start_with = [...alerts].sort((a, b) => rank(a.section) - rank(b.section) || a.alert_day.localeCompare(b.alert_day) || a.id.localeCompare(b.id)).slice(0, 3)
    .map((a) => ({ alert_id: a.id, section: a.section, subject: a.subject_label, reason: a.reason }));
  const headline = !alerts.length ? 'Nothing needs you this morning. No alert is open.'
    : `${alerts.length} thing${alerts.length === 1 ? '' : 's'} need${alerts.length === 1 ? 's' : ''} you: ${by_section.map((s) => `${s.n} in ${LABEL[s.section] ?? s.section}`).join(', ')}. Start with ${start_with[0].subject}.`;
  return { day, total: alerts.length, by_section, start_with, headline };
}

/** The Central calendar date and HH:MM for an instant. */
export function centralClock(now: Date): { day: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return { day: `${p('year')}-${p('month')}-${p('day')}`, time: `${p('hour')}:${p('minute')}` };
}

/** Due once the Central wall clock has reached the configured time on that Central day. */
export const isDue = (now: Date, at: string) => centralClock(now).time >= at;
