/** AB3.1-AB3.4 (CC-20261205-sch1): the three work tabs, their gates, the L0-L4 tracker and the capability prompt. Pure. */
import { buildWorkTabs, capabilityPrompt, commandCenterLink, gateOnRepo, l4Verified, NO_REPO_WHY, REPO_UNKNOWN_WHY, stageOf, trackerFor, type CapabilityLike } from '../workTabs';
import type { BoardStory } from '../boardStories';

const D = 'marketing';
let n = 0;
const story = (storyId: string, verified = false): BoardStory => ({ id: `t${++n}`, projectId: 'p1', storyId, title: storyId.split('.').pop()!, status: 'not_started',
  position: n, verified, verifiedAt: verified ? '2026-12-08T00:00:00.000Z' : null, dueOn: null, blockedBy: [], release: null, isTurn: false });
const ladder = (cap: string, upTo: number) => ['L0-CHOOSE', 'L0-SCOPE-SHEET', 'L1-BY-HAND', 'L2-IN-THE-APP', 'L3-TOOL-REQUEST', 'L4-AGENT-WATCHED']
  .map((x) => story(`${D}.CAP.${cap}.${x}`, Number(x[1]) < upTo));
const research = (verified: boolean) => ['RESEARCH-1-SYSTEM-CLASSES', 'RESEARCH-2-AGENT-ANATOMY', 'RESEARCH-3-ROLE-AND-DA-TRANSITION', 'RESEARCH-4-MANAGER-INTERVIEW',
  'RESEARCH-5-THREE-PROPOSED-TASKS', 'LEGACY-MIGRATION-PLAN'].map((x) => story(`${D}.${x}`, verified));
const cap = (o: Partial<CapabilityLike>): CapabilityLike => ({ id: 'c1', capabilityKey: `${D}.funnel`, title: 'Funnel analysis', status: 'approved', source: 'intern',
  createdAt: '2026-12-08T01:00:00.000Z', pausedNote: null, decisions: [], ...o });
const tabs = (stories: BoardStory[], caps: CapabilityLike[] = []) => buildWorkTabs(D, stories, caps, [{ name: 'r', url: 'https://github.com/x/r' }], () => 'S0 PROMPT');
const kind = (t: ReturnType<typeof tabs>, k: string) => t.filter((x) => x.kind === k);

describe('work tab gates', () => {
  it('STORY-000 opens at once; Research is refused until STORY-000 verifies, then opens', () => {
    const before = tabs([story(`${D}.STORY-000`), ...research(false)]);
    expect(kind(before, 'story000')[0]).toMatchObject({ open: true, finished: false, prompt: 'S0 PROMPT', id: 'wt:marketing:story000' });
    expect(kind(before, 'research')[0]).toMatchObject({ open: false, why: expect.stringMatching(/once STORY-000 is verified/) });
    const after = tabs([story(`${D}.STORY-000`, true), ...research(false)]);
    expect(kind(after, 'research')[0]).toMatchObject({ open: true, why: null, finished: false, title: 'Research · 0 of 6 verified' });
    expect(kind(after, 'story000')[0].finished).toBe(true);
  });
  it('the Research tab carries all six deliverables, in order, at once', () => {
    const p = kind(tabs([story(`${D}.STORY-000`, true), ...research(false)]), 'research')[0].prompt;
    const at = (x: string) => p.indexOf(x);
    expect(at('RESEARCH-1')).toBeGreaterThan(-1);
    expect(at('RESEARCH-1')).toBeLessThan(at('RESEARCH-2'));
    expect(at('RESEARCH-5')).toBeLessThan(at('LEGACY-MIGRATION-PLAN'));
    expect(p).toMatch(/RESEARCH-1-SYSTEM-CLASSES \(this one now\)/);
    expect(p).toContain('https://github.com/x/r');
  });
  it('no STORY-000 row: refused with who to ask, and Research stays shut', () => {
    const t = tabs([...research(false)]);
    expect(kind(t, 'story000')[0]).toMatchObject({ open: false, why: expect.stringMatching(/Ask Ali or Kes/) });
    expect(kind(t, 'research')[0].open).toBe(false);
  });
  it('a capability tab needs the approval: drafts and ones with the manager or Ali get no tab', () => {
    const t = tabs([story(`${D}.STORY-000`, true)], [cap({ status: 'with_manager' }), cap({ id: 'c2', status: 'with_ali' }), cap({ id: 'c3', status: 'draft' })]);
    expect(kind(t, 'capability')).toHaveLength(0);
  });
  it('one capability at a time: a second approved one is refused while the first is unfinished', () => {
    const t = tabs(ladder('funnel', 2), [cap({ id: 'c2', capabilityKey: `${D}.digest`, title: 'Weekly digest', createdAt: '2026-12-08T05:00:00.000Z' }), cap({})]);
    const [first, second] = kind(t, 'capability');
    expect(first).toMatchObject({ proposalId: 'c1', open: true, why: null });
    expect(second).toMatchObject({ proposalId: 'c2', open: false, why: expect.stringMatching(/One capability at a time: "Funnel analysis"/) });
  });
  it('once the first is Delivered, the next opens and the delivered one can still be reopened', () => {
    const t = tabs(ladder('funnel', 5), [cap({ status: 'delivered' }), cap({ id: 'c2', capabilityKey: `${D}.digest`, title: 'Weekly digest' })]);
    const caps = kind(t, 'capability');
    expect(caps.find((c) => c.proposalId === 'c2')).toMatchObject({ open: true });
    expect(caps.find((c) => c.proposalId === 'c1')).toMatchObject({ open: true, finished: true, stage: 'done' });
  });
  it('ids are stable, so a second Start (or a reopen) reaches the same tab', () => {
    const a = tabs([story(`${D}.STORY-000`, true), ...research(true)], [cap({})]).map((x) => x.id);
    const b = tabs([story(`${D}.STORY-000`, true), ...research(true)], [cap({})]).map((x) => x.id);
    expect(a).toEqual(b);
    expect(a).toEqual(['wt:marketing:story000', 'wt:marketing:research', 'wt:marketing:cap:c1']);
  });
});

