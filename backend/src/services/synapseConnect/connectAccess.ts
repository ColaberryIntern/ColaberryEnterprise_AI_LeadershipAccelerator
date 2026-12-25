import type { NextFunction, Request, Response } from 'express';
import { correlationIdOf, logConnect } from './connectLog';

/**
 * Who may operate Synapse Connect (SC1.3, R0_DESIGN_NOTE.md section 7). The section key alone cannot make /ali/connect
 * Ali-only, because a legacy admin or super_admin token holds every section (authMiddleware.adminAllowedSections). So the
 * admin router also requires the caller's email to be on SYNAPSE_CONNECT_OPERATORS (comma separated, case-insensitive,
 * default ali@colaberry.com). There is no super_admin pass: private contact notes live behind these routes.
 *
 * Read at call time so a restart with a new value (or a test) sees it. An empty or blank variable falls back to the
 * default rather than opening the routes to nobody-or-everybody by accident.
 */
export const DEFAULT_OPERATORS = ['ali@colaberry.com'];

export function connectOperators(raw: string | undefined = process.env.SYNAPSE_CONNECT_OPERATORS): string[] {
  const list = (raw || '').split(',').map((e) => e.trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+$/.test(e));
  return list.length > 0 ? list : DEFAULT_OPERATORS;
}

export function isConnectOperator(email: string | null | undefined, operators: string[] = connectOperators()): boolean {
  return typeof email === 'string' && operators.includes(email.trim().toLowerCase());
}

/** Runs after requireAdmin and requireSection('synapse_connect'), which set req.admin. */
export function requireConnectOperator(req: Request, res: Response, next: NextFunction): void {
  if (!req.admin) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (!isConnectOperator(req.admin.email)) {
    logConnect({
      level: 'warn', event: 'synapse_connect_operator_refused', correlationId: correlationIdOf(res), outcome: 'failure',
      errorClass: 'AuthError', context: { role: req.admin.role, has_mgmt_role: Boolean(req.admin.mgmt_role) },
    });
    res.status(403).json({ error: 'Synapse Connect is private to its operator.' });
    return;
  }
  next();
}
