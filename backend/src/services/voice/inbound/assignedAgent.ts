/**
 * AB2.2: an inbound call to a Test Lab number speaks the agent ASSIGNED to that number (voice_agent_profiles
 * .default_number_id), using the agent's PUBLISHED version, rendered with the same checks a test call uses
 * (testlab/versionSession.ts) and pinned in memory for this one call. The call row records the version.
 *
 * Every other case keeps the frozen test profile, which is what inbound did before: no agent assigned, no
 * published version, a version that no longer passes today's checks, an Engine B version (inbound is Engine A
 * only), or a brand that does not match the number. Resolving the agent can never break the call: a failure
 * is logged and the call goes on with the test profile.
 */
import { QueryTypes } from 'sequelize';
import { LIVE_PROFILE_BRAND, type CalledNumber } from './inboundPlan';
import { versionSession, type StoredVersion } from '../testlab/versionSession';
import type { CallSessionSpec } from '../rollout/callSessions';
import type { RegisteredTool } from '../engines/toolBroker';

export interface AssignedAgentDeps {
  loadAssigned: (numberId: string) => Promise<StoredVersion | null>;
  registeredTools: () => readonly RegisteredTool[];
  /** AB3.2: the knowledge tools for the version's kb_refs. */
  knowledgeTools?: (kbRefs: readonly string[]) => readonly RegisteredTool[];
  /** AB3.1: the agent's active custom tools. */
  customTools?: (agentKey: string) => Promise<{ tools: readonly RegisteredTool[]; names: readonly string[] }>;
  pin: (callId: string, spec: CallSessionSpec) => void;
  recordVersion: (callId: string, versionId: string) => Promise<void>;
}

export type AssignedOutcome = { kind: 'pinned'; versionId: string } | { kind: 'test_profile'; reason: string };

export async function pinAssignedAgent(callId: string, number: CalledNumber, d: AssignedAgentDeps): Promise<AssignedOutcome> {
  const v = await d.loadAssigned(number.id);
  if (!v) return { kind: 'test_profile', reason: 'no_published_agent' };
  if (v.brandSlug !== (number.brandSlug ?? LIVE_PROFILE_BRAND)) return { kind: 'test_profile', reason: 'brand_mismatch' };
  const custom = d.customTools ? await d.customTools(v.agentKey) : undefined;
  const s = versionSession(v, 'conversation_relay', d.registeredTools(), d.knowledgeTools, custom);
  if (!s.ok) return { kind: 'test_profile', reason: s.reason };
  // Recorded BEFORE pinning: if the record fails, nothing is pinned and the call speaks the test profile, so the
  // call row never hides which agent spoke (a pinned call always has its version on the row).
  await d.recordVersion(callId, v.id);
  d.pin(callId, s.spec);
  return { kind: 'pinned', versionId: v.id };
}

export function productionAssignedAgentDeps(): AssignedAgentDeps {
  /* eslint-disable @typescript-eslint/no-var-requires -- lazy, like the rest of the inbound runtime */
  const db = () => (require('../../../config/database') as typeof import('../../../config/database')).sequelize;
  return {
    loadAssigned: async (numberId) => {
      const [r] = await db().query<{ id: string; status: string; agent_key: string; brand_slug: string } & Record<string, unknown>>(
        `SELECT v.*, p.agent_key, p.brand_slug FROM voice_agent_profiles p JOIN voice_agent_versions v ON v.id = p.active_version_id
          WHERE p.default_number_id = :n AND v.status = 'published' AND p.direction IN ('inbound', 'both') ORDER BY p.updated_at DESC LIMIT 1`,
        { replacements: { n: numberId }, type: QueryTypes.SELECT });
      if (!r) return null;
      const content = { prompt: r.prompt, first_message: r.first_message, disclosure: r.disclosure, kb_refs: r.kb_refs, tool_permissions: r.tool_permissions, engine: r.engine,
        engine_config: r.engine_config, voice_id: r.voice_id, language: r.language, safety_policy: r.safety_policy, max_call_seconds: r.max_call_seconds };
      return { id: r.id, status: r.status, agentKey: r.agent_key, brandSlug: r.brand_slug, content };
    },
    registeredTools: () => (require('../engines/engineTools') as typeof import('../engines/engineTools')).registeredToolsFor('conversation_relay'),
    knowledgeTools: (kbRefs) => (require('../knowledge/agentKnowledgeTool') as typeof import('../knowledge/agentKnowledgeTool')).productionKnowledgeTools(kbRefs),
    customTools: (agentKey) => (require('../customTools/customToolSessions') as typeof import('../customTools/customToolSessions')).productionCustomTools(agentKey),
    pin: (callId, spec) => (require('../rollout/callSessions') as typeof import('../rollout/callSessions')).pinSession(callId, spec),
    recordVersion: async (callId, versionId) => {
      await db().query('UPDATE voice_calls SET profile_version_id = :v, updated_at = NOW() WHERE id = :c AND profile_version_id IS NULL', { replacements: { v: versionId, c: callId } });
    },
  };
}
