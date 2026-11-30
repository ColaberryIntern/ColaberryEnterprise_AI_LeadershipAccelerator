/**
 * Agent Builder AB1.1: create a new voice agent from the console. A profile (who the agent is) plus its
 * first DRAFT version (what it says), in the production tenant where real agents live. Nothing calls
 * anyone: a draft needs a second person's approval, a publish, and a route before any call uses it.
 *
 * An agent key is ONE agent's identity in the tenant (it is also the key of the agent's tool grants,
 * voiceToolPolicy.ts), so the key is checked in ANY direction before anything is written:
 *   - the key is free -> the profile and its first draft are created (201);
 *   - the key belongs to an agent with the same name, brand and direction -> nothing is written, the
 *     existing agent is returned (200): repeating the request is harmless;
 *   - the key belongs to any other agent (different name, brand OR direction) -> 409, nothing written.
 * New drafts on an existing agent go through the Agents tab editor, never through "create".
 *
 * The first draft gets safe defaults the schema enforces anyway: Engine A, US English, the standard AI
 * disclosure, no tools, no knowledge sources, 10 minutes, booking always needs a person.
 */
import { z } from 'zod';
import { LEGACY_TENANT_ID } from '../gateway/legacyFacade';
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
  findProfileByKey: (tenantId: string, agentKey: string) => Promise<VoiceAgentProfileAttrs | null>;
  versionCount: (profileId: string) => Promise<number>;
  ensureProfile: (p: { tenantId: string; brandSlug: string; agentKey: string; name: string; direction: NewAgent['direction'] }) => Promise<{ profile: VoiceAgentProfileAttrs; created: boolean }>;
  createDraftVersion: (profileId: string, raw: unknown, author: string) => Promise<{ version: VoiceAgentVersionAttrs; created: boolean }>;
}

export type CreateAgentResult =
  | { status: 201; body: { profile: VoiceAgentProfileAttrs; version: VoiceAgentVersionAttrs; created: true } }
  | { status: 200; body: { profile: VoiceAgentProfileAttrs; created: false } }
  | { status: 409; body: { error: 'AgentKeyTaken'; profileId: string } };

const sameAgent = (p: VoiceAgentProfileAttrs, a: AgentIdentity): boolean => p.name === a.name && p.brand_slug === a.brandSlug && p.direction === a.direction;

/**
 * The same agent already exists. If its first draft never landed (the draft write failed after the
 * profile was created), "create" finishes it now: that makes a failed create safe to re-run. Otherwise
 * nothing is written.
 */
async function sameAgentResult(profile: VoiceAgentProfileAttrs, author: string, d: CreateAgentDeps, draft: VersionContent): Promise<CreateAgentResult> {
  if ((await d.versionCount(profile.id)) > 0) return { status: 200, body: { profile, created: false } };
  const { version } = await d.createDraftVersion(profile.id, draft, author);
  return { status: 201, body: { profile, version, created: true } };
}

/**
 * Known limit: two creates of the same key at the same instant with DIFFERENT directions can both pass
 * the key check, because the unique index is on (tenant, agent_key, direction). Closing it needs a unique
 * index on (tenant, agent_key): a schema change, raised with the owner rather than made here.
 */
/** The agent's identity; createAgent's key rules depend only on these. */
export type AgentIdentity = Pick<NewAgent, 'name' | 'agentKey' | 'brandSlug' | 'direction'>;

/**
 * `draft` is the first version's content: the safe defaults for a new agent (firstDraftContent), or a
 * copy of another agent's version for a clone (AB1.4). It is validated by createDraftVersion either way.
 */
export async function createAgent(a: AgentIdentity, author: string, d: CreateAgentDeps, draft: VersionContent): Promise<CreateAgentResult> {
  const existing = await d.findProfileByKey(LEGACY_TENANT_ID, a.agentKey);
  if (existing) return sameAgent(existing, a) ? sameAgentResult(existing, author, d, draft) : { status: 409, body: { error: 'AgentKeyTaken', profileId: existing.id } };
  const { profile, created } = await d.ensureProfile({ tenantId: LEGACY_TENANT_ID, brandSlug: a.brandSlug, agentKey: a.agentKey, name: a.name, direction: a.direction });
  // Lost a race with a simultaneous create of the same key and direction: treat exactly like the checks above.
  if (!created) return sameAgent(profile, a) ? sameAgentResult(profile, author, d, draft) : { status: 409, body: { error: 'AgentKeyTaken', profileId: profile.id } };
  const { version } = await d.createDraftVersion(profile.id, draft, author);
  return { status: 201, body: { profile, version, created: true } };
}
