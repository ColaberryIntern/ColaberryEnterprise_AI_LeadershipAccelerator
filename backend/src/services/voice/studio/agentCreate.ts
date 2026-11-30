/**
 * Agent Builder AB1.1: create a new voice agent from the console. A profile (who the agent is) plus its
 * first DRAFT version (what it says), in the production tenant where real agents live. Nothing calls
 * anyone: a draft needs a second person's approval, a publish, and a route before any call uses it.
 *
 * Idempotent: the profile is keyed on (tenant, agent key, direction) and the draft on its content hash,
 * so repeating the same request changes nothing. The same agent key with a DIFFERENT name, brand or
 * direction is refused (409) instead of silently reusing someone else's agent.
 *
 * The first draft gets safe defaults the schema enforces anyway: Engine A, US English, the standard AI
 * disclosure, no tools, no knowledge sources, 10 minutes, booking always needs a person.
 */
import { z } from 'zod';
import { LEGACY_TENANT_ID } from '../gateway/legacyFacade';
import type { ProfileStoreError } from '../profiles/profileStore';
import type { VoiceAgentProfileAttrs, VoiceAgentVersionAttrs } from '../profiles/profileTypes';
import type { VersionContent } from '../profiles/versionContent';

export const DEFAULT_DISCLOSURE = "This is Colaberry's AI assistant. I'm an AI, not a person.";

export const NewAgentSchema = z.object({
  name: z.string().trim().min(3).max(120),
  agentKey: z.string().regex(/^[a-z][a-z0-9-]{2,59}$/, 'lowercase letters, digits and dashes, starting with a letter'),
  brandSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/).default('colaberry'),
  direction: z.enum(['outbound', 'inbound', 'both']),
  prompt: z.string().trim().min(20).max(50_000),
  firstMessage: z.string().trim().max(1_000).optional(),
  engine: z.enum(['conversation_relay', 'openai_realtime']).default('conversation_relay'),
}).strict();
export type NewAgent = z.infer<typeof NewAgentSchema>;

/** The first draft's content. Pure. */
export function firstDraftContent(a: NewAgent): VersionContent {
  return {
    prompt: a.prompt, first_message: a.firstMessage ? a.firstMessage : null, disclosure: DEFAULT_DISCLOSURE,
    kb_refs: [], tool_permissions: [], engine: a.engine, engine_config: {}, voice_id: null, language: 'en-US',
    safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 5 }, max_call_seconds: 600,
  };
}

export interface CreateAgentDeps {
  ensureProfile: (p: { tenantId: string; brandSlug: string; agentKey: string; name: string; direction: NewAgent['direction'] }) => Promise<{ profile: VoiceAgentProfileAttrs; created: boolean }>;
  createDraftVersion: (profileId: string, raw: unknown, author: string) => Promise<{ version: VoiceAgentVersionAttrs; created: boolean }>;
}

export type CreateAgentResult =
  | { status: 201 | 200; body: { profile: VoiceAgentProfileAttrs; version: VoiceAgentVersionAttrs; created: boolean } }
  | { status: 409; body: { error: 'AgentKeyTaken'; profileId: string } };

export async function createAgent(a: NewAgent, author: string, d: CreateAgentDeps): Promise<CreateAgentResult> {
  const { profile, created } = await d.ensureProfile({ tenantId: LEGACY_TENANT_ID, brandSlug: a.brandSlug, agentKey: a.agentKey, name: a.name, direction: a.direction });
  if (!created && (profile.name !== a.name || profile.brand_slug !== a.brandSlug)) return { status: 409, body: { error: 'AgentKeyTaken', profileId: profile.id } };
  const { version, created: newDraft } = await d.createDraftVersion(profile.id, firstDraftContent(a), author);
  return { status: created || newDraft ? 201 : 200, body: { profile, version, created } };
}

export type { ProfileStoreError };