describe('the L0-L4 tracker', () => {
  it('a capability at L2 shows L0 and L1 done, L2 current, the rest to do', () => {
    const t = trackerFor(D, `${D}.funnel`, ladder('funnel', 2))!;
    expect(t.map((s) => s.state)).toEqual(['done', 'done', 'current', 'todo', 'todo']);
    expect(stageOf(t)).toBe('L2');
  });
  it('verifying L2 ticks L2 only', () => {
    const s = ladder('funnel', 2);
    s.find((x) => x.storyId!.endsWith('L2-IN-THE-APP'))!.verified = true;
    const t = trackerFor(D, `${D}.funnel`, s)!;
    expect(t.map((x) => x.state)).toEqual(['done', 'done', 'done', 'current', 'todo']);
  });
  it('L0 is done only when all of its steps are; other capabilities do not count', () => {
    const s = [...ladder('funnel', 0), ...ladder('digest', 5)];
    s.find((x) => x.storyId === `${D}.CAP.funnel.L0-CHOOSE`)!.verified = true;
    const t = trackerFor(D, `${D}.funnel`, s)!;
    expect(t[0]).toMatchObject({ key: 'L0', state: 'current', stories: 2, verified: 1 });
  });
  it('no ladder stories (a custom capability): no tracker, and the prompt says to ask for them', () => {
    expect(trackerFor(D, `${D}.custom.thing`, ladder('funnel', 5))).toBeNull();
    expect(capabilityPrompt(D, cap({ capabilityKey: `${D}.custom.thing` }), [], undefined)).toMatch(/no ladder stories on your project yet/);
  });
  it('L4 verified is what lets the hand-over happen', () => {
    expect(l4Verified(D, `${D}.funnel`, ladder('funnel', 4))).toBe(false);
    expect(l4Verified(D, `${D}.funnel`, ladder('funnel', 5))).toBe(true);
    expect(l4Verified(D, `${D}.funnel`, [])).toBe(false);
  });
});

describe('the capability prompt', () => {
  const decisions = [{ stage: 'manager', verdict: 'approve', note: 'Start with paid search only.', decidedAt: '2026-12-09T15:00:00.000Z' },
    { stage: 'final', verdict: 'approve', note: '', decidedAt: '2026-12-10T15:00:00.000Z' }];
  it('contains all five stages, the stories under each, the repo, who approved and the manager\'s note', () => {
    const p = capabilityPrompt(D, cap({ decisions }), ladder('funnel', 1), [{ name: 'r', url: 'https://github.com/x/r' }]);
    for (const k of ['L0 · Scope', 'L1 · By hand', 'L2 · In the app', 'L3 · Tool request', 'L4 · Agent, watched']) expect(p).toContain(k);
    expect(p).toContain(`${D}.CAP.funnel.L1-BY-HAND (this one now)`);
    expect(p).toContain(`${D}.CAP.funnel.L0-CHOOSE (done)`);
    expect(p).toContain('your manager on 2026-12-09, then Ali on 2026-12-10');
    expect(p).toContain("Manager's note: Start with paid search only.");
    expect(p).toContain('https://github.com/x/r');
    expect(p).not.toMatch(/@/);
  });
  it('Paused shows in the prompt and on the tab', () => {
    const t = tabs(ladder('funnel', 1), [cap({ pausedNote: 'Waiting on the CRM export' })]);
    const c = kind(t, 'capability')[0];
    expect(c.paused).toBe('Waiting on the CRM export');
    expect(c.prompt).toMatch(/PAUSED: Waiting on the CRM export/);
  });
});

describe('STORY-000 card: the Command Center link', () => {
  it('only after verify, and only an https address', () => {
    expect(commandCenterLink(false, 'https://cc.example.com/x')).toBeNull();
    expect(commandCenterLink(true, 'https://cc.example.com/x')).toBe('https://cc.example.com/x');
    expect(commandCenterLink(true, 'http://cc.example.com/x')).toBeNull();
    expect(commandCenterLink(true, 'javascript:alert(1)')).toBeNull();
    expect(commandCenterLink(true, null)).toBeNull();
  });
});

describe('agent projects need their own git repo (Ali, 2026-12-13)', () => {
  const all = () => tabs([story(`${D}.STORY-000`, true), ...research(false)], [cap({})]);
  it('no repo: every unfinished tab is closed with the reason; a finished one is left as it was', () => {
    const t = gateOnRepo(all(), 'none');
    expect(t.find((x) => x.kind === 'story000')).toMatchObject({ open: true, finished: true }); // done already, nothing to start
    for (const x of t.filter((y) => !y.finished)) expect(x).toMatchObject({ open: false, why: NO_REPO_WHY });
    expect(gateOnRepo(tabs([story(`${D}.STORY-000`)]), 'none')[0]).toMatchObject({ kind: 'story000', open: false, why: NO_REPO_WHY });
  });
  it('the repo read failed: closed too (fail closed), with a refresh reason', () => {
    expect(gateOnRepo(tabs([story(`${D}.STORY-000`)]), 'unknown')[0]).toMatchObject({ open: false, why: REPO_UNKNOWN_WHY });
  });
  it('a linked repo changes nothing', () => {
    const t = all();
    expect(gateOnRepo(t, { name: 'x/r', url: 'https://github.com/x/r.git' })).toEqual(t);
  });
});
