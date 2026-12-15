import type { BrowserContext } from 'playwright';
import { classifyError } from '../../../utils/errorClassifier';

/**
 * Close the browser after a kill-switch hold (stop-guard R3), without letting a
 * close failure replace the hold error the caller is about to rethrow.
 *
 * A failed close used to be swallowed silently (`.catch(() => {})`). It is now
 * one JSON warn line with its error class; behaviour is otherwise the same: the
 * caller still rethrows the hold, so the task is held, not failed.
 */
export async function closeContextAfterHold(context: BrowserContext | null | undefined, platform: string): Promise<void> {
  if (!context) return;
  try {
    await context.close();
  } catch (err: unknown) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      service: 'openclaw',
      event: 'openclaw_browser.held_context_close_failed',
      outcome: 'failure',
      error_class: classifyError(err),
      context: { platform },
    }));
  }
}
