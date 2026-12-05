import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { fail } from './boardRouteKit';
import { logFailure, sendValidated } from '../campusRoutes';
import { myOpenTodos, NoBasecampPerson, UpstreamUnavailable } from '../../services/board/boardBasecampMine';

/**
 * GET /api/board/basecamp/mine: the signed-in staff member's own open Basecamp to-dos (CC-20261201-4x3a).
 *
 * Behind requireBoard (boardRoutes) and requireStaff. 401 no token; 403 NotStaff for anyone who is not a Colaberry
 * employee on the staff roster (interns always); 404 NoBasecampPerson when their email is not a Basecamp person;
 * 503 UpstreamUnavailable when Basecamp cannot be read (no rows at all, never someone else's); 500 otherwise.
 * Reads only: the mirror and the Basecamp people list. Nothing here writes to Basecamp.
 */
const router = Router();

const Row = z.object({
  id: z.string(), bucket: z.string(), project: z.string().nullable(), list: z.string().nullable(), title: z.string(),
  due: z.string().nullable(), url: z.string().nullable(), touched: z.string().nullable(),
}).strict();
// days: the window (created or worked on within it); older: open to-dos left off because they are older (Ali 2026-12-05).
const MineOut = z.object({ todos: z.array(Row).max(500), days: z.number().int().positive(), older: z.number().int().nonnegative() }).strict();

export function requireStaff(req: Request, res: Response, next: NextFunction): void {
  if (!req.board?.staff) {
    res.status(403).json({ error: 'Only Colaberry staff see Basecamp here.', error_class: 'NotStaff' });
    return;
  }
  next();
}

router.get('/api/board/basecamp/mine', requireStaff, async (req: Request, res: Response) => {
  const started = Date.now();
  try {
    const mine = await myOpenTodos(req.board!.email);
    res.set('Cache-Control', 'no-store');
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'board_basecamp_mine',
      outcome: 'success', duration_ms: Date.now() - started, context: { rows: mine.todos.length, older: mine.older } }));
    sendValidated(res, MineOut, mine, 'board_basecamp_mine');
  } catch (err) {
    if (err instanceof NoBasecampPerson) {
      res.status(404).json({ error: 'Your email is not a person in Basecamp yet. Ask Ali to add you.', error_class: 'NoBasecampPerson' });
      return;
    }
    if (err instanceof UpstreamUnavailable) {
      logFailure('board_basecamp_mine_upstream', err);
      res.status(503).json({ error: 'Basecamp could not be read just now. Try again in a minute.', error_class: 'UpstreamUnavailable' });
      return;
    }
    fail(res, err, 'board_basecamp_mine_failed');
  }
});

export default router;
