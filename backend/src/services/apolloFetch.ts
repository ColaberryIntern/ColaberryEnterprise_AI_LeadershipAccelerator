// Retrying fetch for Apollo calls, moved out of apolloService.ts (it had passed
// the 500-line ceiling). Behavior unchanged: retries 429/5xx and network errors
// up to 3 times on a 0.5s/1.5s/4s backoff, then emits apollo_request_failed and throws.

import { classifyError } from '../utils/errorClassifier';

const APOLLO_TIMEOUT_MS = 30_000;

// Lazy import (matches alertDeliveryService.ts's convention): avoids pulling
// the full Sequelize/model graph into every apolloService import — some
// callers (e.g. apolloKillSwitch.test.ts) deliberately import this module
// without a DB connection available.
async function emitFailureEvent(params: Parameters<typeof import('./aiEventService').emitAiEvent>[0]): Promise<void> {
  try {
    const { emitAiEvent } = await import('./aiEventService');
    await emitAiEvent(params);
  } catch (err: any) {
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'emit_failure_event_failed',
      outcome: 'failure', error_class: err?.constructor?.name ?? 'Error',
      context: { event_type: params.event_type, message: err?.message },
    }));
  }
}

// ---------------------------------------------------------------------------
// Retry helper for external API calls
// ---------------------------------------------------------------------------

export async function fetchWithRetry(
  url: string,
  options: RequestInit,
  { retries = 3, label = 'Apollo' }: { retries?: number; label?: string } = {},
): Promise<Response> {
  const delays = [500, 1500, 4000]; // exponential-ish backoff
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      // Bounded: a hung Apollo call aborts after 30 s and takes the retry path.
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(APOLLO_TIMEOUT_MS) });
      // Retry on 429 (rate limit) and 5xx (server errors), not on 4xx client errors
      if (response.status === 429 || response.status >= 500) {
        if (attempt < retries) {
          const delay = delays[Math.min(attempt, delays.length - 1)];
          console.warn(`[${label}] HTTP ${response.status} on attempt ${attempt + 1}/${retries + 1}. Retrying in ${delay}ms...`);
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
      }
      return response;
    } catch (err: any) {
      if (attempt < retries) {
        const delay = delays[Math.min(attempt, delays.length - 1)];
        console.warn(`[${label}] Network error on attempt ${attempt + 1}/${retries + 1}: ${err.message}. Retrying in ${delay}ms...`);
        await new Promise(r => setTimeout(r, delay));
      } else {
        emitFailureEvent({
          event_type: 'apollo_request_failed',
          outcome: 'failure',
          external_system: 'apollo',
          error_class: classifyError(err),
          metadata: { label, retries, message: String(err?.message || '').slice(0, 200) },
        });
        throw new Error(`[${label}] Failed after ${retries + 1} attempts: ${err.message}`);
      }
    }
  }
  throw new Error(`[${label}] Unreachable — all retry attempts exhausted`);
}
