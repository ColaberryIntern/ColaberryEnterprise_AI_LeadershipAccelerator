/**
 * taskExecutionMode - is this story's work done by a person, or by an agent, and under whose
 * hand? PURE. No I/O, no database, no side effects.
 *
 * ## The gap this closes
 *
 * `student_tasks` carries `execution_mode` (`StudentTask.ts:170`, `STRING(30)`, nullable). It
 * is the row's AI-or-human marker: `ensureFactoryTaskSchema.ts:6` names it as the one such
 * attribute the row already had, `projectTreeDto.ts:53` declares it with the comment
 * `// 🤖 AI / 🧑 human`, and `:488` serializes it into the portal project-tree payload.
 *
 * SBP never wrote it. `materializeTasks` copies `story.owner_agent` onto the row and drops the
 * owning agent's `autonomy_level` entirely, so the plan knew whether an agent acted alone or
 * waited for a person and the row did not. Anything reading the row had to go back to
 * `build_plans.plan_json` to find out, and the served payload carried null for every task of
 * every SBP student.
 *
 * To be exact about the size of that gap, because an earlier draft of this overstated it: no
 * screen renders `execution_mode` today. Nothing in `frontend/src` references it. The value
 * reaches the API payload and stops there. So this fills a declared field in a served DTO
 * contract that one of its two writers never populated; it does not light up a blank UI.
 *
 * ## Why this is NOT the eleven factory columns
 *
 * `student_tasks` also has eleven allocation columns (`executor_type`, `judgment_level`,
 * `decision_authority` and the rest) with no reader and no writer anywhere. They look like the
 * obvious home for this, and they are not. `StudentTask.ts:65-68` reserves them for the
 * factory, whose allocation lives in `contract_process_documents.doc_json` keyed to
 * `delivery_projects` - a table SBP never touches. `lifecycle/generation/allocation.ts`
 * derives an execution class from a `FactoryProject` that SBP never builds, and that module's
 * own header calls the gap total rather than partial. Writing SBP's answer into the factory's
 * columns would put two vocabularies in one place and make the eleven mean two things. The
 * bridge between those subsystems is real work and belongs in its own change.
 *
 * ## The vocabulary is borrowed, not invented
 *
 * These are three of the four values of `AllocationRow.execution_class`
 * (`services/factory/contracts/factoryContract.ts:239-244`), the repo's canonical union for
 * exactly this distinction. `deterministic_software` is deliberately absent: SBP has no signal
 * that separates "code does this with no model in the loop" from "an agent does this", so
 * claiming it would be a guess. `execution_mode` has no declared vocabulary of its own today
 * (`projectsPortalRoutes.ts:45` validates it as `z.string().nullish()`), so nothing is broken
 * by filling it with the canonical words rather than a second set.
 */
import type { BuildPlan, PlanAgent, PlanStory } from './planContract';

/**
 * What the row will say. `null` is a FIRST-CLASS answer and not a missing value: it means the
 * plan never scoped an AI team, so nobody has decided this yet and the honest thing is to say
 * so rather than to default a story to a person.
 */
export type TaskExecutionMode = 'human' | 'ai_with_approval' | 'ai_autonomous';

/** The agent on the roster that owns this story, matched the way the roster writes it. */
function ownerOf(agents: readonly PlanAgent[], story: Pick<PlanStory, 'owner_agent'>): PlanAgent | null {
  const owner = story.owner_agent;
  if (!owner) return null;
  /*
   * By NAME first, because that is what the roster writes: `storyOwners.alignOwners` sets
   * `owner_agent` from `a.name`, and `homeOrphanStories` homes an orphan to `best.name`. The id
   * is accepted as a fallback because a plan whose stories came straight from the model may
   * carry `AGENT-001` instead, and that names the same agent just as unambiguously. Falling
   * through to "a person does it" because of which identifier a plan happened to use would be
   * a wrong answer dressed as a safe one.
   */
  return agents.find((a) => a.name === owner) ?? agents.find((a) => a.id === owner) ?? null;
}

/**
 * The execution mode for one story, from the plan that owns it.
 *
 * Reads only the agent roster and the story's owner. It does not look at the story's own words,
 * because guessing from prose is how a demo ends up asserting something the requirements never
 * said.
 */
export function executionModeFor(
  plan: Pick<BuildPlan, 'agents'>,
  story: Pick<PlanStory, 'owner_agent'>,
): TaskExecutionMode | null {
  const agents = plan.agents ?? [];

  /*
   * NO ROSTER MEANS NO ANSWER.
   *
   * Agent scoping is behind a flag and fails soft (`scopeAgents.ts:245,251,257` return the plan
   * unchanged on any error), so a plan with no `agents` is not a plan where people do
   * everything - it is a plan nobody has scoped. Writing 'human' here would turn a silence
   * into an assertion, and on the 1,300-odd older plans that predate scoping it would assert
   * it about every story at once.
   */
  if (!agents.length) return null;

  const owner = ownerOf(agents, story);

  /*
   * A roster exists and this story is not on it, so no agent claims the work. That IS an
   * answer, unlike the case above: scoping ran, and it left this story to a person.
   * `homeOrphanStories` normally prevents it, but it only runs when scoping succeeds, so the
   * case is reachable and is not an error.
   */
  if (!owner) return 'human';

  /*
   * An agent that only SUGGESTS is not the performer; a person still does the work and the
   * agent hands them an opinion. This matches `deriveExecutionClass`'s documented logic on the
   * factory side, where an agent performer plus a human approver is `ai_with_approval`, an
   * agent performer alone is `ai_autonomous`, and a person is `human`.
   */
  if (owner.autonomy_level === 'suggests') return 'human';

  /*
   * A GATE OUTRANKS THE LEVEL.
   *
   * `planContract.ts:245-248` states the rule plainly: an agent with an approval gate cannot
   * be autonomous. `scopeAgents` already enforces it by demoting the agent
   * (`storyOwners.attachGuardrails`), so this is normally unreachable. It is here because the
   * demotion happens in a different module from the one that stores the plan, and a plan that
   * reached storage another way must not be able to promote itself past a gate somebody
   * declared. Cheap, and it keeps the invariant true at the point of use rather than only at
   * the point of production.
   */
  if (owner.autonomy_level === 'acts_autonomously' && (owner.approval_gates ?? []).length > 0) {
    return 'ai_with_approval';
  }

  return owner.autonomy_level === 'acts_autonomously' ? 'ai_autonomous' : 'ai_with_approval';
}
