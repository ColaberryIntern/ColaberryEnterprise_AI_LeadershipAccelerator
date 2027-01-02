import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { getInstrumentedOpenAI } from '../openaiInstrumented';

/**
 * The one wiring every Synapse Connect model call goes through (express answer, card photo, voice contact, research).
 *
 * Each call is: the instrumented client (so ai_events records it under the caller's workflow_id and prompt_version),
 * a JSON reply, temperature 0 unless the caller names one (only the Solution Pack demo does), the caller's own timeout, the caller's abort signal, and NO client retries (every
 * caller already has a deterministic fallback, and a retry would spend twice against the daily cap). The reply text
 * is returned as is (or null when the model sent none); each caller validates it against its own schema.
 *
 * Models: text calls use the repo default model, `AI_MODEL`, else gpt-4o-mini (R0_DESIGN_NOTE section 8). The card
 * photo is the one vision call: `SYNAPSE_CONNECT_VISION_MODEL`, else gpt-4o.
 */

export const DEFAULT_TEXT_MODEL = 'gpt-4o-mini';
export const DEFAULT_VISION_MODEL = 'gpt-4o';

export function textModel(raw: string | undefined = process.env.AI_MODEL): string {
  return raw || DEFAULT_TEXT_MODEL;
}

export function visionModel(raw: string | undefined = process.env.SYNAPSE_CONNECT_VISION_MODEL): string {
  return raw || DEFAULT_VISION_MODEL;
}

export interface ModelTag { workflow_id: string; prompt_version: string }

/** The sampling temperature when a caller names none: every existing Connect call stays deterministic. */
export const DEFAULT_TEMPERATURE = 0;

export type JsonCall = (
  /** temperature is optional and defaults to DEFAULT_TEMPERATURE; only the Solution Pack demo sets one (no scripts). */
  request: { model: string; maxTokens: number; messages: ChatCompletionMessageParam[]; temperature?: number },
  signal: AbortSignal,
) => Promise<string | null>;

/** A text request: one system prompt and one user message. */
export type TextCall = (
  request: { model: string; system: string; user: string; maxTokens: number },
  signal: AbortSignal,
) => Promise<string | null>;

export function jsonCall(tag: ModelTag, timeoutMs: number): JsonCall {
  const client = getInstrumentedOpenAI({ workflow_id: tag.workflow_id, prompt_version: tag.prompt_version });
  return async (req, signal) => {
    const resp = await client.chat.completions.create({
      model: req.model, max_tokens: req.maxTokens, temperature: req.temperature ?? DEFAULT_TEMPERATURE, response_format: { type: 'json_object' },
      messages: req.messages,
    }, { signal, timeout: timeoutMs, maxRetries: 0 });
    return resp.choices[0]?.message?.content ?? null;
  };
}

export function textCall(tag: ModelTag, timeoutMs: number): TextCall {
  const call = jsonCall(tag, timeoutMs);
  return (req, signal) => call({
    model: req.model, maxTokens: req.maxTokens,
    messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
  }, signal);
}
