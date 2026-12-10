/**
 * POST /api/admin/system/kill-switch: turn the global kill switch on or off, for a clear request only.
 *
 * Mounted in `aiOpsRoutes.ts` after `requireAdmin` and `requireFullAdmin`. The body is judged by
 * `parseKillSwitchRequest`; an unclear one gets a fixed 400 and changes nothing.
 *
 * FAILURE BEHAVIOR
 * - The check does no I/O, so it cannot hang. If it throws anyway, the answer is a fixed 500 and
 *   nothing is changed. Nothing retries; the operator fixes the request and sends it again.
 * - Activation and deactivation behave exactly as before, including their 500 on an error.
 * - The correlation ID is minted here. `req.traceId` is never used, because it echoes the caller's
 *   `x-trace-id` header.
 * - The check's own log lines never include the body, field names or values, the reason, headers
 *   or the admin's details.
 * NOT HANDLED: duplicate JSON keys (only the last value is seen), a clear request sent by mistake,
 * and requests the JSON parser rejects before this handler runs.
 */
import { randomUUID } from 'crypto';
import type { Request, Response } from 'express';
import {
  killSwitchRejection,
  parseKillSwitchRequest,
  unhandledKillSwitchAction,
  type KillSwitchRequest,
} from '../services/killSwitchRequest';
import { deactivateKillSwitch } from '../services/launchSafety';
import { activateKillSwitch, killSwitchResponse } from '../services/killSwitchActivation';
import { classifyError } from '../utils/errorClassifier';

function logCheck(level: 'warn' | 'error', event: string, errorClass: string, correlationId: string): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    service: 'launch-safety',
    level,
    event,
    outcome: 'failure',
    error_class: errorClass,
    correlation_id: correlationId,
  });
  if (level === 'warn') console.warn(line);
  else console.error(line);
}

export async function handleKillSwitchRequest(req: Request, res: Response): Promise<void> {
  const correlationId = randomUUID();
  let request: KillSwitchRequest;
  try {
    request = parseKillSwitchRequest(req.body);
  } catch (err: unknown) {
    logCheck('error', 'kill_switch.request_check_failed', classifyError(err), correlationId);
    res.status(500).json({ error: 'InternalError', message: 'Nothing was changed. The request could not be checked.', correlation_id: correlationId });
    return;
  }

  try {
    const adminEmail = (req as unknown as { admin?: { email?: string } }).admin?.email || 'unknown_admin';
    switch (request.action) {
      case 'reject':
        logCheck('warn', 'kill_switch.request_rejected', 'ValidationError', correlationId);
        res.status(400).json(killSwitchRejection(correlationId));
        return;
      case 'activate': {
        const { status, body } = killSwitchResponse(await activateKillSwitch(request.reason, adminEmail));
        res.status(status).json(body);
        return;
      }
      case 'deactivate':
        await deactivateKillSwitch(adminEmail);
        res.json({ success: true, active: false });
        return;
      default:
        return unhandledKillSwitchAction(request);
    }
  } catch (err: unknown) {
    // Unchanged from the route's original handler: the error's own message.
    res.status(500).json({ error: (err as { message?: unknown })?.message });
  }
}
