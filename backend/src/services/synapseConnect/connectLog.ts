import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Synapse Connect structured logs (NF-6). One shape for every event this feature writes, and `correlation_id` is a
 * required argument, so a line without one cannot be written. Requests take the caller's X-Correlation-ID when it is a
 * plain token (letters, digits, hyphens; 8 to 64 characters) and mint a UUID otherwise, so a header cannot inject text
 * into the log line. Boot runs (schema ensure, seeds) mint one id per run and pass it down.
 */
export const SERVICE = 'synapse-connect';
const HEADER_OK = /^[A-Za-z0-9-]{8,64}$/;

export interface ConnectLogEvent {
  level: 'info' | 'warn' | 'error';
  event: string;
  correlationId: string;
  outcome: 'success' | 'failure' | 'partial';
  errorClass?: string;
  durationMs?: number;
  context?: Record<string, unknown>;
}

export function logConnect(e: ConnectLogEvent): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(), level: e.level, service: SERVICE, event: e.event, correlation_id: e.correlationId,
    outcome: e.outcome, ...(e.errorClass ? { error_class: e.errorClass } : {}),
    ...(e.durationMs !== undefined ? { duration_ms: e.durationMs } : {}), ...(e.context ? { context: e.context } : {}),
  });
  if (e.level === 'error') console.error(line); else if (e.level === 'warn') console.warn(line); else console.log(line);
}

export function correlationIdFrom(header: string | undefined): string {
  return header && HEADER_OK.test(header) ? header : randomUUID();
}

/** First in the admin router's chain: every later log line and the response carry the same id. */
export function withCorrelationId(req: Request, res: Response, next: NextFunction): void {
  const id = correlationIdFrom(req.header('x-correlation-id'));
  res.locals.correlationId = id;
  res.setHeader('X-Correlation-ID', id);
  next();
}

/** The request's id; mints one when the middleware did not run (a router mounted without it still logs an id). */
export function correlationIdOf(res: Response): string {
  const id = res.locals?.correlationId;
  return typeof id === 'string' && id ? id : randomUUID();
}
