/**
 * The AI-or-human call, as it lands on the task row.
 *
 * ## What these tests are holding the deriver to
 *
 * 1. `null` means "nobody has decided", never "a person does it". The two are different facts
 *    and the second one is an assertion.
 * 2. An agent that only suggests is not the performer.
 * 3. A gate somebody declared outranks any level a plan claims.
 * 4. Nothing is read from the story's prose. The roster and the owner are the only inputs.
 * 5. The same plan derives the same value every time, so re-publishing cannot drift.
 */
import { executionModeFor } from '../taskExecutionMode';
import type { BuildPlan, PlanAgent, PlanStory } from '../planContract';

/* ------------------------------------------------------------------ fixtures */

function agent(over: Partial<PlanAgent> = {}): PlanAgent {
  return {
    id: 'AGENT-001',
    name: 'Agreement Reader',
    purpose: 'Reads agreements and pulls the terms out',
    trigger_type: 'event',
    trigger: 'An agreement lands',
    inputs: ['agreement'],
    outputs: ['terms'],
    autonomy_level: 'acts_with_approval',
    approval_gates: [],
    hard_rules: [],
    escalation_rules: [],
    skills: [],
    owns: ['STORY-001'],
    ...over,
  } as PlanAgent;
}

function story(over: Partial<PlanStory> = {}): PlanStory {
  return {
    id: 'STORY-001',
    title: 'Pull the terms out of a new agreement',
    narrative: 'As a manager, I want the terms pulled out, so that I do not read it myself.',
    fulfills: ['REQ-001'],
    owner_agent: 'Agreement Reader',
    acceptance: [],
    task_guidance: '',
    ...over,
  } as PlanStory;
}

const plan = (agents?: PlanAgent[]): Pick<BuildPlan, 'agents'> => ({ agents });

/* ------------------------------------------------- no roster means no answer */

describe('a plan that was never agent-scoped yields null, not "human"', () => {
  it('returns null when the plan declares no agents field at all', () => {
    expect(executionModeFor(plan(undefined), story())).toBeNull();
  });

  it('returns null when the roster is present but empty', () => {
    expect(executionModeFor(plan([]), story())).toBeNull();
  });

  it('returns null even for a story that names an owner, because the roster is the authority', () => {
    /*
     * This is the case that matters most. Agent scoping is behind a flag and fails soft, so an
     * unscoped plan may still carry an `owner_agent` the model wrote. Trusting that string
     * without a roster would promote a model's guess to a stored fact; and on the older plans
     * that predate scoping entirely, defaulting to 'human' would assert "a person does this"
     * about every story at once.
     */
    expect(executionModeFor(plan(undefined), story({ owner_agent: 'Some Agent' }))).toBeNull();
  });
});

/* ------------------------------------------------------- a roster that exists */

describe('with a roster, every branch states something the plan actually said', () => {
  it('an agent that acts autonomously makes the work ai_autonomous', () => {
    expect(executionModeFor(plan([agent({ autonomy_level: 'acts_autonomously' })]), story()))
      .toBe('ai_autonomous');
  });

  it('an agent that acts with approval makes the work ai_with_approval', () => {
    expect(executionModeFor(plan([agent({ autonomy_level: 'acts_with_approval' })]), story()))
      .toBe('ai_with_approval');
  });

  it('an agent that only SUGGESTS leaves the work human', () => {
    // It hands a person an opinion; the person still does the work.
    expect(executionModeFor(plan([agent({ autonomy_level: 'suggests' })]), story()))
      .toBe('human');
  });

  it('a story with no owner is human, because scoping ran and left it to a person', () => {
    expect(executionModeFor(plan([agent()]), story({ owner_agent: '' }))).toBe('human');
  });

  it('a story whose owner is not on the roster is human, not null', () => {
    /*
     * Different from the no-roster case on purpose. Here scoping DID run and produced a team,
     * and this story is not on it, so "a person does it" is a real answer rather than a guess.
     */
    expect(executionModeFor(plan([agent()]), story({ owner_agent: 'Nobody In Particular' })))
      .toBe('human');
  });

  it('matches the owner by id as well as by name', () => {
    // The roster writes names, but a plan straight from the model may carry AGENT-001.
    expect(executionModeFor(
      plan([agent({ autonomy_level: 'acts_autonomously' })]),
      story({ owner_agent: 'AGENT-001' }),
    )).toBe('ai_autonomous');
  });

  it('picks the right agent out of several', () => {
    const roster = [
      agent({ id: 'AGENT-001', name: 'Agreement Reader', autonomy_level: 'suggests' }),
      agent({ id: 'AGENT-002', name: 'Terms Checker', autonomy_level: 'acts_autonomously' }),
      agent({ id: 'AGENT-003', name: 'Invoice Raiser', autonomy_level: 'acts_with_approval' }),
    ];
    expect(executionModeFor(plan(roster), story({ owner_agent: 'Terms Checker' }))).toBe('ai_autonomous');
    expect(executionModeFor(plan(roster), story({ owner_agent: 'Invoice Raiser' }))).toBe('ai_with_approval');
    expect(executionModeFor(plan(roster), story({ owner_agent: 'Agreement Reader' }))).toBe('human');
  });
});

