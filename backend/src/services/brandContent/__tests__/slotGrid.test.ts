import { buildSeedPlan } from '../brandContentSeedPlan';
import { slotGrid, type SlotGridProgram } from '../slotGrid';
import { addDays, isoWeekday, zonedToUtc } from '../zonedTime';

/** BE1.3: the 14-slot week, in Central wall-clock time, stored as UTC. CST = UTC-6, CDT = UTC-5. */
const program = buildSeedPlan().program;
const iso = (d: Date) => d.toISOString().slice(0, 16);

describe('BE1.3 slotGrid', () => {
  it('a sample week gives exactly 14 slots in day order, am before pm, two per day', () => {
    const week = slotGrid(program, '2026-12-14');
    expect(week).toHaveLength(14);
    expect(week.map((s) => `${s.day}/${s.slot_key}`)).toEqual(
      ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].flatMap((d) => [`${d}/am`, `${d}/pm`]),
    );
    expect(week[0]).toMatchObject({ local_date: '2026-12-14', local_time: '07:45', pillar: 'teardown', format: 'document', cta_audience: 'business', fallback_format: null });
    expect(iso(week[0].scheduled_for)).toBe('2026-12-14T13:45');
    expect(iso(week[1].scheduled_for)).toBe('2026-12-14T18:15');
    expect(week[1]).toMatchObject({ format: 'video', fallback_format: 'text', also_publish: 'youtube', cta_audience: 'learner' });
    expect(week[13].local_date).toBe('2026-12-20');
  });

  it('spring forward (Sun 2027-03-14) keeps 7:45 AM and 12:15 PM Central', () => {
    const week = slotGrid(program, '2027-03-08');
    expect(iso(week[0].scheduled_for)).toBe('2027-03-08T13:45');   // Mon, CST
    expect(iso(week[11].scheduled_for)).toBe('2027-03-13T18:15');  // Sat pm, CST
    expect(iso(week[12].scheduled_for)).toBe('2027-03-14T12:45');  // Sun am, CDT
    expect(iso(week[13].scheduled_for)).toBe('2027-03-14T17:15');  // Sun pm, CDT
    expect(week.every((s) => s.local_time === (s.slot_key === 'am' ? '07:45' : '12:15'))).toBe(true);
  });

  it('fall back (Sun 2026-11-01) keeps 7:45 AM and 12:15 PM Central', () => {
    const week = slotGrid(program, '2026-10-26');
    expect(iso(week[0].scheduled_for)).toBe('2026-10-26T12:45');   // Mon, CDT
    expect(iso(week[12].scheduled_for)).toBe('2026-11-01T13:45');  // Sun am, CST
    expect(iso(week[13].scheduled_for)).toBe('2026-11-01T18:15');  // Sun pm, CST
  });

  it('a week across the year boundary dates its days correctly', () => {
    const week = slotGrid(program, '2026-12-28');
    expect(week.map((s) => s.local_date).filter((_, i) => i % 2 === 0)).toEqual(
      ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'],
    );
    expect(iso(week[13].scheduled_for)).toBe('2027-01-03T18:15');
  });

  it('an empty program gives an empty week; bad input is refused with a reason', () => {
    const empty: SlotGridProgram = { slot_grid: { slot_times_local: {}, slots: [] } };
    expect(slotGrid(empty, '2026-12-14')).toEqual([]);
    expect(() => slotGrid(program, '2026-12-15')).toThrow(/not a Monday/);
    expect(() => slotGrid({ slot_grid: { slot_times_local: { am: '07:45' }, slots: [{ day: 'mon', slot_key: 'eve', pillar: 'x', format: 'text' }] } }, '2026-12-14')).toThrow(/no time for slot key "eve"/);
    expect(() => slotGrid({ slot_grid: { slot_times_local: { am: '07:45' }, slots: [{ day: 'funday', slot_key: 'am', pillar: 'x', format: 'text' }] } }, '2026-12-14')).toThrow(/unknown day/);
  });

  it('returns day and time order even when the program lists the slots out of order', () => {
    const shuffled: SlotGridProgram = { slot_grid: { ...program.slot_grid, slots: [...program.slot_grid.slots].reverse() } };
    expect(slotGrid(shuffled, '2026-12-14').map((s) => `${s.day}/${s.slot_key}`)).toEqual(
      slotGrid(program, '2026-12-14').map((s) => `${s.day}/${s.slot_key}`),
    );
  });

  it('is deterministic: the same input twice gives the same week', () => {
    expect(slotGrid(program, '2026-12-14')).toEqual(slotGrid(program, '2026-12-14'));
  });
});

describe('BE1.3 zonedTime', () => {
  it('converts across both DST edges and resolves the gap and the overlap deterministically', () => {
    expect(iso(zonedToUtc('2026-07-01', '07:45', 'America/Chicago'))).toBe('2026-07-01T12:45');
    expect(iso(zonedToUtc('2026-01-15', '07:45', 'America/Chicago'))).toBe('2026-01-15T13:45');
    expect(iso(zonedToUtc('2027-03-14', '02:30', 'America/Chicago'))).toBe('2027-03-14T08:30'); // gap: 3:30 CDT
    expect(iso(zonedToUtc('2026-11-01', '01:30', 'America/Chicago'))).toBe('2026-11-01T06:30'); // overlap: the earlier, CDT
    expect(iso(zonedToUtc('2026-07-01', '07:45', 'UTC'))).toBe('2026-07-01T07:45');
  });

  it('refuses malformed dates and times, and does day arithmetic across month and year ends', () => {
    expect(() => zonedToUtc('2026-7-1', '07:45', 'America/Chicago')).toThrow(RangeError);
    expect(() => zonedToUtc('2026-07-01', '24:00', 'America/Chicago')).toThrow(RangeError);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(isoWeekday('2026-12-14')).toBe(0);
    expect(isoWeekday('2026-12-20')).toBe(6);
  });
});
