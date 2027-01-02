import { clientBuildSchedule, withStoriesAppended, workingDayAfter } from '../clientBuildSchedule';
import { isWorkingDay } from '../scheduleHolidays';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plan = (n: number) => ({
  releases: [{ key: 'r1' }, { key: 'r0' }],
  stories: Array.from({ length: n }, (_, i) => ({ id: `STORY-${String(i + 1).padStart(3, '0')}`, release: i % 2 ? 'r1' : 'r0', title: `s${i}` })),
}) as any;

describe('clientBuildSchedule', () => {
  const s = clientBuildSchedule(plan(35), day('2026-12-30'))!;
  it('runs in release order on working days, with no prep block and no cohort anchors', () => {
    expect(s.tasks).toHaveLength(35);
    expect(s.tasks.every((t) => isWorkingDay(t.dueOn))).toBe(true);
    expect(s.tasks.map((t) => t.releaseKey)).toEqual([...Array(18).fill('r0'), ...Array(17).fill('r1')]);
    const times = s.tasks.map((t) => t.dueOn.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(s.prep).toEqual([]);
    expect(s.demoDay).toEqual(s.buildEnd);
  });
  it('starts the working day after approval and ends within about eight weeks', () => {
    expect(s.tasks[0].dueOn).toEqual(workingDayAfter(day('2026-12-30')));
    expect((s.buildEnd.getTime() - s.buildStart.getTime()) / 86_400_000).toBeLessThanOrEqual(8 * 7 + 7);
    expect((s.buildEnd.getTime() - s.buildStart.getTime()) / 86_400_000).toBeGreaterThan(6 * 7);
  });
  it('does not stretch a short plan, fits a long one, and an empty one has no dates', () => {
    const short = clientBuildSchedule(plan(5), day('2027-02-01'))!;
    expect((short.buildEnd.getTime() - short.buildStart.getTime()) / 86_400_000).toBeLessThanOrEqual(14);
    const long = clientBuildSchedule(plan(120), day('2027-02-01'))!;
    expect((long.buildEnd.getTime() - long.buildStart.getTime()) / 86_400_000).toBeLessThanOrEqual(63);
    expect(clientBuildSchedule(plan(0), day('2027-02-01'))).toBeNull();
  });
  it('keeps a date already on the board', () => {
    const kept = clientBuildSchedule(plan(5), day('2027-02-01'), new Map([['STORY-003', day('2027-03-15')]]))!;
    expect(iso(kept.tasks.find((t) => t.storyId === 'STORY-003')!.dueOn)).toBe('2027-03-15');
  });
  it('is dated from the approval day, not the clock', () => {
    expect(clientBuildSchedule(plan(9), day('2027-02-01'))).toEqual(clientBuildSchedule(plan(9), day('2027-02-01')));
  });
});

describe('withStoriesAppended', () => {
  it('leaves existing dates alone and puts a new story on the next working day after the last', () => {
    const board = clientBuildSchedule(plan(5), day('2027-02-01'))!;
    const out = withStoriesAppended(board, [{ id: 'STORY-001', release: 'r0' }, { id: 'STORY-006', release: 'r1' }]);
    expect(out.tasks.slice(0, 5)).toEqual(board.tasks);
    expect(out.tasks[5]).toEqual({ storyId: 'STORY-006', releaseKey: 'r1', dueOn: workingDayAfter(board.buildEnd) });
    expect(out.totalTasks).toBe(6);
  });
});
