/**
 * Voice Studio practice chat, the route's service (practiceChat.ts holds the turn itself).
 *   practice(profileId, lines)        one agent answer to the caller's last line
 *   finishPractice(profileId, lines)  what the call's post-call step would produce. For an agent that sends a
 *                                     "New job request" email (postcall/jobRequestEmail.ts), the email it WOULD
 *                                     send, rendered by the same code from the same extraction. Never sent.
 * Both speak the agent's PUBLISHED version, built exactly as an inbound call to its number builds it
 * (versionSession, Engine A, its knowledge and custom tools). No published version: 404. A version today's
 * checks refuse, or an Engine B (realtime) agent: 409 with the reason. Nothing here writes to the database.
 */
import type { StoredVersion, VersionSession } from '../testlab/versionSession';
import type { VoiceLlm } from '../engines/claudeVoiceLlm';
import type { LlmCall } from '../../careerPrep/careerPrepLlm';
import { EXTRACT_SYSTEM, JOB_REQUEST_EMAIL_AGENTS, MAX_TRANSCRIPT_CHARS, PROMPT_VERSION, parseJobDetails, renderJobRequestEmail } from '../postcall/jobRequestEmail';
import { practiceTranscript, practiceTurn, type PracticeLine, type PracticeReply } from './practiceChat';

export interface PracticeAgent extends StoredVersion { name: string; version: number }
export interface PracticeDeps {
  loadAgent: (profileId: string) => Promise<PracticeAgent | null>;
  session: (v: PracticeAgent) => Promise<VersionSession>;
  llm: () => VoiceLlm;
  extract: LlmCall;
  now: () => Date;
}
type Out<T> = { status: number; body: T | { error: string; message: string } };

const REFUSED: Record<string, string> = {
  engine_mismatch: 'This agent runs on the realtime engine. Practice chat covers phone-line (Engine A) agents; use a browser test call for it.',
  version_retired: 'The live version is retired. Publish a version first.',
  version_content_invalid: 'The live version no longer passes today\'s checks. Open it in Agents and save a new version.',
};

async function sessionFor(profileId: string, d: PracticeDeps): Promise<{ v: PracticeAgent; s: Extract<VersionSession, { ok: true }> } | Out<never>> {
  const v = await d.loadAgent(profileId);
  if (!v) return { status: 404, body: { error: 'NoPublishedVersion', message: 'This agent has no published version to practice with.' } };
  const s = await d.session(v);
  if (!s.ok) return { status: 409, body: { error: s.reason, message: REFUSED[s.reason] ?? 'This agent\'s live version cannot be used right now.' } };
  return { v, s };
}

export async function practice(profileId: string, lines: readonly PracticeLine[], d: PracticeDeps): Promise<Out<PracticeReply & { agent: string; version: number; greeting: string }>> {
  const r = await sessionFor(profileId, d);
  if ('status' in r) return r;
  const reply = lines.length === 0
    ? { ok: true as const, reply: r.s.spec.profile.greeting, tools: [] } // the first line of every call
    : await practiceTurn(r.s.spec, lines, d.llm());
  return { status: 200, body: { ...reply, agent: r.v.name, version: r.v.version, greeting: r.s.spec.profile.greeting } };
}

export async function finishPractice(profileId: string, lines: readonly PracticeLine[], d: PracticeDeps): Promise<Out<{ email: { to: string; subject: string; text: string } | null; sent: false }>> {
  const r = await sessionFor(profileId, d);
  if ('status' in r) return r;
  const to = JOB_REQUEST_EMAIL_AGENTS[r.v.agentKey];
  if (!to) return { status: 200, body: { email: null, sent: false } };
  const transcript = practiceTranscript(r.s.spec.profile.greeting, lines);
  let raw: string | null = null;
  try { raw = await d.extract(PROMPT_VERSION, EXTRACT_SYSTEM, `TRANSCRIPT:\n${transcript.slice(0, MAX_TRANSCRIPT_CHARS)}`, 400, { timeoutMs: 20_000, maxRetries: 0 }); } catch { raw = null; } // the email then says "(not captured)", as a call's would
  const mail = renderJobRequestEmail({ id: 'practice chat (not a call)', tenant_id: '', direction: 'inbound', profile_version_id: r.v.id, agent_key: r.v.agentKey }, parseJobDetails(raw), transcript, d.now());
  return { status: 200, body: { email: { to, ...mail }, sent: false } };
}

export function productionPracticeDeps(): PracticeDeps {
  /* eslint-disable @typescript-eslint/no-var-requires -- lazy: the database, tools and model clients load on first use */
  const db = () => (require('../../../config/database') as typeof import('../../../config/database')).sequelize;
  return {
    loadAgent: async (profileId) => {
      const { QueryTypes } = require('sequelize') as typeof import('sequelize');
      const [r] = await db().query<{ id: string; status: string; agent_key: string; brand_slug: string; name: string; version: number } & Record<string, unknown>>(
        `SELECT v.*, p.agent_key, p.brand_slug, p.name FROM voice_agent_profiles p JOIN voice_agent_versions v ON v.id = p.active_version_id
          WHERE p.id = :id AND v.status = 'published'`, { replacements: { id: profileId }, type: QueryTypes.SELECT });
      if (!r) return null;
      const content = { prompt: r.prompt, first_message: r.first_message, disclosure: r.disclosure, kb_refs: r.kb_refs, tool_permissions: r.tool_permissions, engine: r.engine,
        engine_config: r.engine_config, voice_id: r.voice_id, language: r.language, safety_policy: r.safety_policy, max_call_seconds: r.max_call_seconds };
      return { id: r.id, status: r.status, agentKey: r.agent_key, brandSlug: r.brand_slug, name: r.name, version: r.version, content };
    },
    session: async (v) => {
      const { versionSession } = require('../testlab/versionSession') as typeof import('../testlab/versionSession');
      const { registeredToolsFor } = require('../engines/engineTools') as typeof import('../engines/engineTools');
      const { productionKnowledgeTools } = require('../knowledge/agentKnowledgeTool') as typeof import('../knowledge/agentKnowledgeTool');
      const { productionCustomTools } = require('../customTools/customToolSessions') as typeof import('../customTools/customToolSessions');
      return versionSession(v, 'conversation_relay', registeredToolsFor('conversation_relay'), productionKnowledgeTools, await productionCustomTools(v.id));
    },
    llm: () => {
      const { loadVoiceConfig, engineAModel } = require('../voiceConfig') as typeof import('../voiceConfig');
      const { guardLlm } = require('../ops/providerGuards') as typeof import('../ops/providerGuards');
      const { createClaudeVoiceLlm } = require('../engines/claudeVoiceLlm') as typeof import('../engines/claudeVoiceLlm');
      const { createOpenAiVoiceLlm } = require('../engines/openaiVoiceLlm') as typeof import('../engines/openaiVoiceLlm');
      const c = loadVoiceConfig();
      return guardLlm(c.VOICE_ENGINE_A_PROVIDER === 'openai' ? createOpenAiVoiceLlm(engineAModel(c)) : createClaudeVoiceLlm(engineAModel(c)), c.VOICE_ENGINE_A_PROVIDER);
    },
    extract: (...args) => (require('../../careerPrep/careerPrepLlm') as typeof import('../../careerPrep/careerPrepLlm')).careerPrepChat(...args),
    now: () => new Date(),
  };
  /* eslint-enable @typescript-eslint/no-var-requires */
}