/* ------------------------------------------------------ a gate outranks a level */

describe('an approval gate caps autonomy at the point of use, not only at the point of production', () => {
  it('an autonomous agent carrying an approval gate is capped to ai_with_approval', () => {
    /*
     * `planContract.ts` states it: an agent with a gate here cannot be autonomous. scopeAgents
     * already demotes such an agent, so this is normally unreachable - which is exactly why it
     * is worth a test. The demotion lives in a different module from the one that stores the
     * plan, and a plan that arrived by another route must not be able to promote itself past a
     * gate somebody declared.
     */
    expect(executionModeFor(
      plan([agent({ autonomy_level: 'acts_autonomously', approval_gates: ['REQ-004 overtime'] })]),
      story(),
    )).toBe('ai_with_approval');
  });

  it('a hard rule does NOT cap it, because nobody can release a hard rule anyway', () => {
    // Hard rules are enforced and do not wait for a person, so they say nothing about autonomy.
    expect(executionModeFor(
      plan([agent({ autonomy_level: 'acts_autonomously', approval_gates: [], hard_rules: ['REQ-009 never bill twice'] })]),
      story(),
    )).toBe('ai_autonomous');
  });

  it('survives an agent with no approval_gates array at all', () => {
    const bare = { ...agent({ autonomy_level: 'acts_autonomously' }) } as PlanAgent;
    delete (bare as Partial<PlanAgent>).approval_gates;
    expect(executionModeFor(plan([bare]), story())).toBe('ai_autonomous');
  });
});

/* ------------------------------------------------------------- idempotency */

describe('the same plan derives the same value every time', () => {
  it('re-deriving cannot drift, because the value is a pure function of the plan', () => {
    /*
     * This is what makes the write at publish time idempotent. `materializeTasks` goes through
     * findOrCreate then row.update(attrs), so re-publishing the same plan rewrites the same
     * string rather than accumulating anything.
     */
    const p = plan([agent({ autonomy_level: 'acts_with_approval' })]);
    const s = story();
    const runs = [1, 2, 3].map(() => executionModeFor(p, s));
    expect(runs).toEqual(['ai_with_approval', 'ai_with_approval', 'ai_with_approval']);
  });

  it('every value it can return fits the column, which is 30 characters', () => {
    // STRING(30) on student_tasks. A longer word would be truncated or rejected by Postgres.
    for (const mode of ['human', 'ai_with_approval', 'ai_autonomous']) {
      expect(mode.length).toBeLessThanOrEqual(30);
    }
  });

  it('reads nothing from the story beyond its owner', () => {
    /*
     * Guards against the tempting future change of sniffing the narrative for words like
     * "review" or "approve". Two stories with opposite prose and the same owner must agree.
     */
    const p = plan([agent({ autonomy_level: 'acts_autonomously' })]);
    const a = story({ narrative: 'As a manager, I want to personally approve every single line.' });
    const b = story({ narrative: 'As a manager, I want this to happen with nobody watching at all.' });
    expect(executionModeFor(p, a)).toBe(executionModeFor(p, b));
  });
});
