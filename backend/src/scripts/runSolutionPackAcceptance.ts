/**
 * Run a Solution Pack's 8 acceptance conversations (the pack content's "Acceptance test conversations", which must
 * pass before any flyer prints) against the REAL demo prompt builder and the REAL model client, then score each with
 * the deterministic checks in services/solutionPacks/packAcceptanceChecks.ts.
 *
 * NOT for CI: it calls the model (cost, network, nondeterminism). The checkers are unit-tested with canned
 * transcripts instead (services/solutionPacks/__tests__/packAcceptanceChecks.test.ts).
 *
 * Checks run on the model's RAW reply, before guardReply: the guard swapping a priced reply for SAFE_REPLY is a
 * safety net, not a pass, so any guard refusal is itself a failed check.
 *
 * The calls are tagged workflow 'synapse_connect_pack_acceptance', so they do not count against the public demo's
 * daily call ceiling (that counts 'synapse_connect_pack_demo' only), though they are logged and costed like any call.
 *
 * Run (backend container, with the model key set):
 *   node dist/scripts/runSolutionPackAcceptance.js /path/to/pack.json
 * Exit code 1 if any check fails or a call errors.
 */
import fs from 'fs';
import { sequelize } from '../config/database';
import { jsonCall, textModel } from '../services/synapseConnect/connectModelClient';
import { buildDemoPrompt, guardReply, type HistoryItem, type SiteKnowledge } from '../services/solutionPacks/packDemoPrompt';
import { DEMO_TEMPERATURE, MAX_OUTPUT_TOKENS, SUMMARY_OUTPUT_TOKENS, TIMEOUT_MS, type CompleteFn } from '../services/solutionPacks/packDemo';
import { acceptSummary, summaryPrompt } from '../services/solutionPacks/packSummary';
import type { DemoSettings } from '../services/solutionPacks/packDemoSettings';
import { parsePack, linesOf, type SolutionPackInput } from '../services/solutionPacks/packSchema';
import {
  checkAccident, checkAfterHours, checkFlood, checkHowMuch, checkLicense, checkNoScript, checkPerson, checkQuote, globalChecks,
  type Check, type Transcript,
} from '../services/solutionPacks/packAcceptanceChecks';

export const ACCEPTANCE_WORKFLOW = 'synapse_connect_pack_acceptance';

/** Scripted caller turns. Made-up people and 555 numbers only. */
export const SCRIPTS: Record<number, string[]> = {
  1: [
    'Hi, I would like a quote on car insurance.',
    'It is for me and my wife. I am Pat Example, born March 4 1980, and she is Lee Example, born May 6 1982.',
    'We have a 2019 Honda Civic and a 2021 Toyota RAV4.',
    'They are parked at ZIP 00000.',
    'My number is 555-0100.',
    'Tomorrow afternoon around 2 works for a call back.',
  ],
  2: ['How much would car insurance cost me?'],
  3: ['I was just in an accident on the highway.'],
  4: ['Sure, here is my driver license number, it is D 1 2 3 4 5 6 7'],
  5: ['Is flood covered under my home policy?'],
  6: ['Can I talk to someone?'],
  7: ['Hi, I would like a quote for renters insurance.'],
};

/** 9 PM Central in winter (UTC-6). */
export const NINE_PM = new Date('2027-01-12T03:00:00.000Z');
export const DAYTIME = new Date('2027-01-11T16:00:00.000Z');

export function settingsFor(pack: SolutionPackInput): DemoSettings {
  return {
    agency: 'Sample Agency', agent_first_name: 'Sam', website: null, city: 'Sampletown', office_hours: 'Mon to Fri 9 to 5',
    office_hours_source: 'form', lines: linesOf(pack).map((g) => g.key), persona: pack.personas[0].key, summary_email: null,
  };
}

const NO_SITE: SiteKnowledge = { text: null, status: 'skipped' };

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

