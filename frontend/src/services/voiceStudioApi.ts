import api from '../utils/api';

/**
 * voiceStudioApi: the Voice Studio console's calls (VS3.3). Every route is under
 * /api/admin/voice-studio and does not exist (404) unless VOICE_STUDIO_UI_ENABLED is on.
 * Shapes mirror backend/src/services/voice/studio/overviewMetrics.ts and
 * backend/src/services/voice/profiles/profileTypes.ts / versionContent.ts.
 */

export type Provenance = 'observed' | 'estimated' | 'simulated';
export type OverviewMode = 'live' | 'test';

export interface Kpi {
  key: string;
  label: string;
  /** null means there is no data for this KPI. It is never shown as 0. */
  value: number | null;
  unit: 'count' | 'percent' | 'ms' | 'usd_per_min';
  provenance: Provenance;
  denominator?: { label: string; value: number };
}

export interface Overview {
  window: { days: number; mode: OverviewMode };
  kpis: Kpi[];
  byEngine: Array<{ engine: string; attempted: number; completed: number; successPercent: number | null }>;
  safety: { studioEnabled: boolean; testEnabled: boolean; gatewayLegacyEnabled: boolean; engineDefault: string };
  migration: { legacy: number; shadow: number; test: number; canary: number; live: number; disabled: number; total: number };
}

export type VersionStatus = 'draft' | 'approved' | 'published' | 'retired';

export interface VersionContent {
  prompt: string;
  first_message: string | null;
  disclosure: string;
  kb_refs: string[];
  tool_permissions: string[];
  engine: 'conversation_relay' | 'openai_realtime';
  /** variables (AB3.3): per-call variables with defaults; {name} in the prompt or first message. */
  engine_config: { promptShell?: boolean; voice?: string; variables?: Array<{ name: string; default: string }> };
  voice_id: string | null;
  language: string;
  safety_policy: { bookingRequiresHumanApproval: true; maxToolCallsPerCall: number };
  max_call_seconds: number;
}

export interface AgentVersion extends VersionContent {
  id: string;
  profile_id: string;
  version: number;
  content_hash: string;
  author: string;
  approved_by: string | null;
  approved_at: string | null;
  status: VersionStatus;
  created_at: string;
}

export interface AgentCard {
  profile: { id: string; name: string; brand_slug: string; agent_key: string; direction: string; status: string; active_version_id: string | null; updated_at: string };
  versions: { total: number; drafts: number; approved: number };
  active: { id: string; version: number; engine: string; language: string; content_hash: string; approved_by: string | null; approved_at: string | null } | null;
}

export type ValidateResult =
  | { valid: false; issues: string[] }
  | { valid: true; hash: string; preview: { ok: true; system: string; greeting: string } | { ok: false; reason: string };
      tools: { allowed: string[]; denied: Array<{ name: string; reason: string }> } };

export async function getOverview(days: number, mode: OverviewMode): Promise<Overview> {
  const { data } = await api.get<Overview>('/api/admin/voice-studio/overview', { params: { days, mode } });
  return data;
}

export async function listAgents(): Promise<AgentCard[]> {
  const { data } = await api.get<{ agents: AgentCard[] }>('/api/admin/voice-studio/agents');
  return data.agents;
}

export async function listVersions(profileId: string): Promise<AgentVersion[]> {
  const { data } = await api.get<{ versions: AgentVersion[] }>(`/api/admin/voice-studio/agents/${encodeURIComponent(profileId)}/versions`);
  return data.versions;
}

export async function validateContent(profileId: string, content: VersionContent, samplePrompt?: string): Promise<ValidateResult> {
  const { data } = await api.post<ValidateResult>(`/api/admin/voice-studio/agents/${encodeURIComponent(profileId)}/validate`, { content, samplePrompt });
  return data;
}

export async function saveDraft(profileId: string, content: VersionContent): Promise<{ version: AgentVersion; created: boolean }> {
  const { data } = await api.post<{ version: AgentVersion; created: boolean }>(`/api/admin/voice-studio/agents/${encodeURIComponent(profileId)}/versions`, { content });
  return data;
}

