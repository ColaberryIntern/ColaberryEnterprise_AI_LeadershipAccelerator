/**
 * Agent Builder AB1.3: what a Test Lab call speaks when it is started for a specific agent version
 * ("Call me with this draft"). Pure. A draft is allowed (testing a draft is the point); a retired
 * version is not. The version's own engine must match the requested engine. A prompt-only shell gets a
 * fixed test script for its {prompt}. Tools are the version's permissions filtered by the agent's grants
 * (the same policy a real call uses); only read-only tools are ever given.
 */
import { VersionContentSchema, renderCall } from '../profiles/versionContent';
import { effectiveVoiceTools } from '../profiles/voiceToolPolicy';
import type { RegisteredTool } from '../engines/toolBroker';
import type { CallSessionSpec } from '../rollout/callSessions';

export const TEST_SHELL_PROMPT = 'This is a short test call from the Colaberry team. Have a brief, friendly conversation and answer questions about Colaberry.';

export interface StoredVersion { id: string; status: string; agentKey: string; brandSlug: string; content: unknown }

export type VersionSession = { ok: true; spec: CallSessionSpec; engine: 'conversation_relay' | 'openai_realtime' } | { ok: false; status: 404 | 409 | 400; reason: string };

/**
 * `knowledge` (AB3.2) adds the knowledge tools for this version's kb_refs (agentKnowledgeTool.ts); omitted = none.
 * `custom` (AB3.1) adds the agent's own custom tools (loaded by the caller); they still pass the tool policy.
 */
export function versionSession(v: StoredVersion | null, engine: string, registered: readonly RegisteredTool[], knowledge?: (kbRefs: readonly string[]) => readonly RegisteredTool[],
  custom?: { tools: readonly RegisteredTool[]; names: readonly string[] }): VersionSession {
  if (!v) return { ok: false, status: 404, reason: 'version_not_found' };
  if (v.status === 'retired') return { ok: false, status: 409, reason: 'version_retired' };
  const parsed = VersionContentSchema.safeParse(v.content);
  if (!parsed.success) return { ok: false, status: 409, reason: 'version_content_invalid' };
  const c = parsed.data;
  if (c.engine !== engine) return { ok: false, status: 400, reason: 'engine_mismatch' };
  const rendered = renderCall(c, { prompt: TEST_SHELL_PROMPT });
  if (!rendered.ok) return { ok: false, status: 409, reason: rendered.reason };
  const all = [...registered, ...(knowledge ? knowledge(c.kb_refs) : []), ...(custom?.tools ?? [])];
  const policy = effectiveVoiceTools({ agentKey: v.agentKey, brandSlug: v.brandSlug, versionPermissions: c.tool_permissions, registered: all, customTools: custom?.names });
  return {
    ok: true, engine: c.engine,
    spec: { profile: { versionId: v.id, greeting: rendered.greeting, system: rendered.system, language: c.language, ...(c.voice_id ? { voice: c.voice_id } : {}), maxToolCalls: c.safety_policy.maxToolCallsPerCall },
      tools: policy.allowed, agentKey: v.agentKey, held: policy.held },
  };
}
