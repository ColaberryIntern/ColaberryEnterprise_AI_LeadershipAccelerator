import { randomUUID } from 'crypto';
import type { Request, Response } from 'express';

/**
 * Structured log lines for the Work Connect office routes (WC1.3 hardening, CC-20261205-sch1). Every office request gets a
 * correlation id (the caller's X-Correlation-ID when it is a uuid, otherwise a new one), sent back in the same header, and
 * every log line it writes carries that id and the time since the request began.
 */
export interface OfficeCtx { cid: string; startedAt: number }
export type OfficeLevel = 'info' | 'warn' | 'error';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The request's context, made once and kept on res.locals so failOffice can reuse it. */
export function officeCtx(req: Request, res: Response, now: () => number = Date.now): OfficeCtx {
  const have = res.locals.officeCtx as OfficeCtx | undefined;
  if (have) return have;
  const given = String(req.get('X-Correlation-ID') || '');
  const ctx: OfficeCtx = { cid: UUID.test(given) ? given : randomUUID(), startedAt: now() };
  res.locals.officeCtx = ctx;
  if (!res.headersSent) res.set('X-Correlation-ID', ctx.cid);
  return ctx;
}

/** One JSON log line. Never pass a token or a message body in `context`. */
export function officeLog(ctx: OfficeCtx | undefined, level: OfficeLevel, event: string, errorClass?: string,
  context: Record<string, unknown> = {}, now: () => number = Date.now): void {
  (level === 'error' ? console.error : console.log)(JSON.stringify({
    timestamp: new Date(now()).toISOString(), level, service: 'backend', event,
    correlation_id: ctx?.cid ?? null, duration_ms: ctx ? now() - ctx.startedAt : null,
    outcome: level === 'info' ? 'success' : 'failure', ...(errorClass ? { error_class: errorClass } : {}), context,
  }));
}
