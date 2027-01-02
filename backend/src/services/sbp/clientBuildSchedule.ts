/**
 * clientBuildSchedule - working-day dates for an approved client build. PURE.
 *
 * A client is not in a class. Dating their build from the student calendar put the first real client's last story
 * in September of the next year and added "Demo prep" homework. Here stories run in release order from the working
 * day after approval, over about eight weeks, and there is never a prep block. A date already on the board is kept.
 */
import type { BuildPlan } from './planContract';
import type { Schedule } from './buildSchedule';
import { isWorkingDay } from './scheduleHolidays';
import { scheduleFromBoardTasks } from './scheduleFromBoard';

/** Eight weeks of working days. */
export const CLIENT_BUILD_DAYS = 40;
/** A short plan is not stretched to fill eight weeks. */
const MAX_DAYS_PER_STORY = 2;
const DAY = 86_400_000;

const utcDay = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export function workingDayAfter(d: Date): Date {
  let x = new Date(utcDay(d).getTime() + DAY);
  while (!isWorkingDay(x)) x = new Date(x.getTime() + DAY);
  return x;
}

export function clientBuildSchedule(
  plan: Pick<BuildPlan, 'releases' | 'stories'>, approvedOn: Date, existing: ReadonlyMap<string, Date> = new Map(),
): Schedule | null {
  const ordered = [...plan.releases].sort((a, b) => a.key.localeCompare(b.key))
    .flatMap((r) => plan.stories.filter((s) => s.release === r.key));
  const perStory = Math.min(MAX_DAYS_PER_STORY, CLIENT_BUILD_DAYS / Math.max(1, ordered.length));
  let day = workingDayAfter(approvedOn);
  let index = 0;
  return scheduleFromBoardTasks(ordered.map((s, i) => {
    for (; index < Math.floor(i * perStory); index++) day = workingDayAfter(day);
    return { story_id: s.id, release_key: s.release, title: s.title, due_on: existing.get(s.id) ?? day };
  }));
}

/** The board's dates, plus the next working day after the last one for each story that is not on it yet. */
export function withStoriesAppended(board: Schedule, stories: ReadonlyArray<{ id: string; release: string }>): Schedule {
  const known = new Set(board.tasks.map((t) => t.storyId));
  let last = board.tasks.reduce((max, t) => (t.dueOn > max ? t.dueOn : max), board.buildEnd);
  const added = stories.filter((s) => !known.has(s.id)).map((s) => {
    last = workingDayAfter(last);
    return { storyId: s.id, releaseKey: s.release, dueOn: last };
  });
  return { ...board, tasks: [...board.tasks, ...added], totalTasks: board.tasks.length + added.length, buildEnd: last };
}
