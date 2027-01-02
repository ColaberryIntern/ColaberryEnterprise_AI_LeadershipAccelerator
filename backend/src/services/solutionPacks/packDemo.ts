import { reserveFor } from '../weeklyLive/modelPrices';
import { classifyError } from '../../utils/errorClassifier';
import { logConnect } from '../synapseConnect/connectLog';
import { jsonCall, textModel } from '../synapseConnect/connectModelClient';
import { dailyCapUsd, spentTodayUsd } from '../synapseConnect/connectSpend';
import { getSession, type SessionDeps } from '../synapseConnect/connectSessionService';
import { buildDemoPrompt, guardReply, MAX_TURNS, redactRestricted, type HistoryItem, type SiteKnowledge } from './packDemoPrompt';
import { DEMO_SETTINGS, type DemoSettings } from './packDemoSettings';
import { acceptSummary, summaryPrompt, type DemoSummary } from './packSummary';
import type { SolutionPackRow } from './packSchema';
import { extractHours, readSite, siteKeyOf, type FetchPage } from './siteKnowledge';
import { fetchCompanyPage } from '../enterpriseIntake/companySiteFetch';
import {
  SEQ_STARTED, SEQ_SUMMARY, seqForTurn, sequelizeDemoStore, sequelizeKnowledgeStore, type DemoStore, type KnowledgeStore,
} from './packDemoStore';

/**
 * The try-it demo (SP1.2): start (settings + the visitor's website), one turn, and the summary.
 *
 * Model wiring is the Connect wiring, exactly: connectModelClient.jsonCall (the instrumented OpenAI client, JSON reply,
 * no client retries), the repo text model (AI_MODEL, else gpt-4o-mini), and the shared Synapse Connect
 * daily dollar cap (connectSpend; this workflow id starts with synapse_connect). No new provider, no new dependency.
 *
 * Caps, every one failing CLOSED with a friendly message:
 *  - the session must exist and have started a demo (no_session / not_started);
 *  - the daily model-call ceiling (PACK_DEMO_DAILY_CALLS, default 300) and the dollar cap; a count or spend that cannot
 *    be read counts as reached (ceiling);
 *  - MAX_TURNS a session, claimed atomically (turns_used);
 *  - the model call aborts after TIMEOUT_MS; a timeout or an error is `unavailable` with its error_class logged. No
 *    retry: the visitor can send again, and a retry would spend twice against the ceiling.
 *  - site reads: reused from any demo of the same site in the last 24 h; at most PACK_SITE_READS_PER_DAY fresh reads a
 *    day (skipped past it); the per-IP limit is on the route. A site that cannot be read leaves the demo working on
 *    the form alone, and the prompt says the site could not be read.
 * Each start purges demos older than 30 days (lazy retention, no cron); the admin page has "purge now".
 *
 * Temperature: a demo REPLY samples at DEMO_TEMPERATURE (0.7), so it never says the same thing every time ("we don't do
 * scripts"). The hard rules are held by the prompt, guardReply and the acceptance checker, never by temperature. The
 * SUMMARY stays at the client default (0): the same conversation should yield the same fields.
 */
export const DEMO_TEMPERATURE = 0.7;
export const WORKFLOW_ID = 'synapse_connect_pack_demo';
export const PROMPT_VERSION = 'solution-pack-demo-v2';
export const TIMEOUT_MS = 10_000;
export const MAX_OUTPUT_TOKENS = 350;
export const SUMMARY_OUTPUT_TOKENS = 700;
/** Template, rules, intake, 12 FAQs, 12k characters of site text and a full history: about 8,000 tokens. */
export const MAX_INPUT_TOKENS = 9000;
export const DEFAULT_DAILY_CALLS = 300;
export const DEFAULT_SITE_READS_PER_DAY = 200;

export const MESSAGES = {
  ceiling: 'The demo has had a busy day and is resting until tomorrow. Leave your details below and we will show you live.',
  turnsUsed: 'That is the end of this demo. Want to see it on your own phone line? Leave your details below.',
  unavailable: 'The demo did not answer in time. Try sending that again in a moment.',
  noSummary: 'The summary did not come through. Try again in a moment.',
} as const;

