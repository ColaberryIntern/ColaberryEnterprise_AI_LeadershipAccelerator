/**
 * RV2.1: the route-level check for /api/admin/revenue-hub.
 *
 * mgmtSectionGate maps ONE section per path, and this API serves three (revenue, leads,
 * lead_queue), so the path is AGNOSTIC there, on the /api/admin/people precedent, and this
 * middleware is the real check. It must run AFTER requireAdmin, which verifies the token and sets
 * `req.admin`; sections come from that token, never from the query string.
 *
 * A viewer holding none of the three gets 403 with the gate's own body, so the frontend treats it
 * exactly like a section refusal anywhere else. Per-field filtering happens in the summary service.
 */
import type { NextFunction, Request, Response } from 'express';
import { adminAllowedSections } from './authMiddleware';
import { SECTION_DENIED, SECTION_DENIED_CODE } from './mgmtSectionGate';
import { holdsAnyRevenueSection } from '../services/revenueHub/revenueHubFields';

export function requireAnyRevenueSection(req: Request, res: Response, next: NextFunction): void {
  if (!req.admin) {
    // requireAdmin was not mounted first. Refuse rather than guess who this is.
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (!holdsAnyRevenueSection(adminAllowedSections(req.admin))) {
    res.status(403).json({ error: SECTION_DENIED, code: SECTION_DENIED_CODE });
    return;
  }
  next();
}
