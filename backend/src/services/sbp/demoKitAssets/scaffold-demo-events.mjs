/*
 * scaffold-demo-events: the trust-and-work timeline a scaffolded demo starts with.
 *
 *   import { buildEvents } from './scaffold-demo-events.mjs';
 *
 * PURE. No file reads, no clock, no randomness: the same plan gives the same timeline, which is
 * what lets a reviewer tell "the plan changed" from "the dice changed".
 *
 * ## Why this is its own file
 *
 * `scaffold-demo-spec.mjs` turns a data model into screens and sample rows. This turns a plan's
 * stories into the ACTIONS taken on those rows. They are two jobs, and the second one is where
 * every trust rule lives, so it gets its own file rather than another eighty lines at the bottom
 * of a file already at its size limit.
 *
 * ## What it fixes, and what the old shape cost
 *
 * The first version wrote one event per story, with `work_id` set to the STORY id and each event
 * parented to the one before it. Three things followed, all of them visible to a reviewer:
 *
 *   - **No lane could be labelled.** The timeline groups events by `work_id` and looks that id up
 *     among the rows. A story id matches no row, so every lane on the first real demo was headed
 *     by a code instead of by the work it was about.
 *   - **No path of steps.** A causal chain needs two linked actions INSIDE one `work_id`. With
 *     one event per work id there was never a chain, so the picture was always refused.
 *   - **Only agents ever acted.** The demo's whole claim is that a person is in the loop, and the
 *     timeline said otherwise, because the persona appeared nowhere in it.
 *
 * So work is the ROW, actions on one row are chained, and where the plan says an agent may not
 * act alone a person releases the work first, as an event of their own.
 */

/**
 * Autonomy as the plan states it, mapped to the tier the ACTION is taken at.
 *
 * The tier belongs to the action, never to the agent as a personality trait, which is why it is
 * read per event from the agent that acted rather than alternated by index. The old code set
 * `i % 2 === 0 ? 'A1' : 'A3'`, so the same agent was shown acting at two different tiers for no
 * reason anyone could trace back to the plan.
 */
const TIER_BY_AUTONOMY = {
  suggests: 'A1',
  acts_with_approval: 'A2',
  acts_autonomously: 'A3',
};

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * The actors the plan declares. A plan with no agents gets the system as the actor, which is
 * true rather than convenient: something performed the action.
 */
function actorsFrom(agents, projectLabel) {
  if (!agents.length) {
    return [{
      type: 'system', id: 'system', label: `${projectLabel} runtime`, autonomy: 'acts_autonomously',
    }];
  }
  return agents.map((a) => ({
    type: 'agent', id: a.id, label: a.name || a.id, autonomy: a.autonomy_level,
  }));
}

/**
 * Build the timeline.
 *
 * @param {object} input
 * @param {Array} input.stories   plan stories, each with id and title
 * @param {Array} input.agents    plan agents, each with id, name, autonomy_level
 * @param {Array} input.workIds   row ids of the entity the work is about. Empty is allowed: with
 *                                no work table the story id stands in, and the timeline falls
 *                                back to lanes it cannot label, which is the honest outcome.
 * @param {string} input.projectLabel
 * @param {{name: string, role: string}} input.persona
 * @param {Date} input.base       the demo's one moment, from the manifest. Never a clock read.
 */