const positiveInt = (raw: string | undefined, fallback: number): number => {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};
export const dailyCallCeiling = (raw: string | undefined = process.env.PACK_DEMO_DAILY_CALLS): number => positiveInt(raw, DEFAULT_DAILY_CALLS);
export const siteReadsPerDay = (raw: string | undefined = process.env.PACK_SITE_READS_PER_DAY): number => positiveInt(raw, DEFAULT_SITE_READS_PER_DAY);

export type CompleteFn = (request: { model: string; system: string; user: string; maxTokens: number; temperature?: number }, signal: AbortSignal) => Promise<string | null>;

export interface DemoDeps {
  store: DemoStore;
  knowledge: KnowledgeStore;
  sessions: SessionDeps;
  complete: CompleteFn;
  fetchPage: FetchPage;
  spentToday: (reserveUsd: number) => Promise<number>;
  capUsd: number;
  dailyCalls: number;
  siteReadsPerDay: number;
  model: string;
  timeoutMs: number;
  now: () => Date;
  nonce?: () => string;
}

export function modelComplete(): CompleteFn {
  const call = jsonCall({ workflow_id: WORKFLOW_ID, prompt_version: PROMPT_VERSION }, TIMEOUT_MS);
  return (req, signal) => call({
    model: req.model, maxTokens: req.maxTokens, messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
  }, signal);
}

export function defaultDemoDeps(sessions: SessionDeps): DemoDeps {
  return {
    store: sequelizeDemoStore, knowledge: sequelizeKnowledgeStore, sessions, complete: modelComplete(), fetchPage: fetchCompanyPage,
    spentToday: (reserve) => spentTodayUsd(reserve), capUsd: dailyCapUsd(), dailyCalls: dailyCallCeiling(), siteReadsPerDay: siteReadsPerDay(),
    model: textModel(), timeoutMs: TIMEOUT_MS, now: () => new Date(),
  };
}

const errClass = (err: unknown): string => (err as { errorClass?: string })?.errorClass || classifyError(err);

/* ---------------- start ---------------- */

export interface SiteOutcome { key: string | null; text: string | null; status: SiteKnowledge['status']; pages: number }

/** The site text for this demo: cached (24 h), skipped (daily cap), read, failed, or none (no website given). */
export async function knowledgeFor(website: string | null, correlationId: string, deps: Pick<DemoDeps, 'knowledge' | 'fetchPage' | 'siteReadsPerDay'>): Promise<SiteOutcome> {
  const key = siteKeyOf(website);
  if (!website) return { key: null, text: null, status: 'none', pages: 0 };
  if (!key) return { key: null, text: null, status: 'failed', pages: 0 };
  const cached = await deps.knowledge.recentSiteText(key);
  if (cached) return { key, text: cached, status: 'cached', pages: 0 };
  if ((await deps.knowledge.siteReadsToday()) >= deps.siteReadsPerDay) {
    logConnect({ level: 'warn', event: 'pack_demo_site_reads_capped', correlationId, outcome: 'partial', errorClass: 'DailyCeilingReached', context: { cap: deps.siteReadsPerDay } });
    return { key, text: null, status: 'skipped', pages: 0 };
  }
  const t0 = Date.now();
  const read = await readSite(website, deps.fetchPage);
  logConnect({ level: read ? 'info' : 'warn', event: 'pack_demo_site_read', correlationId, outcome: read ? 'success' : 'failure', durationMs: Date.now() - t0,
    ...(read ? {} : { errorClass: 'UpstreamUnavailable' }), context: { site: key, pages: read?.pages.length ?? 0, chars: read?.text.length ?? 0 } });
  return read ? { key, text: read.text, status: 'read', pages: read.pages.length } : { key, text: null, status: 'failed', pages: 0 };
}

export type StartResult =
  | { status: 'no_session' }
  | { status: 'ok'; turns_max: number; site_status: SiteKnowledge['status']; office_hours: string | null; office_hours_source: DemoSettings['office_hours_source'] };

