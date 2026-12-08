import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { logFailure } from '../campusRoutes';

/**
 * Shared pieces of the Tab Board routers (TB1.2, CC-20261130-u0st).
 *
 * Decision C: the board has no approval system of its own. Each board route reproduces, from the signed-in board
 * identity, the gate the matching ADMIN route applies today, then hands the request to the SAME admin controller. The
 * controllers read exactly one thing about the caller, `req.admin.email` (checked for every handler wired here on
 * 2026-11-30), so `asBoardPerson` sets only that. No role, no section and no mgmt grant is ever implied: the gate in
 * front is the whole permission, and every gate has a test that fails when it is removed.
 */
export function fail(res: Response, err: unknown, event: string): void {
  logFailure(event, err);
  if (!res.headersSent) res.status(500).json({ error: 'The board could not do that just now. Try again in a minute.' });
}

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

/** Run an existing admin controller as the signed-in board person. Errors go to the board router's error handler. */
export function asBoardPerson(handler: Handler): RequestHandler {
  return (req, res, next) => {
    (req as unknown as { admin: { email: string } }).admin = { email: req.board!.email };
    Promise.resolve()
      .then(() => handler(req, res, next))
      .catch(next);
  };
}

/** Reproduces `requireSection('dashboard')` + the service's domain ownership for builder routes: you build a domain. */
export function requireBuilder(req: Request, res: Response, next: NextFunction): void {
  const who = req.board!;
  if (who.agentDomains.length === 0 && !who.isApprover) {
    res.status(403).json({ error: 'You are not recorded as building or managing an agent domain.', error_class: 'NotABuilder' });
    return;
  }
  next();
}

/** v1.40.0: the gov team (approvers + BOARD_GOV_TEAM_EMAILS: Ali, Ram, Kes, the gov lead) sees every gov contract and vetted bid. */
export function requireGovTeam(req: Request, res: Response, next: NextFunction): void {
  if (!req.board!.isApprover && !req.board!.govTeam) {
    res.status(403).json({ error: 'Only the gov team sees this.', error_class: 'NotOnGovTeam' });
    return;
  }
  next();
}

/** Reproduces `requireAdmin` on decide routes, narrowed to the platform's ONE approver list (TOOL_GRANT_APPROVERS). */
export function requireApprover(req: Request, res: Response, next: NextFunction): void {
  if (!req.board!.isApprover) {
    res.status(403).json({ error: 'Only an approver decides this.', error_class: 'NotAnApprover' });
    return;
  }
  next();
}

/**
 * EI1.2 (Ali, 2026-12-04: E-Intake is "only me"). Admits only the emails in E_INTAKE_VIEWERS (comma separated,
 * trimmed, lower-cased), and ali@colaberry.com when it is unset or empty. Deliberately NOT the approver list, which
 * also admits Kes. 403 for everyone else; SYNAPSE keeps the person signed in on a 403.
 */
export function eIntakeViewers(raw: string | undefined = process.env.E_INTAKE_VIEWERS): string[] {
  const list = (raw || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : ['ali@colaberry.com'];
}

export function requireEIntakeViewer(req: Request, res: Response, next: NextFunction): void {
  const email = (req.board?.email || '').trim().toLowerCase();
  if (!email || !eIntakeViewers().includes(email)) {
    res.status(403).json({ error: 'E-Intake is Ali\'s only.', error_class: 'NotAnEIntakeViewer' });
    return;
  }
  next();
}

/**
 * GV1.4 (Ali, 2026-12-08: "I don't want Kes to decide the bids. Leave Kes out of this right now"). Who may assign a gov bid
 * or record bid / pass: GOV_DECIDERS (comma separated, trimmed, lower-cased), ali@colaberry.com when unset or empty.
 * Deliberately NOT the approver list (which admits Kes). 403 for everyone else.
 */
export function govDeciders(raw: string | undefined = process.env.GOV_DECIDERS): string[] {
  const list = (raw || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : ['ali@colaberry.com'];
}

export function requireGovDecider(req: Request, res: Response, next: NextFunction): void {
  const email = (req.board?.email || '').trim().toLowerCase();
  if (!email || !govDeciders().includes(email)) {
    res.status(403).json({ error: 'Only Ali decides gov bids for now.', error_class: 'NotAGovDecider' });
    return;
  }
  next();
}
