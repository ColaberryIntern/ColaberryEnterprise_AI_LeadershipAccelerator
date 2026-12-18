/**
 * Ellis task 1 is open on the platform board, with the criteria Quincy, Kes and Ali agreed, and
 * opening it costs nobody the work already on that board.
 */
import { planBoardReconcile, type ExistingStoryRow } from '../agentDomainBoardReconciler';
import { planProvision } from '../agentDomainProvisionPlan';
import { planForDomain, liveCapabilityIds } from '../agentDomainStoryTemplates';
import {
  assertRecordContract,
  loadDomainMatrix,
  type DomainCapabilityMatrix,
} from '../capabilityRecord';

const DOMAIN = 'platform';
const LIVENESS = 'platform.scheduler_liveness_watch';
const HEALTH = 'platform.orchestration_health_watch';
const TASK_1 = 'platform.CAP.scheduler_liveness_watch.L4-AGENT-WATCHED';

const stories = planForDomain(DOMAIN).stories;
const byId = (id: string) => stories.find((s) => s.story_id === id)!;

/** A board row as it stands today, with every health scan rung finished and signed off. */
function boardBeforeOpening(): ExistingStoryRow[] {
  return planProvision(DOMAIN).stories
    .filter((s) => !(s.kind === 'capability_ladder' && s.capability_id === LIVENESS))
    .map((s) => {
      const done = s.kind === 'capability_ladder';
      return {
        id: s.id,
        story_id: s.story_id,
        story_kind: s.kind,
        status: done ? 'complete' : 'not_started',
        verified_at: done ? '2026-11-25T00:00:00Z' : null,
        title: s.title,
        narrative: s.narrative,
        build: s.build,
        release_key: s.release_key,
        autonomy_stage: s.autonomy_stage,
        acceptance: [...s.acceptance],
      };
    });
}

const clone = (): DomainCapabilityMatrix => JSON.parse(JSON.stringify(loadDomainMatrix(DOMAIN)));

describe('the Ellis task 1 story', () => {
  it('carries exactly the three agreed criteria, in order, and no generic ones', () => {
    const { acceptance } = byId(TASK_1);
    expect(acceptance).toHaveLength(3);
    expect(acceptance[0]).toContain('each registry timer, each named call site and each unnamed call site');
    expect(acceptance[0]).toContain('The run records the commit');
    expect(acceptance[0]).toContain('answered without a tool call');
    expect(acceptance[1]).toContain('All 10 timers in the answer key match, with zero wrong');
    expect(acceptance[2]).toContain('134 sites, 91 watched by nothing');
  });

  it('describes task 1 in the body and the prompt, not the later run-history check', () => {
    const s = byId(TASK_1);
    for (const text of [s.body, s.claude_code_prompt]) {
      expect(text).toContain('is this timer watched by the 15-minute failure check?');
      expect(text).toContain('cannot be caught late until it runs once');
      expect(text).not.toContain('which scheduled agents have not run when they should have');
    }
  });

  it('leaves step 4 of a capability with no agreed task as it was', () => {
    const health = loadDomainMatrix(DOMAIN).capabilities.find((c) => c.capability_id === HEALTH)!;
    const s = byId('platform.CAP.orchestration_health_watch.L4-AGENT-WATCHED');
    expect(s.acceptance[0]).toBe(health.release_behaviour[0].acceptance_criteria);
    expect(s.acceptance).toHaveLength(3);
    expect(s.body).toContain(health.release_behaviour[0].behaviour);
  });
});

describe('opening a second capability', () => {
  it('keeps the first one in flight', () => {
    expect([...liveCapabilityIds(loadDomainMatrix(DOMAIN))]).toEqual([HEALTH, LIVENESS]);
  });

  it('adds only the seven new stories to a board whose first ladder is finished', () => {
    const plan = planBoardReconcile(DOMAIN, boardBeforeOpening());
    expect(plan.refusals).toEqual([]);
    expect(plan.to_delete).toEqual([]);
    expect(plan.to_update).toEqual([]);
    expect(plan.to_insert).toHaveLength(7);
    expect(plan.to_insert.every((s) => s.capability_id === LIVENESS)).toBe(true);
    expect(plan.to_insert.map((s) => s.story_id)).toContain(TASK_1);
  });

  it('writes nothing on a second run', () => {
    const before = boardBeforeOpening();
    const inserted = planBoardReconcile(DOMAIN, before).to_insert.map((s): ExistingStoryRow => ({
      id: s.id,
      story_id: s.story_id,
      story_kind: s.kind,
      status: 'not_started',
      verified_at: null,
      title: s.title,
      narrative: s.narrative,
      build: s.build,
      release_key: s.release_key,
      autonomy_stage: s.autonomy_stage,
      acceptance: [...s.acceptance],
    }));
    expect(planBoardReconcile(DOMAIN, [...before, ...inserted]).noop).toBe(true);
  });
});

describe('a malformed record is refused when it loads', () => {
  it('accepts the committed record', () => {
    expect(() => assertRecordContract(DOMAIN, clone())).not.toThrow();
  });

  it.each([
    ['an unknown capability', ['platform.not_real'], /not a capability of this domain/],
    ['a repeated capability', [HEALTH, HEALTH], /repeats an id/],
    ['something that is not a list', 'platform.x', /not an array/],
  ])('refuses in_flight naming %s', (_name, value, message) => {
    expect(() => assertRecordContract(DOMAIN, { ...clone(), in_flight: value as never })).toThrow(message);
  });

  it.each([[[]], [['a real criterion', ' ']]])('refuses a task with criteria %j', (criteria) => {
    const record = clone();
    const m: DomainCapabilityMatrix = {
      ...record,
      capabilities: record.capabilities.map((c) => (c.agent_watched_task
        ? { ...c, agent_watched_task: { ...c.agent_watched_task, acceptance_criteria: criteria } }
        : c)),
    };
    expect(() => assertRecordContract(DOMAIN, m)).toThrow(/at least one acceptance criterion/);
  });
});