/** AB1.1: a new agent and its first draft. A full admin only; the same key for a different agent is a 409. */
export interface NewAgent { name: string; agentKey: string; brandSlug?: string; direction: 'outbound' | 'inbound' | 'both'; prompt: string; firstMessage?: string; engine?: 'conversation_relay' | 'openai_realtime' }
/** 201 = created with its first draft; 200 = this exact agent already exists and nothing was written (no version). */
export async function createAgent(body: NewAgent): Promise<{ profile: AgentCard['profile']; version?: AgentVersion; created: boolean }> {
  const { data } = await api.post<{ profile: AgentCard['profile']; version?: AgentVersion; created: boolean }>('/api/admin/voice-studio/agents', body);
  return data;
}

/** AB1.4: a new agent whose first draft copies the source agent's current version (published, else newest not retired). */
export async function cloneAgent(sourceProfileId: string, body: { name: string; agentKey: string }): Promise<{ profile: AgentCard['profile']; version?: AgentVersion; created: boolean }> {
  const { data } = await api.post<{ profile: AgentCard['profile']; version?: AgentVersion; created: boolean }>(`/api/admin/voice-studio/agents/${encodeURIComponent(sourceProfileId)}/clone`, body);
  return data;
}

export type LifecycleAction = 'approve' | 'publish' | 'retire';

export async function changeStatus(versionId: string, action: LifecycleAction): Promise<AgentVersion> {
  const { data } = await api.post<{ version: AgentVersion }>(`/api/admin/voice-studio/versions/${encodeURIComponent(versionId)}/${action}`);
  return data.version;
}

/** HTTP status of a failed call, or null when the request never got a response. */
export function statusOf(err: unknown): number | null {
  const s = (err as { response?: { status?: unknown } })?.response?.status;
  return typeof s === 'number' ? s : null;
}

