import type { Request } from 'express';

/**
 * Not a route file (no routes; lives in a subfolder so scripts/lint-route-auth.js, which scans routes/admin/*.ts,
 * does not treat it as one). Small helpers shared by the factory admin routers (factoryRoutes.ts and factoryServiceRoutes.ts), lifted out in
 * Marketplace Intake MK1.1 when the service catalog routes were split into their own file.
 */

/** One structured failure line (CLAUDE.md Observability); error_class is the thrown class's name. */
export function logFail(event: string, err: any, context: Record<string, unknown>): void { // eslint-disable-line @typescript-eslint/no-explicit-any
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'backend', event,
    outcome: 'failure', error_class: err?.constructor?.name ?? 'Error', context: { ...context, message: err?.message },
  }));
}

/** The identity acting on the request (email preferred, sub fallback) - mirrors the gov-qualification routes. */
export function actorIdentity(req: Request): string {
  return String((req as any).admin?.email ?? (req as any).admin?.sub ?? 'unknown-admin'); // eslint-disable-line @typescript-eslint/no-explicit-any
}
