/**
 * Agent Builder AB1.4: clone an agent. Copies the source agent's CURRENT version (its published one, else
 * its newest version that is not retired) into a NEW agent as that agent's first DRAFT. The new agent is
 * independent: its own profile, its own key, its own version history, no route, nothing published. The
 * draft needs a second person's approval like any other before a call can use it.
 *
 * Every create rule applies unchanged because this goes through createAgent (agentCreate.ts): the key is
 * one agent in any direction, repeating the same clone is a harmless 200, a key held by another agent is
 * 409, and a profile left without its draft by a failed write is finished by a repeat.
 *
 * Refusals: unknown or other-tenant source 404; a source with no version to copy 409. The copied content
 * is re-validated by createDraftVersion, so a source saved under older rules that no longer pass (AB1.2's
 * voice check) is refused with 400 and nothing is written.
 */
import { z } from 'zod';
import { LEGACY_TENANT_ID } from '../gateway/legacyFacade';
import type { VoiceAgentProfileAttrs, VoiceAgentVersionAttrs } from '../profiles/profileTypes';
import type { VersionContent } from '../profiles/versionContent';
import { createAgent, NewAgentSchema, type CreateAgentDeps, type CreateAgentResult } from './agentCreate';

export const CloneAgentSchema = z.object({
  name: NewAgentSchema.shape.name,
  agentKey: NewAgentSchema.shape.agentKey,
  brandSlug: NewAgentSchema.shape.brandSlug.removeDefault().optional(),
  direction: NewAgentSchema.shape.direction.optional(),
}).strict();
export type CloneAgent = z.infer<typeof CloneAgentSchema>;

export interface CloneAgentDeps extends CreateAgentDeps {
  getProfile: (profileId: string) => Promise<VoiceAgentProfileAttrs | null>;
  listVersions: (profileId: string) => Promise<VoiceAgentVersionAttrs[] | null>;
}

export type CloneAgentResult = CreateAgentResult
  | { status: 404; body: { error: 'NotFound' } }
  | { status: 409; body: { error: 'NothingToClone' } };

/** The version a clone copies: the published one, else the newest that is not retired. Pure. */
export function cloneSource(profile: VoiceAgentProfileAttrs, versions: readonly VoiceAgentVersionAttrs[]): VoiceAgentVersionAttrs | null {
  const live = versions.find((v) => v.id === profile.active_version_id && v.status === 'published');
  return live ?? [...versions].sort((a, b) => b.version - a.version).find((v) => v.status !== 'retired') ?? null;
}

/**
 * A version's content, and only its content (no id, author, status or approval). Pure. The stored row
 * types are looser than VersionContent (engine: string); the cast is safe because createDraftVersion
 * re-parses this with VersionContentSchema and refuses anything that does not pass.
 */
export function contentOf(v: VoiceAgentVersionAttrs): VersionContent {
  return {
    prompt: v.prompt, first_message: v.first_message, disclosure: v.disclosure, kb_refs: [...v.kb_refs], tool_permissions: [...v.tool_permissions],
    engine: v.engine, engine_config: { ...v.engine_config }, voice_id: v.voice_id, language: v.language,
    safety_policy: { ...v.safety_policy }, max_call_seconds: v.max_call_seconds,
  } as VersionContent;
}

export async function cloneAgent(sourceProfileId: string, c: CloneAgent, author: string, d: CloneAgentDeps): Promise<CloneAgentResult> {
  const source = await d.getProfile(sourceProfileId);
  if (!source || source.tenant_id !== LEGACY_TENANT_ID) return { status: 404, body: { error: 'NotFound' } };
  const from = cloneSource(source, (await d.listVersions(sourceProfileId)) ?? []);
  if (!from) return { status: 409, body: { error: 'NothingToClone' } };
  const identity = { name: c.name, agentKey: c.agentKey, brandSlug: c.brandSlug ?? source.brand_slug, direction: c.direction ?? source.direction };
  return createAgent(identity, author, d, contentOf(from));
}
