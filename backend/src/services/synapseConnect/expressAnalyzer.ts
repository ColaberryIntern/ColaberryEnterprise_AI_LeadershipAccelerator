import { untrustedBlock } from '../factory/govUntrustedText';
import { getInstrumentedOpenAI } from '../openaiInstrumented';
import { reserveFor } from '../weeklyLive/modelPrices';
import { classifyError } from '../../utils/errorClassifier';
import { logConnect } from './connectLog';
import { dailyCapUsd, spentTodayUsd } from './connectSpend';
import { EXPRESS_RESULT, type ExpressAnalyzer, type ExpressResult } from './expressContract';
import { GENERAL_ID, listIndustries } from './expressLibrary';
import { MAX_ANSWER_CHARS, matchAnswer } from './expressMatcher';

/**
 * Synapse Express analyzer (SC3.4): one model call that reads the visitor's answer and returns the Synapse Express
 * contract, raced against the deterministic matcher (SC3.2). The model only chooses (an industry id, library keys, the
 * visitor's own quotes); it never returns a number, so every figure still comes from the library and returnModel.
 *
 * The matcher's result is computed first, synchronously, and is the answer whenever the model's is not usable:
 *   - daily cap reached, or today's spend cannot be read (fail closed on cost; M0 decision C6, $10 a day)
 *   - no answer within TIMEOUT_MS (2.5 s); the call is aborted so it stops costing
 *   - the call throws (rate limit, upstream down, auth) or the reply is not JSON or fails EXPRESS_RESULT
 * No retry: the visitor is waiting and the matcher is always there. Every outcome logs one event with the analyzer used
 * (synapse_connect_answer_analyzed), plus synapse_connect_analyzer_fallback (error_class) or
 * synapse_connect_daily_cap_reached when the matcher answered instead.
 *
 * Untrusted text: the answer is fenced with untrustedBlock (a random per-call delimiter it cannot close early). A reply
 * that obeys an injection still has to pass EXPRESS_RESULT, so the output shape cannot change; on top of that, a
 * problem whose quote is not in the answer is dropped (the model cannot put words in the visitor's mouth), and a custom
 * problem carrying a link or markup is dropped.
 */

export const TIMEOUT_MS = 2500;
export const MAX_OUTPUT_TOKENS = 400;
/** Instructions, library index and a 2,000-character answer come to about 2,000 tokens; reserve with headroom. */
export const MAX_INPUT_TOKENS = 3000;
export const WORKFLOW_ID = 'synapse_connect_answer';

export type FallbackReason = 'daily_cap' | 'spend_unknown' | 'timeout' | 'error' | 'invalid_reply' | 'empty_answer';

export interface AnalysisOutcome {
  result: ExpressResult;
  analyzer: ExpressAnalyzer;
  reason: FallbackReason | null;
}

/** The one model call, as a function: production wraps the instrumented client; tests pass a fake. */
export type CompleteFn = (
  request: { model: string; system: string; user: string; maxTokens: number },
  signal: AbortSignal,
) => Promise<string | null>;

export interface AnalyzerDeps {
  complete: CompleteFn;
  spentToday: (reserveUsd: number) => Promise<number>;
  capUsd: number;
  model: string;
  timeoutMs: number;
  nonce?: () => string;
}

function libraryIndex(): string {
  return listIndustries().map((i) => [
    `${i.id} (${i.name}): ${i.keywords.join(', ')}`,
    ...i.opportunities.map((o) => `  - ${o.key}: ${o.title}; ${o.keywords.join(', ')}`),
  ].join('\n')).join('\n');
}

const INSTRUCTIONS = `You read one business owner's answer to "What takes up your team's time?" and map it to a fixed library.
Return only a JSON object with exactly these keys:
{"industry_id": one industry id below or "${GENERAL_ID}" if none fits,
 "size": the team size as they said it (for example "40 people") or null,
 "place": the city or region they named or null,
 "problems": up to 10 items {"opportunity_key": a key from that industry below or null, "quote": their exact words, copied from the answer},
 "custom_problem": a short plain description of a problem no library key covers, or null}
List problems in the order they raised them. Never invent a quote, a number or a key. Library:
`;

