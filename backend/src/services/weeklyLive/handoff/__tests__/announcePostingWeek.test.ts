import { REAL_ANNOUNCE, announcePostingWeek, contentTodoDateFor, type AnnounceDeps } from '../announcePostingWeek';
import { POSTING_WEEK_MARKER, contentTodoTitle } from '../contentTodo';

/**
 * WL9.6, the second leg: when Ali approves the brief, the promotion week goes onto Piyush and
 * Sohail's content to-do for the class a week earlier. The caller is the approve path that sends
 * Jackie her brief, so the contract under test is as much "never throws, never posts twice" as it
 * is "posts the right thing".
 */
const TARGET = { bucket: 49210714, list: 10496600129, assignee: 53082893, mentions: [47335940] };

/** Every dep is a jest mock, so a test can assert on it as well as pass it in. */
type Fake = AnnounceDeps & Record<keyof AnnounceDeps, jest.Mock>;

function fake(over: Partial<AnnounceDeps> = {}): Fake {
  return {
    liveTarget: jest.fn(() => TARGET),
    findTodoByTitle: jest.fn(async () => 10588760451 as number | null),
    listComments: jest.fn(async () => [] as { id: number; content: string }[]),
    personSgid: jest.fn(async (id: number) => `sg-${id}`),
    postComment: jest.fn(async () => 10589828349),
    ...over,
  } as unknown as Fake;
}

describe('which to-do it lands on', () => {
  /** Weekly Live runs Mondays, so the Dec 14 class's promo week is cut by whoever has the Dec 7 content. */
  it('is the class one week before the air date', () => {
    expect(contentTodoDateFor('2026-12-14')).toBe('2026-12-07');
    expect(contentTodoDateFor('2027-01-04')).toBe('2026-12-28');
  });

  it('matches that class\'s content to-do by its exact title', async () => {
    const deps = fake();
    await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps);
    expect(deps.findTodoByTitle).toHaveBeenCalledWith(TARGET, contentTodoTitle('2026-12-07'));
  });
});

describe('the happy path', () => {
  it('posts the week, tagging both people, and reports the ids', async () => {
    const deps = fake();
    const r = await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps);
    expect(r).toEqual({ posted: true, todoId: 10588760451, commentId: 10589828349 });
    const [target, todoId, html] = deps.postComment.mock.calls[0] as [unknown, number, string];
    expect(target).toBe(TARGET);
    expect(todoId).toBe(10588760451);
    expect(html).toContain('sg-53082893');
    expect(html).toContain('sg-47335940');
    expect(html).toContain(POSTING_WEEK_MARKER);
  });

  it('copies the dates out of the brief\'s own slots instead of inventing them', async () => {
    const deps = fake();
    await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps);
    const html = (deps.postComment.mock.calls[0] as unknown[])[2] as string;
    expect(html).toContain('Tue, Dec 8');  // approval day: create the Eventbrite and announce
    expect(html).toContain('Sun, Dec 13'); // the day-before reminder
    expect(html).toContain('Mon, Dec 14 · 6:30 PM CT'); // the class itself, Piyush gets the video that night
  });
});

describe('it posts once, ever', () => {
  it('refuses when the marker is already on the to-do', async () => {
    const deps = fake({ listComments: jest.fn(async () => [{ id: 1, content: `<div>${POSTING_WEEK_MARKER}, Mon, Dec 14</div>` }]) });
    expect(await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps)).toEqual({ posted: false, reason: 'already_posted' });
    expect(deps.postComment).not.toHaveBeenCalled();
  });

  it('a second approve of the same brief posts nothing more', async () => {
    const posted: { id: number; content: string }[] = [];
    const deps = fake({
      listComments: jest.fn(async () => posted),
      postComment: jest.fn(async (_t: unknown, _id: number, html: string) => { posted.push({ id: 5, content: html }); return 5; }),
    });
    const first = await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps);
    const second = await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps);
    expect(first).toMatchObject({ posted: true });
    expect(second).toEqual({ posted: false, reason: 'already_posted' });
    expect(deps.postComment).toHaveBeenCalledTimes(1);
  });

  it('a comment on another subject does not count as the marker', async () => {
    const deps = fake({ listComments: jest.fn(async () => [{ id: 1, content: '<div>Thumbnails attached.</div>' }]) });
    expect(await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps)).toMatchObject({ posted: true });
  });
});

describe('it never throws, because the brief send is the promise', () => {
  it('says so and creates nothing when there is no content to-do', async () => {
    const deps = fake({ findTodoByTitle: jest.fn(async () => null) });
    const r = await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps);
    expect(r).toEqual({ posted: false, reason: 'no_content_todo', detail: contentTodoTitle('2026-12-07') });
    expect(deps.postComment).not.toHaveBeenCalled();
  });

  it('swallows a Basecamp failure on the lookup', async () => {
    const deps = fake({ findTodoByTitle: jest.fn(async () => { throw new Error('Basecamp 503'); }) });
    expect(await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps)).toEqual({ posted: false, reason: 'failed', detail: 'Basecamp 503' });
  });

  it('swallows a failure resolving a mention sgid', async () => {
    const deps = fake({ personSgid: jest.fn(async () => { throw new Error('Basecamp person 47335940 has no mention sgid'); }) });
    const r = await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps);
    expect(r).toMatchObject({ posted: false, reason: 'failed' });
    expect(deps.postComment).not.toHaveBeenCalled();
  });

  it('swallows a failure on the comment POST', async () => {
    const deps = fake({ postComment: jest.fn(async () => { throw new Error('socket hang up'); }) });
    expect(await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-08' }, deps)).toEqual({ posted: false, reason: 'failed', detail: 'socket hang up' });
  });

  /** An air date behind the approval day makes promotionSlots throw; that must not reach the caller. */
  it('swallows an air date already in the past', async () => {
    const deps = fake();
    const r = await announcePostingWeek({ airDate: '2026-12-01', approvedOn: '2026-12-08' }, deps);
    expect(r).toMatchObject({ posted: false, reason: 'failed' });
    expect(deps.postComment).not.toHaveBeenCalled();
  });

  it('still posts the reminders when the brief is approved on the day of class', async () => {
    const deps = fake();
    const r = await announcePostingWeek({ airDate: '2026-12-14', approvedOn: '2026-12-14' }, deps);
    expect(r).toMatchObject({ posted: true });
    const html = (deps.postComment.mock.calls[0] as unknown[])[2] as string;
    expect(html).toContain('reminders only');
  });
});

describe('the real wiring', () => {
  it('points at the live Basecamp helpers, so the default path is not a stub', () => {
    expect(Object.keys(REAL_ANNOUNCE).sort()).toEqual(['findTodoByTitle', 'listComments', 'liveTarget', 'personSgid', 'postComment']);
    for (const fn of Object.values(REAL_ANNOUNCE)) expect(typeof fn).toBe('function');
  });
});