export function buildEvents({ stories, agents, workIds, projectLabel, persona, base }) {
  const actors = actorsFrom(agents || [], projectLabel || 'The build');
  const owner = persona.name === 'You' ? persona.role : persona.name;
  const human = { type: 'human', id: `person.${slug(owner) || 'owner'}`, label: owner, verified: false };

  /*
   * WHO ACTED: the agent the plan says OWNS the story.
   *
   * `plan.agents[].owns` holds story ids, so the plan already answers this. The first version
   * took `actors[i % actors.length]`, which put the compliance agent on the story about sending
   * offers for no reason a reader could trace, and made the timeline disagree with the roster
   * screen beside it. Round-robin survives only as the fallback for a story no agent claims.
   */
  const ownerOf = (story, i) => actors.find(
    (a) => (agents || []).some((p) => p.id === a.id && (p.owns || []).includes(story.id)),
  ) || actors[i % actors.length];

  const gated = stories.map((s, i) => ownerOf(s, i).autonomy !== 'acts_autonomously');

  /*
   * ONE action may be left waiting on a person: the last one a gated agent prepared.
   *
   * The brief asks every demo to show a decision waiting on a person, and a timeline where every
   * approval was already granted does not. But when the plan gates exactly ONE story, making it
   * the pending one costs the demo its only human ACTOR, and that is the worse trade: a decision
   * waiting on a person is already visible in the queue screen's own rows, while a timeline in
   * which no person ever acts contradicts the demo's whole claim. So a single gated story shows
   * the release and the action instead.
   */
  const gatedCount = gated.filter(Boolean).length;
  let awaiting = -1;
  if (gatedCount >= 2) for (let i = 0; i < stories.length; i += 1) if (gated[i]) awaiting = i;

  const events = [];
  const offsets = [];
  const lastOnWork = {};
  let minutes = 0;
  // Offsets are collected as the timeline is built and turned into instants at the end, so the
  // LAST action lands on the demo's own moment. See the note by the rewrite below.
  const at = (offset) => { offsets.push(offset); return ''; };

  stories.forEach((s, i) => {
    const work = (workIds && workIds.length) ? String(workIds[i % workIds.length]) : s.id;
    const actor = ownerOf(s, i);
    const needsRelease = gated[i];
    const pending = i === awaiting;

    // The lifecycle is spread ON PURPOSE. A timeline where everything succeeded teaches a viewer
    // that the system always works, which is the one thing no system does.
    const failed = !pending && i > 0 && i % 3 === 0;
    const reverted = !pending && i > 0 && i % 5 === 0;
    const status = pending ? 'proposed'
      : reverted ? 'reverted' : failed ? 'failed' : i === 1 ? 'executing' : 'succeeded';
    const highRisk = failed || reverted;
    const policy = (s.fulfills || []).slice(0, 2);
    const parent = lastOnWork[work] || null;

    /*
     * A person releases the work BEFORE the agent acts on it, which is the order the plan
     * describes ("prepares, then waits for a person to release it") and the order a reviewer
     * needs to see: the human mark sits to the left of the agent's on the same lane.
     */
    if (needsRelease && !pending) {
      const releaseId = `${s.id}-A1`;
      events.push({
        event_id: releaseId,
        occurred_at: at(minutes),
        work_id: work,
        trace_id: `trace-${slug(work)}`,
        parent_event_id: parent,
        actor: human,
        human_owner_id: owner,
        action: `Released: ${s.title}`,
        status: 'succeeded',
        risk_level: highRisk ? 'high' : 'medium',
        autonomy_tier: 'A0',
        reason_summary: `A person released this because ${actor.label} may not act alone.`,
        evidence_refs: [`${s.id}/acceptance`],
        policy_refs: policy,
        approval: { required: true, status: 'granted', assigned_to: owner },
        // A release changes nothing outside the system. The action it releases does, and saying
        // which is which is the claim.
        side_effects: [],
        reversible: true,
        recovery_ref: null,
        environment: 'demo',
      });
      lastOnWork[work] = releaseId;
      minutes += 7;
    }

    const eventId = `${s.id}-E1`;
    events.push({
      event_id: eventId,
      occurred_at: at(minutes),
      work_id: work,
      trace_id: `trace-${slug(work)}`,
      parent_event_id: lastOnWork[work] || null,
      // `verified: false` is not a placeholder. A demo can verify no identity, and the contract
      // requires it say so rather than implying a guarantee it does not have.
      actor: { type: actor.type, id: actor.id, label: actor.label, verified: false },
      human_owner_id: owner,
      action: s.title,
      status,
      risk_level: highRisk ? 'high' : i % 2 === 0 ? 'low' : 'medium',
      autonomy_tier: TIER_BY_AUTONOMY[actor.autonomy] || 'A2',
      reason_summary: s.narrative || `${s.title} (no narrative on this story)`,
      evidence_refs: [`${s.id}/acceptance`],
      // The requirements a story fulfills ARE its policy references: the stated rules the action
      // is answerable to, and they come from the plan rather than from this tool.
      policy_refs: policy,
      approval: pending ? { required: true, status: 'pending', assigned_to: owner }
        : needsRelease ? { required: true, status: 'granted', assigned_to: owner }
          : { required: false, status: 'not_required', assigned_to: null },
      side_effects: failed || pending ? [] : ['demo-fixtures'],
      reversible: !reverted,
      recovery_ref: reverted ? `${s.id}/recovery` : null,
      environment: 'demo',
    });
    lastOnWork[work] = eventId;
    minutes += 23;
  });

  /*
   * The timeline ENDS at the demo's moment rather than starting there.
   *
   * Both are one line of arithmetic, and the difference is whether the picture hangs together.
   * The sample rows are a day's work: shifts at seven and eight and nine in the morning. Starting
   * the actions at the demo's clock put every mark hours after every bar, so the timeline showed
   * agents acting on shifts that had already passed, with the "now" line off to the right of
   * everything. Ending here means the last action just happened, which is what "one moment with
   * something in flight" means.
   */
  const span = offsets.length ? offsets[offsets.length - 1] : 0;
  events.forEach((e, i) => {
    e.occurred_at = new Date(base.getTime() + (offsets[i] - span) * 60 * 1000).toISOString();
  });

  return events;
}
