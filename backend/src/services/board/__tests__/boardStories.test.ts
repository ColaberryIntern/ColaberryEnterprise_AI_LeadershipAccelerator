import { foldReadySteps, repoLine, storyPrompt, toStories, type BoardStory, type StoryRowLike } from '../boardStories';

/** IC1.4 (CC-20261205-sch1): the story prompt names the person's repo, so Claude never has to ask them which one. */
describe('repoLine / storyPrompt with repos', () => {
  const one = () => toStories([row({ story_id: 'admissions.CAP.lead_scoring.L0-CHOOSE' })])[0];
  const R = { name: 'harpreet/agent', url: 'https://github.com/harpreet/agent.git' };
  it('one repo: named, with clone-if-not-open', () => {
    const p = storyPrompt(one(), { program: 'agent', projectLabel: 'admissions', repos: [R] });
    expect(p).toContain('My repo: https://github.com/harpreet/agent.git. Work in it: if it is not open in this window, clone it and open it first.');
  });
  it('two repos: both named; at most three', () => {
    const many = [1, 2, 3, 4].map((i) => ({ name: `a/r${i}`, url: `https://github.com/a/r${i}.git` }));
    expect(repoLine(many.slice(0, 2))).toContain('My repos: https://github.com/a/r1.git, https://github.com/a/r2.git. Work in the one this story belongs to');
    expect(repoLine(many)).not.toContain('r4');
  });
  it('none on file: do not guess, ask Ali from the Enterprise tab', () => {
    expect(repoLine([])).toMatch(/No repo is on file for me yet: do not guess one; help me ask Ali/);
  });
  it('could not be read (undefined): the old wording, unchanged', () => {
    expect(repoLine(undefined)).toBe('Read the story text in my Enterprise project before doing anything; the repo is the one this story belongs to.');
  });
  it('agent story with a repo: says where the full story and the progress.json format are', () => {
    const p = storyPrompt(one(), { program: 'agent', projectLabel: 'admissions', repos: [R] });
    expect(p).toContain('docs/stories/admissions.CAP.lead_scoring.L0-CHOOSE.md');
    expect(p).toContain('.colaberry/progress.json there already has the required format');
  });
  it('no repo, unreadable repos, a gov story, or a story without an id: no file paths are claimed', () => {
    const noId = toStories([row({ story_id: null })])[0];
    for (const p of [
      storyPrompt(one(), { program: 'agent', projectLabel: 'admissions', repos: [] }),
      storyPrompt(one(), { program: 'agent', projectLabel: 'admissions' }),
      storyPrompt(one(), { program: 'gov', projectLabel: 'Herriman', repos: [R] }),
      storyPrompt(noId, { program: 'agent', projectLabel: 'admissions', repos: [R] }),
    ]) expect(p).not.toContain('docs/stories/');
  });
  it('never a token, an @ or an email in the prompt', () => {
    const p = storyPrompt(one(), { program: 'agent', projectLabel: 'admissions', repos: [R] });
    expect(p).not.toMatch(/@|token|ghp_/i);
  });
});

/** IC1.5: the L0 getting-ready steps of one capability are one row. */
describe('foldReadySteps', () => {
  const CAP = 'executive.CAP.daily_executive_briefing.';
  const mk = (o: Partial<StoryRowLike>[]): Array<BoardStory & { prompt: string }> =>
    toStories(o.map((x, i) => row({ position: i, ...x }))).map((x) => ({ ...x, prompt: `Story ${x.storyId}` }));
  const ladder = (verified: boolean[]) => mk([
    { story_id: CAP + 'L0-CHOOSE', title: 'Daily executive briefing · 0.1 · pick one', verified_at: verified[0] ? '2026-12-01T00:00:00Z' : null },
    { story_id: CAP + 'L0-SCOPE-SHEET', title: 'Daily executive briefing · 0.2 · scope sheet', verified_at: verified[1] ? '2026-12-01T00:00:00Z' : null },
    { story_id: CAP + 'L0-ASK-FOR-A-SCREEN', title: 'Daily executive briefing · 0.3 · ask for a screen', verified_at: verified[2] ? '2026-12-01T00:00:00Z' : null },
    { story_id: CAP + 'L1-BY-HAND', title: 'Daily executive briefing · 1 · by hand' },
  ]);
  it('three open steps: one row, at the first step, the turn, the first step\'s id, all three listed in the prompt', () => {
    const out = foldReadySteps(ladder([false, false, false]));
    expect(out.map((x) => x.storyId)).toEqual([CAP + 'L0-CHOOSE', CAP + 'L1-BY-HAND']);
    expect(out[0].title).toBe('Get ready: Daily executive briefing (0 of 3 done)');
    expect(out[0].isTurn).toBe(true); expect(out[0].verified).toBe(false);
    expect(out[0].prompt).toMatch(/^Story executive\.CAP\.daily_executive_briefing\.L0-CHOOSE\n\nThis is one task with 3 getting-ready steps/);
    expect(out[0].prompt).toContain('2. executive.CAP.daily_executive_briefing.L0-SCOPE-SHEET: Daily executive briefing · 0.2 · scope sheet');
  });
  it('one done: the row points at the next open step, 1 of 3', () => {
    const out = foldReadySteps(ladder([true, false, false]));
    expect(out[0].storyId).toBe(CAP + 'L0-SCOPE-SHEET'); expect(out[0].title).toMatch(/\(1 of 3 done\)$/);
    expect(out[0].prompt).toContain('L0-CHOOSE (done)'); expect(out[0].prompt).toContain('L0-SCOPE-SHEET (this one now)');
    expect(out[0].isTurn).toBe(true);
  });
  it('all done: one verified row; the next rung keeps its own turn', () => {
    const out = foldReadySteps(ladder([true, true, true]));
    expect(out).toHaveLength(2); expect(out[0].verified).toBe(true); expect(out[0].title).toMatch(/\(3 of 3 done\)$/);
    expect(out[1].isTurn).toBe(true);
  });
  it('two capabilities fold separately; non-L0 rows and a lone L0 pass through unchanged', () => {
    const other = 'sales.CAP.lead_triage.';
    const rows = mk([
      { story_id: CAP + 'L0-CHOOSE', title: 'A · 0.1' }, { story_id: CAP + 'L0-SCOPE-SHEET', title: 'A · 0.2' },
      { story_id: other + 'L0-CHOOSE', title: 'B · 0.1' }, { story_id: other + 'L0-SCOPE-SHEET', title: 'B · 0.2' },
      { story_id: 'lone.CAP.x.L0-CHOOSE', title: 'C · 0.1' }, { story_id: 'STORY-000', title: 'Command center' }, { story_id: null, title: 'No id' },
    ]);
    const out = foldReadySteps(rows);
    expect(out.map((x) => x.title)).toEqual(['Get ready: A (0 of 2 done)', 'Get ready: B (0 of 2 done)', 'C · 0.1', 'Command center', 'No id']);
    expect(out[3]).toBe(rows[5]);
  });
  it('a malformed id (no capability segment) is left alone', () => {
    const rows = mk([{ story_id: 'L0-CHOOSE' }, { story_id: 'x.L0-SCOPE-SHEET' }]);
    expect(foldReadySteps(rows)).toEqual(rows);
  });
});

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