export function buildPrompt(answer: string, nonce?: string): { system: string; user: string } {
  const { rule, block } = untrustedBlock(answer.slice(0, MAX_ANSWER_CHARS), nonce);
  return { system: `${INSTRUCTIONS}${libraryIndex()}\n\n${rule}`, user: block };
}

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();
const LINK_OR_MARKUP = /https?:|www\.|<|>/i;

/** Parse and check a model reply; null when it is not usable. Pure. */
export function acceptReply(reply: string | null, answer: string): ExpressResult | null {
  if (!reply) return null;
  let json: unknown;
  try { json = JSON.parse(reply); } catch { return null; }
  const parsed = EXPRESS_RESULT.safeParse(json);
  if (!parsed.success) return null;
  const said = norm(answer.slice(0, MAX_ANSWER_CHARS));
  const r = parsed.data;
  return {
    ...r,
    problems: r.problems.filter((p) => said.includes(norm(p.quote))),
    custom_problem: r.custom_problem && !LINK_OR_MARKUP.test(r.custom_problem) ? r.custom_problem : null,
  };
}

class AnalyzerTimeout extends Error {
  constructor() { super(`analyzer gave no answer within ${TIMEOUT_MS} ms`); this.name = 'TimeoutError'; }
}

export function defaultDeps(): AnalyzerDeps {
  const client = getInstrumentedOpenAI({ workflow_id: WORKFLOW_ID, prompt_version: 'synapse-express-v1' });
  return {
    model: process.env.AI_MODEL || 'gpt-4o-mini',
    capUsd: dailyCapUsd(),
    timeoutMs: TIMEOUT_MS,
    spentToday: (reserve) => spentTodayUsd(reserve),
    complete: async (req, signal) => {
      const resp = await client.chat.completions.create({
        model: req.model, max_tokens: req.maxTokens, temperature: 0, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
      }, { signal, timeout: TIMEOUT_MS, maxRetries: 0 });
      return resp.choices[0]?.message?.content ?? null;
    },
  };
}

export async function analyzeAnswer(answer: string, correlationId: string, deps: AnalyzerDeps = defaultDeps()): Promise<AnalysisOutcome> {
  const t0 = Date.now();
  const matched = matchAnswer(answer);
  const done = (o: AnalysisOutcome, errorClass?: string): AnalysisOutcome => {
    if (o.reason === 'daily_cap') {
      logConnect({ level: 'warn', event: 'synapse_connect_daily_cap_reached', correlationId, outcome: 'partial', context: { cap_usd: deps.capUsd } });
    } else if (o.reason && o.reason !== 'empty_answer') {
      logConnect({ level: 'warn', event: 'synapse_connect_analyzer_fallback', correlationId, outcome: 'partial', errorClass: errorClass ?? o.reason, context: { reason: o.reason } });
    }
    logConnect({ level: 'info', event: 'synapse_connect_answer_analyzed', correlationId, outcome: 'success', durationMs: Date.now() - t0, context: { analyzer: o.analyzer, reason: o.reason } });
    return o;
  };
  const fallback = (reason: FallbackReason, errorClass?: string) => done({ result: matched, analyzer: 'matcher', reason }, errorClass);

  if (!answer.trim()) return fallback('empty_answer');

  const reserve = reserveFor(deps.model, MAX_INPUT_TOKENS, MAX_OUTPUT_TOKENS);
  try {
    const spent = await deps.spentToday(reserve);
    if (spent + reserve > deps.capUsd) return fallback('daily_cap');
  } catch (err) {
    return fallback('spend_unknown', classifyError(err));
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new AnalyzerTimeout()); }, deps.timeoutMs);
  });
  try {
    const { system, user } = buildPrompt(answer, deps.nonce?.());
    const reply = await Promise.race([deps.complete({ model: deps.model, system, user, maxTokens: MAX_OUTPUT_TOKENS }, controller.signal), timeout]);
    const accepted = acceptReply(reply, answer);
    if (!accepted) return fallback('invalid_reply', 'ContractViolation');
    return done({ result: accepted, analyzer: 'model', reason: null });
  } catch (err) {
    if (err instanceof AnalyzerTimeout) return fallback('timeout', 'TimeoutError');
    return fallback('error', classifyError(err));
  } finally {
    if (timer) clearTimeout(timer);
  }
}
