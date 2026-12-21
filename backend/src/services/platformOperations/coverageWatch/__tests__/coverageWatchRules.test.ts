import { addDays, centralDate, diffSince, renderWeeklyEmail, timerKey, toSnapshotItems } from '../coverageWatchRules';
import type { SnapshotRow, SnapshotTotals } from '../coverageWatchTypes';
import type { FleetPanels } from '../../fleetTypes';

const run = (d: string): SnapshotRow => ({ snapshot_date: d, item_kind: 'run', item_key: 'run', label: null, location: null, schedule: null });
const timer = (d: string, key: string, location = 'backend/src/server.ts:10'): SnapshotRow => ({
  snapshot_date: d, item_kind: 'unwatched_timer', item_key: key, label: 'unnamed', location, schedule: '0 * * * *',
});
const silent = (d: string, name: string): SnapshotRow => ({ snapshot_date: d, item_kind: 'silent_row', item_key: name, label: name, location: null, schedule: '0 5 * * *' });
const noTotals = new Map<string, SnapshotTotals>();

describe('dates', () => {
  it('reads the Central date, not the UTC one', () => {
    expect(centralDate(new Date('2026-12-22T03:30:00Z'))).toBe('2026-12-21');
  });
  it('adds days across a month and a DST change without drifting', () => {
    expect(addDays('2026-03-07', 2)).toBe('2026-03-09');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('timerKey', () => {
  it('ignores the line number, so an unrelated edit above a timer does not make it a new gap', () => {
    const a = timerKey({ location: 'backend/src/server.ts:214', kind: 'cron', schedule: '0 2 * * *', reports_as: null });
    const b = timerKey({ location: 'backend/src/server.ts:230', kind: 'cron', schedule: '0 2 * * *', reports_as: null });
    expect(a).toBe(b);
  });
});

describe('toSnapshotItems', () => {
  it('records unwatched timers and silent rows with the totals, and folds duplicate keys', () => {
    const panels = {
      coverage: { timer_sites: 145, untracked_sites: 92 },
      untracked: [
        { location: 'backend/src/a.ts:1', kind: 'cron', schedule: '* * * * *', reports_as: null },
        { location: 'backend/src/a.ts:9', kind: 'cron', schedule: '* * * * *', reports_as: null },
        { location: 'backend/src/b.ts:4', kind: 'interval', schedule: null, reports_as: 'Thing' },
      ],
      silent: [{ agent_name: 'DailyJob', schedule: '0 5 * * *' }],
    } as unknown as FleetPanels;
    const { items, totals } = toSnapshotItems(panels);
    expect(items).toHaveLength(3);
    expect(items.find((i) => i.kind === 'unwatched_timer' && i.label === 'unnamed')?.location).toBe('backend/src/a.ts:1');
    expect(items.find((i) => i.kind === 'silent_row')?.key).toBe('DailyJob');
    expect(totals).toEqual({ timer_sites: 145, untracked_sites: 92, silent_rows: 1 });
  });
});

describe('diffSince', () => {
  it('returns an empty answer before any snapshot exists', () => {
    const d = diffSince([], '2026-12-14', noTotals);
    expect(d.latest_snapshot).toBeNull();
    expect(d.new_unwatched).toEqual([]);
  });

  it('lists a gap that appeared after the chosen date, with an exact first-seen date', () => {
    const rows = [run('2026-12-13'), run('2026-12-14'), run('2026-12-15'), timer('2026-12-15', 'k1')];
    const d = diffSince(rows, '2026-12-14', noTotals);
    expect(d.new_unwatched).toEqual([expect.objectContaining({ key: 'k1', first_seen: '2026-12-15', first_seen_exact: true })]);
  });

  it('does not list a gap that was already there before the chosen date', () => {
    const rows = [run('2026-12-10'), run('2026-12-11'), timer('2026-12-10', 'old'), timer('2026-12-11', 'old')];
    expect(diffSince(rows, '2026-12-11', noTotals).new_unwatched).toEqual([]);
  });

  it('a missed snapshot day does not make an old gap look new', () => {
    // 12th has no snapshot at all; the gap is on the 11th and the 13th.
    const rows = [run('2026-12-11'), run('2026-12-13'), timer('2026-12-11', 'old'), timer('2026-12-13', 'old')];
    expect(diffSince(rows, '2026-12-12', noTotals).new_unwatched).toEqual([]);
    expect(diffSince(rows, '2026-12-12', noTotals).missing_days).toEqual(['2026-12-12']);
  });

  it('says "on or before" when the day before first-seen was not recorded', () => {
    const rows = [run('2026-12-11'), run('2026-12-13'), timer('2026-12-13', 'new')];
    const [c] = diffSince(rows, '2026-12-12', noTotals).new_unwatched;
    expect(c).toMatchObject({ first_seen: '2026-12-13', first_seen_exact: false });
  });

  it('says "on or before" for a gap present on the very first recorded day', () => {
    const rows = [run('2026-12-20'), timer('2026-12-20', 'k')];
    const [c] = diffSince(rows, '2026-12-01', noTotals).new_unwatched;
    expect(c.first_seen_exact).toBe(false);
  });

  it('a gap that left and came back counts from its return', () => {
    const rows = [run('2026-12-10'), run('2026-12-11'), run('2026-12-12'), timer('2026-12-10', 'k'), timer('2026-12-12', 'k')];
    const [c] = diffSince(rows, '2026-12-11', noTotals).new_unwatched;
    expect(c).toMatchObject({ first_seen: '2026-12-12', first_seen_exact: true });
  });

  it('lists silent rows separately and a recovery against the baseline', () => {
    const rows = [
      run('2026-12-13'), run('2026-12-15'),
      silent('2026-12-13', 'Gone'), silent('2026-12-15', 'NewQuiet'),
      timer('2026-12-13', 'fixed', 'backend/src/x.ts:3'),
    ];
    const d = diffSince(rows, '2026-12-14', noTotals);
    expect(d.baseline_snapshot).toBe('2026-12-13');
    expect(d.new_silent.map((c) => c.key)).toEqual(['NewQuiet']);
    expect(d.recovered.map((r) => r.key).sort()).toEqual(['Gone', 'fixed']);
  });

  it('ignores item rows written without a run marker (a half-written day)', () => {
    const rows = [run('2026-12-13'), timer('2026-12-14', 'orphan')];
    expect(diffSince(rows, '2026-12-13', noTotals).new_unwatched).toEqual([]);
  });

  it('is the same answer when run twice on the same rows', () => {
    const rows = [run('2026-12-13'), run('2026-12-14'), timer('2026-12-14', 'k')];
    expect(diffSince(rows, '2026-12-14', noTotals)).toEqual(diffSince(rows, '2026-12-14', noTotals));
  });
});

describe('renderWeeklyEmail', () => {
  const base = diffSince([run('2026-12-21')], '2026-12-14', new Map([['2026-12-21', { timer_sites: 145, untracked_sites: 92, silent_rows: 3 }]]));

  it('still sends when nothing changed, and says so', () => {
    const e = renderWeeklyEmail(base, 'https://example.test/admin/system/operations');
    expect(e.subject).toBe('Scheduled job coverage: nothing new this week');
    expect(e.text).toContain('Nothing new this week.');
    expect(e.text).toContain('145 timers in the source, 92 watched by nothing');
    expect(e.text).not.toMatch(/<[a-z]/i);
  });

  it('names each change with its location and first-seen wording', () => {
    const d = { ...base, new_unwatched: [{ kind: 'unwatched_timer' as const, key: 'k', label: 'unnamed', location: 'backend/src/a.ts:4', schedule: '0 1 * * *', first_seen: '2026-12-16', first_seen_exact: false }] };
    const e = renderWeeklyEmail(d, 'https://example.test/x');
    expect(e.subject).toContain('1 newly unwatched');
    expect(e.text).toContain('backend/src/a.ts:4');
    expect(e.text).toContain('first seen on or before 2026-12-16');
  });
});
