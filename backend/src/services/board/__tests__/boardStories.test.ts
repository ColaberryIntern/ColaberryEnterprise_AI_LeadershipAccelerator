import { storyPrompt, toStories, type StoryRowLike } from '../boardStories';

/** TB1.2: whose turn a story is, and the short Claude Code prompt (CC-20261130-u0st). */
const row = (o: Partial<StoryRowLike>): StoryRowLike => ({
  id: 't' + (o.position ?? 0), project_id: 'p1', story_id: null, title: 'A story', status: 'not_started', position: 0,
  verified_at: null, blocked_by: null, due_on: null, release_key: null, ...o,
});

describe('toStories: exactly one turn, in position order', () => {
  it('the first unverified story whose blockers are all verified is the turn; later ones are not', () => {
    const out = toStories([
      row({ position: 3, story_id: 'L1-BY-HAND', blocked_by: ['L0-CHOOSE'] }),
      row({ position: 1, story_id: 'L0-CHOOSE', verified_at: '2026-11-20T00:00:00.000Z' }),
      row({ position: 2, story_id: 'L0-SCOPE-SHEET' }),
    ]);
    expect(out.map((s) => [s.storyId, s.verified, s.isTurn])).toEqual([
      ['L0-CHOOSE', true, false], ['L0-SCOPE-SHEET', false, true], ['L1-BY-HAND', false, false],
    ]);
  });
  it('a story blocked by an unverified one is skipped for the turn', () => {
    const out = toStories([row({ position: 1, story_id: 'A', blocked_by: ['Z'] }), row({ position: 2, story_id: 'B' })]);
    expect(out.find((s) => s.isTurn)?.storyId).toBe('B');
  });
  it('all verified: nobody\'s turn; empty input: empty output', () => {
    expect(toStories([row({ story_id: 'A', verified_at: new Date('2026-11-01') })]).some((s) => s.isTurn)).toBe(false);
    expect(toStories([])).toEqual([]);
  });
  it('dates come out as ISO / day strings; junk in blocked_by is ignored', () => {
    const [s] = toStories([row({ due_on: new Date('2026-12-04T05:00:00.000Z'), blocked_by: ['A', 7 as unknown as string] })]);
    expect(s.dueOn).toBe('2026-12-04'); expect(s.blockedBy).toEqual(['A']);
  });
});

describe('storyPrompt: short, names the story and how it is proven, never secrets', () => {
  const [turn] = toStories([row({ story_id: 'L3-TOOL-REQUEST', title: 'Ask for the tool your agent needs' })]);
  it('names story id, project, proof and whose turn', () => {
    const p = storyPrompt(turn, { program: 'agent', projectLabel: 'admissions', nextAction: 'File the tool request.' });
    expect(p).toContain('Story L3-TOOL-REQUEST');
    expect(p).toContain('admissions agent domain');
    expect(p).toContain('names L3-TOOL-REQUEST');
    expect(p).toContain('.colaberry/progress.json');
    expect(p).toContain('Whose turn: mine');
    expect(p).toContain('Platform says next: File the tool request.');
    expect(p.split('\n').length).toBeLessThanOrEqual(7);
  });
  it('a story that is not the turn says so; gov wording names the contract; long titles are clipped', () => {
    const [, later] = toStories([row({ position: 1, story_id: 'P1' }), row({ position: 2, story_id: 'P2', title: 'x'.repeat(500) })]);
    const p = storyPrompt(later, { program: 'gov', projectLabel: 'Herriman Work Orders' });
    expect(p).toContain('not my turn yet'); expect(p).toContain('proposal-readiness stories for Herriman Work Orders');
    expect(p.length).toBeLessThan(900);
    expect(p).not.toMatch(/Bearer|@colaberry\.com|\$\d/);
  });
});
