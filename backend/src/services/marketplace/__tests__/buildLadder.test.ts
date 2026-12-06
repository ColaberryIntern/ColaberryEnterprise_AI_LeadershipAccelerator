import { ladderPlan, ladderPrompt, parseSpec, ladderMarker, MAX_FEATURES, MIN_BUILD } from '../buildLadder';
import { feature, specJson } from './ladderFixtures';

/** MK3.2 (CC-20261206-ab28): the Won spec and the ladder it renders. All values are obviously fake. */
const OPP = '11111111-1111-4111-8111-111111111111';
const CTX = { opportunityId: OPP, jobLabel: 'Upwork job ~0FAKE', listName: 'Upwork · job ~0FAKE · 74', wonDay: '2026-12-04', assigneeIds: [17454835] }; // a Friday

describe('parseSpec', () => {
  it('accepts a good spec and applies house style (no em dashes)', () => {
    const s = parseSpec(specJson(4))!;
    expect(s.features).toHaveLength(4);
    expect(s.goal).not.toMatch(/—/);
    expect(s.dropped).toEqual([]);
  });
  it.each([['not json', 'nope'], ['empty', ''], ['null', null], ['no features', specJson(0)], ['missing goal', JSON.stringify({ users: ['a'], features: [feature(1)], acceptance: ['x'] })]])(
    'refuses %s', (_l, c) => expect(parseSpec(c as string)).toBeNull());
  it(`caps a large job at ${MAX_FEATURES} features and keeps the rest by name`, () => {
    const s = parseSpec(specJson(12))!;
    expect(s.features).toHaveLength(MAX_FEATURES);
    expect(s.dropped).toEqual(['Feature 9', 'Feature 10', 'Feature 11', 'Feature 12']);
  });
});

describe('ladderPrompt: our data only', () => {
  it('carries the scope note and our services, and forbids invented facts', () => {
    const p = ladderPrompt({ scope: 'Build a fake policy assistant.', services: [{ name: 'AI Agents', category: null, typicalWeeks: 6 }] });
    expect(p.user).toContain('Build a fake policy assistant.');
    expect(p.user).toContain('AI Agents, typically 6 weeks');
    expect(p.system).toMatch(/Never invent client names, numbers/);
  });
});

describe('ladderPlan', () => {
  const plan = ladderPlan(parseSpec(specJson(4))!, CTX);
  const all = plan.flatMap((g) => g.todos);

  it('renders Control, Release 1 and Ship, in order, with one build to-do per feature', () => {
    expect(plan.map((g) => g.name)).toEqual(['Build · Control (Upwork job ~0FAKE)', 'Build · Release 1 (Upwork job ~0FAKE)', 'Build · Ship (Upwork job ~0FAKE)']);
    expect(plan[1].todos.map((t) => t.code)).toEqual(['B1.1', 'B1.2', 'B1.3', 'B1.4']);
    expect(all[0].content).toBe('B0.1 🤖 [AI] Stage the build: repo, branch and run directory');
  });

  it('every AI to-do is self-contained in the house shape with its run line and the ladder marker', () => {
    for (const t of all) {
      expect(t.html).toContain(ladderMarker(OPP));
      if (t.kind === 'human') { expect(t.content).toContain('🧑 [Human]'); continue; }
      expect(t.html).toContain(`/loop-architect Execute Basecamp ticket ${t.code}`);
      for (const h of ['What', 'Why', 'Inputs (read these first)', 'In scope', 'Out of scope', 'Acceptance criteria', 'Tests required', 'Verification commands', 'Close-out']) expect(t.html).toContain(h);
    }
    expect(all.some((t) => t.kind === 'human')).toBe(true);
  });

  it('due dates are working days, one per to-do, starting the working day after Won', () => {
    expect(all[0].dueOn).toBe('2026-12-07'); // Won Friday 4 Dec -> Monday 7 Dec
    for (const t of all) expect([0, 6]).not.toContain(new Date(`${t.dueOn}T12:00:00Z`).getUTCDay());
    const days = all.map((t) => t.dueOn);
    expect(new Set(days).size).toBe(days.length);
    expect([...days].sort()).toEqual(days);
  });

  it(`a tiny job (1 feature) is padded to ${MIN_BUILD} build to-dos; a large one stops at ${MAX_FEATURES} and lists the rest`, () => {
    const tiny = ladderPlan(parseSpec(specJson(1))!, CTX)[1].todos;
    expect(tiny.map((t) => t.title)).toEqual(['Data model and seed fixtures', 'Feature 1', 'End-to-end acceptance tests']);
    const big = ladderPlan(parseSpec(specJson(12))!, CTX);
    expect(big[1].todos).toHaveLength(MAX_FEATURES);
    expect(big[0].todos[0].html).toContain('Feature 9; Feature 10; Feature 11; Feature 12');
  });

  it('is deterministic and escapes model text', () => {
    expect(JSON.stringify(ladderPlan(parseSpec(specJson(3))!, CTX))).toBe(JSON.stringify(ladderPlan(parseSpec(specJson(3))!, CTX)));
    const evil = ladderPlan(parseSpec(specJson(3, { goal: '<script>x</script>' }))!, CTX);
    expect(evil.flatMap((g) => g.todos).map((t) => t.html).join('')).not.toContain('<script>');
  });
});
