/**
 * Pure rules for the coverage watch: what a snapshot records, what changed since a date, and the
 * words of the Monday email. No database, no clock: everything is passed in, so all of it is tested
 * without either (see __tests__/coverageWatchRules.test.ts).
 */
import type { FleetPanels } from '../fleetTypes';
import type {
  CoverageChange, CoverageNewSince, CoverageRecovery, SnapshotItem, SnapshotItemKind, SnapshotRow, SnapshotTotals,
} from './coverageWatchTypes';

const ZONE = 'America/Chicago';

/** The Central calendar date of an instant, YYYY-MM-DD. */
export function centralDate(now: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t: string) => p.find((x) => x.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Calendar arithmetic on YYYY-MM-DD, done in UTC so a DST change never moves a date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** `backend/src/x.ts:214` -> `backend/src/x.ts`. A location without a line number is returned whole. */
function fileOf(location: string): string {
  const m = /^(.*):\d+$/.exec(location);
  return m ? m[1] : location;
}

/** The stable identity of an unwatched timer. Line numbers are left out on purpose: they move. */
export function timerKey(r: { location: string; kind: string; schedule: string | null; reports_as: string | null }): string {
  return [fileOf(r.location), r.kind, r.schedule ?? '', r.reports_as ?? ''].join('|');
}

/** What today's snapshot records, read straight off the panels the Fleet tab already computes. */
export function toSnapshotItems(panels: FleetPanels): { items: SnapshotItem[]; totals: SnapshotTotals } {
  const byKey = new Map<string, SnapshotItem>();
  for (const r of panels.untracked) {
    const key = timerKey(r);
    // Two call sites in one file with the same schedule and name are one gap to a person; keep the first location.
    if (!byKey.has(`t:${key}`)) {
      byKey.set(`t:${key}`, { kind: 'unwatched_timer', key, label: r.reports_as ?? 'unnamed', location: r.location, schedule: r.schedule });
    }
  }
  for (const r of panels.silent) {
    byKey.set(`s:${r.agent_name}`, { kind: 'silent_row', key: r.agent_name, label: r.agent_name, location: null, schedule: r.schedule });
  }
  return {
    items: [...byKey.values()],
    totals: { timer_sites: panels.coverage.timer_sites, untracked_sites: panels.coverage.untracked_sites, silent_rows: panels.silent.length },
  };
}

/**
 * What changed since `since`, from the stored snapshot rows.
 *
 * - New: a gap present in the latest snapshot whose current unbroken streak began on or after `since`.
 * - Recovered: a gap present in the baseline (the last snapshot before `since`) and absent from the latest.
 * - First seen is exact only when the day before it was recorded too; otherwise "on or before".
 */
export function diffSince(rows: SnapshotRow[], since: string, totalsByDate: Map<string, SnapshotTotals>): CoverageNewSince {
  const runDates = [...new Set(rows.filter((r) => r.item_kind === 'run').map((r) => r.snapshot_date))].sort();
  const empty: CoverageNewSince = {
    since, latest_snapshot: null, baseline_snapshot: null, tracking_since: null, missing_days: [], totals: null,
    new_unwatched: [], new_silent: [], recovered: [],
  };
  if (runDates.length === 0) return empty;

  const runSet = new Set(runDates);
  const latest = runDates[runDates.length - 1];
  const baseline = [...runDates].reverse().find((d) => d < since) ?? null;
  const trackingSince = runDates[0];

  // Every item's dates, keyed by kind + key. Only dates that have a run marker count.
  const dates = new Map<string, Set<string>>();
  const lastRow = new Map<string, SnapshotRow>();
  for (const r of rows) {
    if (r.item_kind === 'run' || !runSet.has(r.snapshot_date)) continue;
    const id = `${r.item_kind}|${r.item_key}`;
    if (!dates.has(id)) dates.set(id, new Set());
    dates.get(id)!.add(r.snapshot_date);
    const prev = lastRow.get(id);
    if (!prev || prev.snapshot_date < r.snapshot_date) lastRow.set(id, r);
  }

  const newUnwatched: CoverageChange[] = [];
  const newSilent: CoverageChange[] = [];
  const recovered: CoverageRecovery[] = [];

  for (const [id, set] of dates) {
    const row = lastRow.get(id)!;
    const kind = row.item_kind as SnapshotItemKind;
    if (set.has(latest)) {
      // Walk back through RECORDED days while the gap is still present. Only a recorded day without the
      // gap breaks the streak; a day with no snapshot is skipped, so one missed run never makes an old
      // gap look new. It does make the date inexact, which `exact` below reports.
      let idx = runDates.indexOf(latest);
      while (idx > 0 && set.has(runDates[idx - 1])) idx -= 1;
      const firstSeen = runDates[idx];
      if (firstSeen < since) continue;
      const exact = firstSeen !== trackingSince && runSet.has(addDays(firstSeen, -1));
      const change: CoverageChange = {
        kind, key: row.item_key, label: row.label ?? row.item_key, location: row.location, schedule: row.schedule,
        first_seen: firstSeen, first_seen_exact: exact,
      };
      (kind === 'unwatched_timer' ? newUnwatched : newSilent).push(change);
    } else if (baseline && set.has(baseline)) {
      const lastSeen = [...set].sort().pop()!;
      recovered.push({ kind, key: row.item_key, label: row.label ?? row.item_key, location: row.location, last_seen: lastSeen });
    }
  }

  const missing: string[] = [];
  for (let d = since > trackingSince ? since : trackingSince; d <= latest; d = addDays(d, 1)) {
    if (!runSet.has(d)) missing.push(d);
  }

  const byFirstSeen = (a: CoverageChange, b: CoverageChange) => a.first_seen.localeCompare(b.first_seen) || a.label.localeCompare(b.label);
  return {
    since, latest_snapshot: latest, baseline_snapshot: baseline, tracking_since: trackingSince, missing_days: missing,
    totals: totalsByDate.get(latest) ?? null,
    new_unwatched: newUnwatched.sort(byFirstSeen),
    new_silent: newSilent.sort(byFirstSeen),
    recovered: recovered.sort((a, b) => a.label.localeCompare(b.label)),
  };
}

function seen(c: CoverageChange): string {
  return c.first_seen_exact ? `first seen ${c.first_seen}` : `first seen on or before ${c.first_seen}`;
}

/**
 * The Monday email, as plain text. It goes out even when nothing changed: a missing email is then
 * itself the sign that this job has stopped.
 */
export function renderWeeklyEmail(d: CoverageNewSince, pageUrl: string): { subject: string; text: string } {
  const changes = d.new_unwatched.length + d.new_silent.length + d.recovered.length;
  const subject = changes === 0
    ? 'Scheduled job coverage: nothing new this week'
    : `Scheduled job coverage: ${d.new_unwatched.length} newly unwatched, ${d.new_silent.length} newly silent, ${d.recovered.length} recovered`;

  const out: string[] = [];
  out.push(`What changed in scheduled job coverage since ${d.since}.`);
  if (d.totals) {
    out.push(`Today: ${d.totals.timer_sites} timers in the source, ${d.totals.untracked_sites} watched by nothing, ${d.totals.silent_rows} registry jobs silent past their schedule.`);
  }
  out.push('');
  if (changes === 0) out.push('Nothing new this week.');

  const section = (title: string, lines: string[]) => {
    if (!lines.length) return;
    out.push(title.toUpperCase());
    for (const l of lines) out.push(`  ${l}`);
    out.push('');
  };
  section('Newly unwatched timers', d.new_unwatched.map((c) => `${c.label}, ${c.location ?? 'location unknown'}, fires ${c.schedule ?? 'on a computed schedule'}, ${seen(c)}`));
  section('Registry jobs newly silent', d.new_silent.map((c) => `${c.label}, schedule ${c.schedule ?? 'unknown'}, ${seen(c)}`));
  section('Recovered', d.recovered.map((r) => `${r.label}${r.location ? `, ${r.location}` : ''}, last seen ${r.last_seen}`));

  if (d.missing_days.length) {
    out.push(`No snapshot was recorded on ${d.missing_days.join(', ')}, so first-seen dates near those days read "on or before".`);
    out.push('');
  }
  out.push('Whether a change matters, and what to do about it, is your call. This email only says what changed.');
  out.push(`Full list: ${pageUrl}`);
  return { subject, text: out.join('\n') };
}
