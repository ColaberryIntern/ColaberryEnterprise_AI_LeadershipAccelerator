/**
 * Set up the flyer-job pickup-check voice agent as a DRAFT (FJ3, Basecamp 10647370039), through the same service the
 * Voice Studio console uses. It never approves, publishes, assigns a number or calls anyone. Ali reviews the draft in
 * Voice Studio > Agents. The flyer job page can test the draft by ringing the server's own test number.
 *
 *   node dist/scripts/voice/seedPickupCheckAgent.js              create the agent and its first draft
 *   node dist/scripts/voice/seedPickupCheckAgent.js --new-draft  the script in the code changed: save it as a new draft
 *
 * Idempotent: a second run with nothing to change writes nothing. Exit: 0 ok, 2 refused, 1 error.
 * Rollback: retire the version in Voice Studio; the flyer job page then says the script is not set up.
 */
import { LEGACY_TENANT_ID } from '../../services/voice/gateway/legacyFacade';
import { createAgent, type CreateAgentDeps } from '../../services/voice/studio/agentCreate';
import { PICKUP_AGENT_KEY, PICKUP_AGENT_NAME, pickupAgentContent } from '../../services/flyerJobs/pickupCallScript';

export const ACTOR = 'claude-code (flyer jobs tab)';
const IDENTITY = { name: PICKUP_AGENT_NAME, agentKey: PICKUP_AGENT_KEY, brandSlug: 'colaberry', direction: 'outbound' } as const;
const NEXT = `Ali: Voice Studio > Agents > "${PICKUP_AGENT_NAME}": review, approve, publish.`;

export async function runSeed(argv: string[], d: CreateAgentDeps): Promise<{ code: number; out: Record<string, unknown> }> {
  const held = await d.findProfileByKey(LEGACY_TENANT_ID, PICKUP_AGENT_KEY);
  if (held && !(held.name === IDENTITY.name && held.brand_slug === IDENTITY.brandSlug && held.direction === IDENTITY.direction)) {
    return { code: 2, out: { refused: 'agent_key_taken_by_a_different_agent', profileId: held.id } };
  }
  if (argv.includes('--new-draft')) {
    if (!held) return { code: 2, out: { refused: 'agent_not_found', hint: 'run without --new-draft first' } };
    const { version, created } = await d.createDraftVersion(held.id, pickupAgentContent(), ACTOR);
    return { code: 0, out: { action: 'new_draft', versionId: version.id, draftCreated: created, next: NEXT } };
  }
  const r = await createAgent(IDENTITY, ACTOR, d, pickupAgentContent());
  if (r.status === 409) return { code: 2, out: { refused: 'agent_key_taken_by_a_different_agent', profileId: r.body.profileId } };
  return { code: 0, out: { action: 'seed', profileId: r.body.profile.id, versionId: r.status === 201 ? r.body.version.id : null, draftCreated: r.body.created, next: NEXT } };
}

if (require.main === module) {
  import('../../services/voice/profiles/profileStore').then((store) => runSeed(process.argv, store))
    .then(({ code, out }) => { console.log(JSON.stringify(out, null, 2)); process.exit(code); }, (e: Error) => {
      console.error(JSON.stringify({ level: 'error', event: 'flyer_pickup_agent_seed_failed', error_class: e.name || 'Error' }));
      process.exit(1);
    });
}