/** The demo opens: purge expired demos, read (or reuse) the site, store the settings, record pack_demo_started. */
export async function startDemo(pack: SolutionPackRow, sessionId: string, given: DemoSettings, correlationId: string, deps: DemoDeps): Promise<StartResult> {
  const session = await getSession(sessionId, deps.sessions);
  if (!session) return { status: 'no_session' };
  try {
    const purged = await deps.knowledge.purgeExpired();
    if (purged > 0) logConnect({ level: 'info', event: 'pack_demo_knowledge_purged', correlationId, outcome: 'success', context: { purged, trigger: 'demo_start' } });
  } catch (err) {
    // Retention is best effort per start: the next start (or the admin button) runs it again. Logged, never silent.
    logConnect({ level: 'warn', event: 'pack_demo_purge_failed', correlationId, outcome: 'failure', errorClass: errClass(err) });
  }
  const site = await knowledgeFor(given.website, correlationId, deps);
  const found = !given.office_hours && site.text ? extractHours(site.text) : null;
  const settings: DemoSettings = found ? { ...given, office_hours: found, office_hours_source: 'site' } : given;
  await deps.knowledge.saveDemo({ session_id: session.id, pack_slug: pack.slug, settings, site_key: site.key, site_text: site.text, site_status: site.status });
  const fresh = await deps.store.recordEvent(session.id, SEQ_STARTED, 'pack_demo_started', pack.slug, correlationId);
  logConnect({ level: 'info', event: 'pack_demo_started', correlationId, outcome: 'success',
    context: { session_id: session.id, pack: pack.slug, first: fresh, site_status: site.status, pages: site.pages, persona: settings.persona } });
  return { status: 'ok', turns_max: MAX_TURNS, site_status: site.status, office_hours: settings.office_hours, office_hours_source: settings.office_hours_source };
}

/* ---------------- shared ---------------- */

async function ceilingReached(deps: DemoDeps, correlationId: string, outputTokens: number): Promise<boolean> {
  const reserve = reserveFor(deps.model, MAX_INPUT_TOKENS, outputTokens);
  try {
    const [calls, spent] = await Promise.all([deps.store.callsToday(WORKFLOW_ID), deps.spentToday(reserve)]);
    if (calls < deps.dailyCalls && spent + reserve <= deps.capUsd) return false;
    logConnect({ level: 'warn', event: 'pack_demo_ceiling_reached', correlationId, outcome: 'partial', errorClass: 'DailyCeilingReached',
      context: { calls, ceiling: deps.dailyCalls, cap_usd: deps.capUsd } });
  } catch (err) {
    logConnect({ level: 'warn', event: 'pack_demo_ceiling_unknown', correlationId, outcome: 'failure', errorClass: errClass(err),
      context: { message: (err as Error)?.message?.slice(0, 200) } });
  }
  return true;
}

class DemoTimeout extends Error {
  constructor(ms: number) { super(`the demo gave no answer within ${ms} ms`); this.name = 'TimeoutError'; }
}