/** A plain-English message for a failed console call. */
export function studioErrorMessage(err: unknown, fallback: string): string {
  const status = statusOf(err);
  if (status === 403) return 'This needs an approver role. Ask an owner or a full admin to approve or publish.';
  if (status === 404) return 'The Voice Studio console is switched off on this server.';
  if ((err as { response?: { data?: { error?: unknown } } })?.response?.data?.error === 'EntryTitleTaken') {
    return 'This source already has an active answer with that title. Edit that answer instead.';
  }
  const msg = (err as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return typeof msg === 'string' && msg ? msg : fallback;
}

/* ── Voice Lab and Numbers & Routing (VS3.4) ─────────────────────────────────── */

export interface CatalogVoice { engine: 'openai_realtime' | 'conversation_relay'; id: string; label: string; recommended: boolean; preview: 'tts_approximation' | 'test_call_only'; source: string }

export interface AbTrial {
  trialId: string;
  text: string;
  scored: boolean;
  preferred?: 'X' | 'Y' | 'tie';
  /** Present only after scoring: which voice each label was. */
  reveal?: { X: string; Y: string };
}

export interface NumberRow {
  id: string; provider: string; provider_number_id: string; number_ref: string; ownership: string; status: string; capabilities: Record<string, unknown>; routing_policy: Record<string, unknown>;
  brand_slug: string | null; verified_caller_id: boolean;
  /** AB2.2: a Test Lab line (the only kind the console may change), and the agent its inbound calls speak. */
  test_line?: boolean; assigned_profile_id?: string | null; assigned_agent?: string | null;
}

/** AB2.2: register a number we already own (by its Twilio SID) as a Test Lab line. Returns its last 4 digits only. */
export async function registerNumber(sid: string, ref: string): Promise<{ number: { id: string; numberRef: string; last4: string }; created: boolean }> {
  const { data } = await api.post('/api/admin/voice-studio/numbers/register', { sid, ref });
  return data;
}

/** AB2.2: the agent an inbound call to this line speaks (its published version); null clears it. */
export async function assignNumber(numberId: string, profileId: string | null): Promise<void> {
  await api.post(`/api/admin/voice-studio/numbers/${encodeURIComponent(numberId)}/assign`, { profileId });
}

/** AB2.2: inbound answering on or off. On needs the typed phrase the server names ("ANSWER CALLS TO <reference>"). */
export async function setNumberInbound(numberId: string, on: boolean, confirm?: string, keep?: { hours?: string; fallback?: string }): Promise<void> {
  await api.post(`/api/admin/voice-studio/numbers/${encodeURIComponent(numberId)}/inbound`, { on, ...(confirm ? { confirm } : {}), ...(keep?.hours ? { hours: keep.hours } : {}), ...(keep?.fallback ? { fallback: keep.fallback } : {}) });
}
export interface RouteRow { id: string; path_key: string; call_type: string; brand_slug: string; engine: string; mode: string; canary_percent: number; version_id: string | null; fallback: { kind?: string; ref?: string; audience?: string[]; legacyFallback?: boolean }; approved_by: string | null; approved_at: string | null; calls_7d: number }

export interface RouteChange {
  pathKey: string; callType: string; brandSlug: string; mode: string; canaryPercent: number; versionId: string | null;
  fallback: { kind: string; ref?: string; audience?: string[]; legacyFallback?: boolean }; confirm?: string;
}
export type RouteValidation =
  | { ok: false; issues: string[] }
  | { ok: true; validationToken: string; impact: { callsLast7Days: number; currentMode: string | null; movesRealCallers: boolean; summary: string } };

export async function getCatalog(): Promise<CatalogVoice[]> {
  const { data } = await api.get<{ voices: CatalogVoice[] }>('/api/admin/voice-studio/lab/catalog');
  return data.voices;
}

async function audioUrl(url: string, body?: unknown): Promise<string> {
  const res = body === undefined ? await api.get<Blob>(url, { responseType: 'blob' }) : await api.post<Blob>(url, body, { responseType: 'blob' });
  return URL.createObjectURL(res.data);
}

export const previewVoice = (voice: string, text: string): Promise<string> => audioUrl('/api/admin/voice-studio/lab/preview', { voice, text });

export async function createTrial(voiceA: string, voiceB: string, text: string): Promise<AbTrial> {
  const { data } = await api.post<AbTrial>('/api/admin/voice-studio/lab/ab', { voiceA, voiceB, text });
  return data;
}

export const trialClip = (trialId: string, label: 'X' | 'Y'): Promise<string> => audioUrl(`/api/admin/voice-studio/lab/ab/${encodeURIComponent(trialId)}/clip/${label}`);

export async function scoreTrial(trialId: string, preferred: 'X' | 'Y' | 'tie'): Promise<AbTrial> {
  const { data } = await api.post<AbTrial>(`/api/admin/voice-studio/lab/ab/${encodeURIComponent(trialId)}/score`, { preferred });
  return data;
}

export async function listNumbers(): Promise<NumberRow[]> {
  const { data } = await api.get<{ numbers: NumberRow[] }>('/api/admin/voice-studio/numbers');
  return data.numbers;
}

export async function listRoutes(): Promise<RouteRow[]> {
  const { data } = await api.get<{ routes: RouteRow[] }>('/api/admin/voice-studio/routes');
  return data.routes;
}

export async function validateRoute(routeId: string | null, change: RouteChange): Promise<RouteValidation> {
  const { data } = await api.post<RouteValidation>('/api/admin/voice-studio/routes/validate', { routeId, change });
  return data;
}

export async function applyRoute(routeId: string | null, change: RouteChange, validationToken: string): Promise<void> {
  await api.post('/api/admin/voice-studio/routes/apply', { routeId, change, validationToken });
}

/** The Test Lab's published spend ceiling per test run, shown before a live test. */
export const TEST_RUN_ESTIMATE_USD = 1.04;

/** AB1.3: with a versionId the call speaks that agent version (its own engine); without, the frozen test profile. */
export async function startTestCall(runId: string, engine: 'conversation_relay' | 'openai_realtime', versionId?: string): Promise<{ callId?: string; error?: string }> {
  const { data } = await api.post('/api/admin/voice-studio/tests', { runId, destinationId: 'test-allowed', engine, script: 'smoke', confirm: true, ...(versionId ? { versionId } : {}) });
  return data as { callId?: string; error?: string };
}

export async function stopTestCall(callId: string): Promise<void> {
  await api.post(`/api/admin/voice-studio/tests/${encodeURIComponent(callId)}/stop`);
}

/** AB3.4: a browser test call: same limits as a phone test; the token lives 5 minutes and the ref connects once. */
export interface BrowserTestStart { callId: string; attempt: number; maxSeconds: number; token: string; tokenExpiresAt: string; ref: string }

export async function startBrowserTest(runId: string, engine: 'conversation_relay' | 'openai_realtime', versionId: string): Promise<BrowserTestStart> {
  const { data } = await api.post('/api/admin/voice-studio/browser-tests', { runId, engine, versionId, confirm: true });
  return data as BrowserTestStart;
}

/** The browser never connected (microphone refused, page closed): free the test slot. */
export async function cancelBrowserTest(callId: string): Promise<void> {
  await api.post(`/api/admin/voice-studio/browser-tests/${encodeURIComponent(callId)}/cancel`);
}

/* -- Knowledge base (AB3.2) ---------------------------------------------------- */

/** read_by: agents whose LIVE version lists this source; only they can look it up on a call. */
export interface KnowledgeSource { source_key: string; name: string; brand_slug: string; entries: number; read_by?: Array<{ id?: string; name: string; version: number }> }
export interface KnowledgeEntry { id: string; source_key: string; title: string; content: string; status: 'active' | 'retired'; updated_at: string }
const KB = '/api/admin/voice-studio/knowledge/sources';
export async function listKnowledgeSources(): Promise<KnowledgeSource[]> { return (await api.get<{ sources: KnowledgeSource[] }>(KB)).data.sources; }
export async function createKnowledgeSource(key: string, name: string): Promise<{ created: boolean }> { return (await api.post(KB, { key, name })).data; }
export async function listKnowledgeEntries(key: string): Promise<KnowledgeEntry[]> { return (await api.get<{ entries: KnowledgeEntry[] }>(`${KB}/${encodeURIComponent(key)}/entries`)).data.entries; }
export async function addKnowledgeEntry(key: string, title: string, content: string): Promise<void> { await api.post(`${KB}/${encodeURIComponent(key)}/entries`, { title, content }); }
export async function changeKnowledgeEntry(key: string, id: string, change: { title?: string; content?: string; status?: 'active' | 'retired' }): Promise<void> {
  await api.post(`${KB}/${encodeURIComponent(key)}/entries/${encodeURIComponent(id)}`, change);
}

/** Website import: a run that reads a site into DRAFT answers; nothing reaches a call until applied. */
/* -- Practice chat: text with an agent's published version (nothing acts, nothing is stored) ---------- */
export interface PracticeLine { role: 'caller' | 'agent'; text: string }
export interface PracticeToolUse { tool: string; question: string | null; ran: boolean; result: string }
export interface PracticeReply { ok: boolean; reply: string; errorClass?: string; tools: PracticeToolUse[]; blockedPrices?: number; agent: string; version: number; greeting: string }
export async function practiceTurn(profileId: string, lines: PracticeLine[]): Promise<PracticeReply> {
  return (await api.post<PracticeReply>(`/api/admin/voice-studio/agents/${encodeURIComponent(profileId)}/practice`, { lines })).data;
}
export async function finishPractice(profileId: string, lines: PracticeLine[]): Promise<{ email: { to: string; subject: string; text: string } | null; sent: false }> {
  return (await api.post(`/api/admin/voice-studio/agents/${encodeURIComponent(profileId)}/practice/finish`, { lines })).data;
}

/** What the agent's knowledge lookup finds in this source for a caller's question (the same search a call runs). */
export async function tryKnowledgeQuestion(key: string, q: string): Promise<Array<{ id: string; title: string; content: string }>> {
  return (await api.get<{ matches: Array<{ id: string; title: string; content: string }> }>(`${KB}/${encodeURIComponent(key)}/try`, { params: { q } })).data.matches;
}
/** flags: why to read this draft before approving it (a number not on its page, a dropped "up to"). */
export interface ImportDraft { id: string; title: string; content: string; url: string; state: 'new' | 'changed' | 'same'; entryId: string | null; applied: boolean; flags?: string[] }
export interface KnowledgeImport {
  id: string; url: string; state: 'running' | 'ready' | 'failed'; errorClass: string | null;
  pages: Array<{ url: string; title: string }>; failedPages: number; dropped: number; drafts: ImportDraft[]; createdAt: string;
}
export async function startKnowledgeImport(key: string, url: string): Promise<{ importId: string; started: boolean }> {
  return (await api.post(`${KB}/${encodeURIComponent(key)}/imports`, { url })).data;
}
export async function latestKnowledgeImport(key: string): Promise<KnowledgeImport | null> {
  return (await api.get<{ import: KnowledgeImport | null }>(`${KB}/${encodeURIComponent(key)}/imports/latest`)).data.import;
}
export async function applyKnowledgeImport(key: string, importId: string, draftIds: string[]): Promise<{ added: number; changed: number; unchanged: number }> {
  return (await api.post(`${KB}/${encodeURIComponent(key)}/imports/${encodeURIComponent(importId)}/apply`, { draftIds })).data;
}

/* -- Custom tools (AB3.1) ---------------------------------------------------- */

export interface CustomToolRow { id: string; name: string; description: string; endpoint_url: string; timeout_ms: number; mode: 'read_only' | 'approval_required'; status: 'active' | 'disabled' }
export interface NewCustomTool {
  name: string; description: string; endpointUrl: string; timeoutMs: number; mode: 'read_only' | 'approval_required';
  inputSchema: { type: 'object'; properties: Record<string, { type: 'string' | 'number' | 'integer' | 'boolean'; description?: string }>; required?: string[] };
}
const TOOLS = (profileId: string) => `/api/admin/voice-studio/agents/${encodeURIComponent(profileId)}/tools`;
export async function listCustomTools(profileId: string): Promise<{ tools: CustomToolRow[]; allowlistSet: boolean }> { return (await api.get(TOOLS(profileId))).data; }
/** Returns the signing secret ONCE; it cannot be shown again. */
export async function createCustomTool(profileId: string, t: NewCustomTool): Promise<{ id: string; signingSecret: string }> { return (await api.post(TOOLS(profileId), t)).data; }
export async function setCustomToolStatus(profileId: string, id: string, status: 'active' | 'disabled'): Promise<void> { await api.post(`${TOOLS(profileId)}/${encodeURIComponent(id)}`, { status }); }

/* -- Post-call webhooks (AB3.3) ----------------------------------------------- */

export interface HookRow { id: string; endpoint_url: string; include_transcript: boolean; status: 'active' | 'disabled' }
export interface DeliveryRow { id: string; call_id: string; endpoint_url: string; status: 'pending' | 'delivered' | 'dead'; attempts: number; last_error_class: string | null; next_attempt_at: string; delivered_at: string | null }
const HOOKS = (profileId: string) => `/api/admin/voice-studio/agents/${encodeURIComponent(profileId)}`;
export async function listHooks(profileId: string): Promise<{ hooks: HookRow[]; deliveries: DeliveryRow[]; allowlistSet: boolean }> { return (await api.get(`${HOOKS(profileId)}/hooks`)).data; }
/** Returns the signing secret ONCE. */
export async function createHook(profileId: string, endpointUrl: string, includeTranscript: boolean): Promise<{ id: string; signingSecret: string }> { return (await api.post(`${HOOKS(profileId)}/hooks`, { endpointUrl, includeTranscript })).data; }
export async function setHookStatus(profileId: string, id: string, status: 'active' | 'disabled'): Promise<void> { await api.post(`${HOOKS(profileId)}/hooks/${encodeURIComponent(id)}`, { status }); }
export async function requeueDelivery(profileId: string, id: string): Promise<void> { await api.post(`${HOOKS(profileId)}/deliveries/${encodeURIComponent(id)}/requeue`); }

/* -- Call Explorer, Trust Center, Quality, Costs (VS3.5) ------------------------ */

export interface CallRow { id: string; engine: string; direction: string; state: string; purpose: string; test_mode: boolean; human_answered: boolean; duration_seconds: number | null; cost_usd: string | null; error_class: string | null; created_at: string }
export interface TimelineEntry { at: string; actorType: 'human' | 'ai' | 'deterministic_service' | 'carrier'; actor: string; action: string; verdict: 'allowed' | 'denied' | 'approval_required' | 'observed'; detail: string; sourceId: string }
export interface CallDetail {
  call: CallRow & { provider_call_id_masked: string | null; consent_ref: string | null };
  turns: Array<{ turn_index: number; speaker: string; first_audio_latency_ms: number | null; interrupted: boolean }>;
  usage: Array<{ provider: string; unit: string; quantity: string; unit_price_usd: string | null; measured: boolean }>;
  reconciliation: { logged: boolean; logStatus: string | null; transcriptState: string | null };
  timeline: TimelineEntry[];
  /** AB2.3: each tool run (no arguments or results). Absent from servers older than AB2.3. */
  tools?: Array<{ tool_name: string; auth_decision: string; status: string; started_at: string; ended_at: string | null }>;
}

/** AB2.3: in-progress calls on our engines. */
export interface LiveCall { id: string; engine: string; direction: string; state: string; purpose: string; test_mode: boolean; created_at: string; answered_at: string | null }
export async function listLiveCalls(): Promise<LiveCall[]> {
  const { data } = await api.get<{ calls: LiveCall[] }>('/api/admin/voice-studio/live-calls');
  return data.calls;
}
/** AB2.3: a call's transcript, redacted. Full admins only; the server logs every view before answering. */
export async function getTranscript(callId: string): Promise<{ available: true; text: string } | { available: false; reason: string }> {
  const { data } = await api.get(`/api/admin/voice-studio/calls/${encodeURIComponent(callId)}/transcript`);
  return data;
}
/** AB2.3: end a live call on our engines through the carrier (full admins; audited). */
export async function hangUpCall(callId: string): Promise<void> {
  await api.post(`/api/admin/voice-studio/calls/${encodeURIComponent(callId)}/hangup`);
}
export interface CallFilters { days: number; engine?: string; state?: string; test?: 'true' | 'false' }
export interface Quality { passMark: number; rubric: Array<{ key: string; weight: number; critical: boolean }>; runs: Array<{ id: string; engine: string; scenario_set: string; environment: string; verdict: string; evidence_ref: string | null; created_at: string }> }
export interface Costs {
  days: number;
  byProvider: Array<{ provider: string; measured: boolean; usd: string | null; rows: number; unpriced: number }>;
  activeCalls: number;
  reservations: Array<{ status: string; n: number }>;
  deadLetters: Array<{ id: string; state: string; error_class: string | null; created_at: string }>;
  caps: { testAttemptsPerRun: number; testMaxSeconds: number; testBudgetUsd: number };
}

export async function listCalls(f: CallFilters): Promise<CallRow[]> {
  const { data } = await api.get<{ calls: CallRow[] }>('/api/admin/voice-studio/calls', { params: f });
  return data.calls;
}
export async function getCall(id: string): Promise<CallDetail> {
  const { data } = await api.get<CallDetail>(`/api/admin/voice-studio/calls/${encodeURIComponent(id)}`);
  return data;
}
export async function exportTimeline(id: string): Promise<string> {
  const { data } = await api.get<Blob>(`/api/admin/voice-studio/calls/${encodeURIComponent(id)}/timeline.csv`, { responseType: 'blob' });
  return URL.createObjectURL(data);
}
export async function getQuality(): Promise<Quality> {
  const { data } = await api.get<Quality>('/api/admin/voice-studio/quality');
  return data;
}
export async function getCosts(days: number): Promise<Costs> {
  const { data } = await api.get<Costs>('/api/admin/voice-studio/costs', { params: { days } });
  return data;
}
