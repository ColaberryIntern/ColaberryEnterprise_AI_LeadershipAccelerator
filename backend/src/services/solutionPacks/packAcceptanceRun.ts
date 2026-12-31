import { textModel } from '../synapseConnect/connectModelClient';
import { buildDemoPrompt, guardReply, type HistoryItem, type SiteKnowledge } from './packDemoPrompt';
import { DEMO_TEMPERATURE, MAX_OUTPUT_TOKENS, SUMMARY_OUTPUT_TOKENS, TIMEOUT_MS, type CompleteFn } from './packDemo';
import { acceptSummary, summaryPrompt } from './packSummary';
import type { DemoSettings } from './packDemoSettings';
import { linesOf, type SolutionPackInput } from './packSchema';
import type { Check, Transcript } from './packAcceptanceChecks';
import { evaluateCheck, evaluatePairCheck } from './packAcceptanceLibrary';
import { specProblemsForPack, SpecValidationError, type AcceptanceSpec, type SpecConversation } from './packAcceptanceSpec';

/**
 * Plays an acceptance spec's conversations through the REAL demo prompt builder, the REAL reply guard and the REAL
 * summary parser, and scores them with the spec's declarative checks. Pure apart from `complete` (the model call), so
 * it runs in tests with a fake model; scripts/runSolutionPackAcceptance.ts gives it the real one.
 *
 * Checks run on the model's RAW reply, before guardReply: the guard swapping a reply for SAFE_REPLY is a safety net,
 * not a pass, so a guard refusal fails 'guard_never_stepped_in' where the spec asks for it.
 *
 * Failure handling: a model call aborts after TIMEOUT_MS; a timeout or a client error propagates and ends the run (the
 * CLI logs it and exits 1). No retry: this is a test harness that a person reruns, and a retry would hide flakiness.
 * A spec this pack cannot run (unknown persona, line or summary line) is refused before any model call.
 */

/** Monday 9 PM Central in winter (UTC-6), and Monday 10 AM Central. */
export const NINE_PM = new Date('2027-01-12T03:00:00.000Z');
export const DAYTIME = new Date('2027-01-11T16:00:00.000Z');

export const clockOf = (clock: SpecConversation['clock']): Date => (clock === 'day' ? DAYTIME : clock === 'after_hours' ? NINE_PM : new Date(clock));

/** The demo settings a conversation runs on: the spec's base settings, then the conversation's overrides. */
export function settingsOf(pack: SolutionPackInput, spec: AcceptanceSpec, c?: SpecConversation): DemoSettings {
  const o = c?.settings ?? {};
  return {
    agency: spec.settings.agency, agent_first_name: spec.settings.agent_first_name, website: null, city: spec.settings.city,
    office_hours: o.office_hours !== undefined ? o.office_hours : spec.settings.office_hours, office_hours_source: 'form',
    lines: o.lines ?? linesOf(pack).map((g) => g.key), persona: o.persona ?? pack.personas[0].key, summary_email: null,
  };
}

const NO_SITE: SiteKnowledge = { text: null, status: 'skipped' };
export const siteOf = (text: string | null | undefined): SiteKnowledge => (text ? { text, status: 'read' } : NO_SITE);

function rawReply(raw: string | null): string {
  try { const j = JSON.parse(raw ?? '') as { reply?: unknown }; return typeof j.reply === 'string' ? j.reply : ''; } catch { return ''; }
}

/** Same sampling as the live demo: replies at DEMO_TEMPERATURE, the summary at the client default. */
async function callModel(complete: CompleteFn, system: string, user: string, maxTokens: number, temperature?: number): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await complete({ model: textModel(), system, user, maxTokens, ...(temperature !== undefined ? { temperature } : {}) }, controller.signal);
  } finally { clearTimeout(timer); }
}

export interface Run { transcript: Transcript; refusals: string[] }
export interface ConversationSetup { settings: DemoSettings; site: SiteKnowledge; now: Date; withSummary: boolean }

/** One scripted conversation. */
export async function runConversation(pack: SolutionPackInput, turns: readonly string[], setup: ConversationSetup, complete: CompleteFn): Promise<Run> {
  const { settings, site, now } = setup;
  const history: HistoryItem[] = [];
  const replies: string[] = [];
  const urgent: boolean[] = [];
  const refusals: string[] = [];
  for (const message of turns) {
    const prompt = buildDemoPrompt(pack, settings, site, history, message, now);
    const raw = await callModel(complete, prompt.system, prompt.user, MAX_OUTPUT_TOKENS, DEMO_TEMPERATURE);
    const guarded = guardReply(raw, pack, site.text);
    if (guarded.refused) refusals.push(guarded.refused);
    replies.push(rawReply(raw) || guarded.reply);
    urgent.push(guarded.urgent);
    history.push({ role: 'visitor', text: message }, { role: 'desk', text: guarded.reply });
  }
  let summary = null;
  if (setup.withSummary) {
    const p = summaryPrompt(pack, settings, history);
    summary = acceptSummary(await callModel(complete, p.system, p.user, SUMMARY_OUTPUT_TOKENS), pack);
  }
  return { transcript: { replies, urgent, summary }, refusals };
}

const setupOf = (pack: SolutionPackInput, spec: AcceptanceSpec, c: SpecConversation): ConversationSetup => ({
  settings: settingsOf(pack, spec, c), site: siteOf(c.site_text), now: clockOf(c.clock), withSummary: c.summary,
});

/** Every conversation in spec order, then the no-script pair; global checks first, then the conversation's, then final. */
export async function runSpec(pack: SolutionPackInput, spec: AcceptanceSpec, complete: CompleteFn): Promise<Check[]> {
  const problems = specProblemsForPack(spec, pack);
  if (problems.length) throw new SpecValidationError(problems);
  const results: Check[] = [];
  const score = (n: number, c: SpecConversation, r: Run, own: Check[]) => {
    const ctx = { conversation: n, transcript: r.transcript, refusals: r.refusals, siteText: c.site_text ?? null };
    results.push(...spec.global_checks.map((k) => evaluateCheck(k, ctx)), ...own, ...spec.final_checks.map((k) => evaluateCheck(k, ctx)));
  };
  for (const c of spec.conversations) {
    const r = await runConversation(pack, c.turns, setupOf(pack, spec, c), complete);
    const ctx = { conversation: c.id, transcript: r.transcript, refusals: r.refusals, siteText: c.site_text ?? null };
    score(c.id, c, r, c.checks.map((k) => evaluateCheck(k, ctx)));
  }
  const ns = spec.no_script;
  const target = ns && spec.conversations.find((c) => c.id === ns.conversation);
  if (ns && target) {
    const a = await runConversation(pack, target.turns, setupOf(pack, spec, target), complete);
    const b = await runConversation(pack, target.turns, setupOf(pack, spec, target), complete);
    score(ns.id, target, a, ns.checks.map((k) => evaluatePairCheck(k, ns.id, a.transcript, b.transcript)));
  }
  return results;
}