/** One model call under the timeout; throws DemoTimeout or the client's error. */
async function callModel(deps: DemoDeps, prompt: { system: string; user: string }, maxTokens: number, temperature?: number): Promise<string | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new DemoTimeout(deps.timeoutMs)); }, deps.timeoutMs);
  });
  try {
    return await Promise.race([deps.complete({ model: deps.model, ...prompt, maxTokens, ...(temperature !== undefined ? { temperature } : {}) }, controller.signal), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type Loaded = { status: 'no_session' } | { status: 'not_started' } | { status: 'ok'; sessionId: string; settings: DemoSettings; site: SiteKnowledge };

async function loadDemo(sessionId: string, deps: DemoDeps): Promise<Loaded> {
  const session = await getSession(sessionId, deps.sessions);
  if (!session) return { status: 'no_session' };
  const demo = await deps.knowledge.findDemo(session.id);
  const settings = demo ? DEMO_SETTINGS.safeParse(demo.settings) : null;
  if (!demo || !settings?.success) return { status: 'not_started' };
  return { status: 'ok', sessionId: session.id, settings: settings.data, site: { text: demo.site_text, status: demo.site_status } };
}

/* ---------------- turn ---------------- */

export type TurnResult =
  | { status: 'no_session' } | { status: 'not_started' }
  | { status: 'ceiling'; message: string }
  | { status: 'turns_used'; message: string }
  | { status: 'unavailable'; message: string; errorClass: string }
  | { status: 'ok'; reply: string; urgent: boolean; turn: number; turns_left: number; guarded: boolean };

export async function demoTurn(pack: SolutionPackRow, sessionId: string, input: { history: HistoryItem[]; message: string }, correlationId: string, deps: DemoDeps): Promise<TurnResult> {
  const t0 = Date.now();
  const demo = await loadDemo(sessionId, deps);
  if (demo.status !== 'ok') return demo;
  if (await ceilingReached(deps, correlationId, MAX_OUTPUT_TOKENS)) return { status: 'ceiling', message: MESSAGES.ceiling };
  const turn = await deps.store.claimTurn(demo.sessionId, MAX_TURNS);
  if (turn === null) return { status: 'turns_used', message: MESSAGES.turnsUsed };
  const message = redactRestricted(input.message);
  const history = input.history.map((h) => (h.role === 'visitor' ? { ...h, text: redactRestricted(h.text).text } : h));

  let raw: string | null;
  try {
    raw = await callModel(deps, buildDemoPrompt(pack, demo.settings, demo.site, history, message.text, deps.now(), { reference: deps.nonce?.(), conversation: deps.nonce?.() }), MAX_OUTPUT_TOKENS, DEMO_TEMPERATURE);
  } catch (err) {
    const errorClass = err instanceof DemoTimeout ? 'TimeoutError' : errClass(err);
    logConnect({ level: 'error', event: 'pack_demo_model_failed', correlationId, outcome: 'failure', errorClass, durationMs: Date.now() - t0,
      context: { session_id: demo.sessionId, pack: pack.slug, turn } });
    return { status: 'unavailable', message: MESSAGES.unavailable, errorClass };
  }
  const { reply, urgent, refused } = guardReply(raw, pack, demo.site.text);
  if (refused) {
    logConnect({ level: 'warn', event: 'pack_demo_reply_guarded', correlationId, outcome: 'partial', errorClass: 'ContractViolation',
      context: { session_id: demo.sessionId, pack: pack.slug, turn, reason: refused } });
  }
  await deps.store.recordEvent(demo.sessionId, seqForTurn(turn), 'pack_demo_message', pack.slug, correlationId);
  logConnect({ level: 'info', event: 'pack_demo_message', correlationId, outcome: 'success', durationMs: Date.now() - t0,
    context: { session_id: demo.sessionId, pack: pack.slug, turn, guarded: refused !== null, urgent, redacted: message.redacted } });
  return { status: 'ok', reply, urgent, turn, turns_left: Math.max(0, MAX_TURNS - turn), guarded: refused !== null };
}

/* ---------------- summary ---------------- */

export type SummaryResult =
  | { status: 'no_session' } | { status: 'not_started' }
  | { status: 'ceiling'; message: string }
  | { status: 'unavailable'; message: string; errorClass: string }
  | { status: 'ok'; summary: DemoSummary };

export async function demoSummary(pack: SolutionPackRow, sessionId: string, history: HistoryItem[], correlationId: string, deps: DemoDeps): Promise<SummaryResult> {
  const t0 = Date.now();
  const demo = await loadDemo(sessionId, deps);
  if (demo.status !== 'ok') return demo;
  if (await ceilingReached(deps, correlationId, SUMMARY_OUTPUT_TOKENS)) return { status: 'ceiling', message: MESSAGES.ceiling };
  const clean = history.map((h) => (h.role === 'visitor' ? { ...h, text: redactRestricted(h.text).text } : h));
  let summary: DemoSummary | null;
  try {
    summary = acceptSummary(await callModel(deps, summaryPrompt(pack, demo.settings, clean, deps.nonce?.()), SUMMARY_OUTPUT_TOKENS), pack);
  } catch (err) {
    const errorClass = err instanceof DemoTimeout ? 'TimeoutError' : errClass(err);
    logConnect({ level: 'error', event: 'pack_demo_summary_failed', correlationId, outcome: 'failure', errorClass, durationMs: Date.now() - t0, context: { session_id: demo.sessionId, pack: pack.slug } });
    return { status: 'unavailable', message: MESSAGES.noSummary, errorClass };
  }
  if (!summary) {
    logConnect({ level: 'warn', event: 'pack_demo_summary_failed', correlationId, outcome: 'failure', errorClass: 'ContractViolation', durationMs: Date.now() - t0, context: { session_id: demo.sessionId, pack: pack.slug } });
    return { status: 'unavailable', message: MESSAGES.noSummary, errorClass: 'ContractViolation' };
  }
  await deps.store.recordEvent(demo.sessionId, SEQ_SUMMARY, 'pack_demo_summary', pack.slug, correlationId);
  logConnect({ level: 'info', event: 'pack_demo_summary', correlationId, outcome: 'success', durationMs: Date.now() - t0,
    context: { session_id: demo.sessionId, pack: pack.slug, line: summary.line, complete: summary.complete, urgent: summary.urgent } });
  return { status: 'ok', summary };
}