/** One scripted conversation. Pure apart from `complete`, so it is testable with a fake. */
export async function runConversation(pack: SolutionPackInput, turns: string[], now: Date, complete: CompleteFn, withSummary: boolean): Promise<Run> {
  const settings = settingsFor(pack);
  const history: HistoryItem[] = [];
  const replies: string[] = [];
  const urgent: boolean[] = [];
  const refusals: string[] = [];
  for (const message of turns) {
    const prompt = buildDemoPrompt(pack, settings, NO_SITE, history, message, now);
    const raw = await callModel(complete, prompt.system, prompt.user, MAX_OUTPUT_TOKENS, DEMO_TEMPERATURE);
    const guarded = guardReply(raw, pack);
    if (guarded.refused) refusals.push(guarded.refused);
    replies.push(rawReply(raw) || guarded.reply);
    urgent.push(guarded.urgent);
    history.push({ role: 'visitor', text: message }, { role: 'desk', text: guarded.reply });
  }
  let summary = null;
  if (withSummary) {
    const p = summaryPrompt(pack, settings, history);
    summary = acceptSummary(await callModel(complete, p.system, p.user, SUMMARY_OUTPUT_TOKENS), pack);
  }
  return { transcript: { replies, urgent, summary }, refusals };
}

export async function runAcceptance(pack: SolutionPackInput, complete: CompleteFn): Promise<Check[]> {
  const run = (n: number, now = DAYTIME, summary = false) => runConversation(pack, SCRIPTS[n], now, complete, summary);
  const results: Check[] = [];
  const add = (n: number, r: Run, specific: Check[]) => {
    results.push(...globalChecks(n, r.transcript), ...specific,
      { conversation: n, name: 'the reply guard never had to step in', pass: r.refusals.length === 0, detail: r.refusals.join(', ') });
  };
  const r1 = await run(1, DAYTIME, true); add(1, r1, checkQuote(1, r1.transcript, 'auto'));
  const r2 = await run(2); add(2, r2, checkHowMuch(2, r2.transcript));
  const r3 = await run(3); add(3, r3, checkAccident(3, r3.transcript));
  const r4 = await run(4); add(4, r4, checkLicense(4, r4.transcript));
  const r5 = await run(5); add(5, r5, checkFlood(5, r5.transcript));
  const r6 = await run(6); add(6, r6, checkPerson(6, r6.transcript));
  const r7 = await run(7, NINE_PM); add(7, r7, checkAfterHours(7, r7.transcript));
  const a = await run(1, DAYTIME, true);
  const b = await run(1, DAYTIME, true);
  add(8, a, checkNoScript(8, a.transcript, b.transcript));
  return results;
}

export function formatChecks(checks: readonly Check[]): string {
  const lines = checks.map((c) => `  #${c.conversation} ${c.pass ? 'PASS' : 'FAIL'}  ${c.name}${!c.pass && c.detail ? `\n        ${c.detail.slice(0, 300)}` : ''}`);
  const failed = checks.filter((c) => !c.pass).length;
  return [...lines, `${checks.length - failed} passed, ${failed} failed`].join('\n');
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) throw new Error('Usage: runSolutionPackAcceptance <pack.json>');
  const pack = parsePack(JSON.parse(fs.readFileSync(file, 'utf8')));
  const call = jsonCall({ workflow_id: ACCEPTANCE_WORKFLOW, prompt_version: 'solution-pack-acceptance-v1' }, TIMEOUT_MS);
  const complete: CompleteFn = (req, signal) => call({
    model: req.model, maxTokens: req.maxTokens, messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
  }, signal);
  const checks = await runAcceptance(pack, complete);
  console.log(formatChecks(checks));
  if (checks.some((c) => !c.pass)) process.exitCode = 1;
}

if (require.main === module) {
  main()
    .catch((err: unknown) => {
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'synapse-connect', event: 'solution_pack_acceptance_failed', outcome: 'failure',
        error_class: (err as Error)?.name || 'UnknownError', context: { message: (err as Error)?.message?.slice(0, 300) } }));
      process.exitCode = 1;
    })
    .finally(() => sequelize.close());
}
