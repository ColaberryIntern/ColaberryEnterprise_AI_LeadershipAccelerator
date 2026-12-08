import type { NextFunction, Request, Response } from 'express';

/**
 * View as is READ ONLY (AB1.1, Ali's default A, CC-20261205-sch1). Ali may LOOK at any role tab through GET /api/board/role?as=,
 * but nothing changes from there: every write under /api/board/role/* that carries `as` (in the body or the query) is refused
 * with 403 ViewAsIsReadOnly before it reaches a handler, so no row and no decision is written. To act, he switches back to his
 * own tab, where he decides as himself (Ali may act at the manager step anyway, as the final approver).
 *
 * Mounted per router on the '/api/board/role' path, so it never touches other board routes.
 */
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function carriesViewAs(req: Pick<Request, 'body' | 'query'>): boolean {
  const body = req.body as Record<string, unknown> | undefined;
  return (!!body && typeof body === 'object' && Object.prototype.hasOwnProperty.call(body, 'as')) || req.query?.as !== undefined;
}

export function viewAsReadOnly(req: Request, res: Response, next: NextFunction): void {
  if (WRITES.has(req.method) && carriesViewAs(req)) {
    res.status(403).json({ error: 'View as is read only. Switch back to your own tab to act.', error_class: 'ViewAsIsReadOnly' });
    return;
  }
  next();
}
