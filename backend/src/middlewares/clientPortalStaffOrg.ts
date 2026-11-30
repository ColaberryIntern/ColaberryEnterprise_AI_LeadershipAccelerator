/**
 * Shared by the staff client-portal routers (EP1.1 onward): resolve the enterprise client's company from
 * `:id` (an intake id) and map known refusals to their status. Every staff portal route goes through it, so
 * a malformed id is 400, an unknown client 404, a client with no business account yet 409.
 */
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { orgIdForIntake, PortalSwitchRefused } from '../services/clientPortal/clientPortalSwitch';
import { MilestoneNotFound } from '../services/clientPortal/staffMilestones';
import { RequestNotFound } from '../services/clientPortal/staffRequests';
import { PortalFileRefused } from '../services/clientPortal/clientPortalFiles';
import { MeetingNotFound, RecapMissing } from '../services/clientPortal/staffMeetings';
import { TeamRefused } from '../services/clientPortal/staffTeam';
import { DiscoveryRefused } from '../services/clientPortal/discoveryShared';
import { ProposalRefused } from '../services/clientPortal/proposalShared';
import { DecisionRefused } from '../services/clientPortal/decisionShared';
import { IssueRefused } from '../services/clientPortal/issueShared';
import { BillingRefused } from '../services/clientPortal/billingShared';
import { TrainingRefused } from '../services/clientPortal/trainingShared';

export const PORTAL_BASE = '/api/admin/enterprise-clients/:id/portal';
const params = z.object({ id: z.string().uuid() });

const KNOWN = [PortalSwitchRefused, MilestoneNotFound, RequestNotFound, PortalFileRefused, MeetingNotFound, RecapMissing, TeamRefused, DiscoveryRefused, ProposalRefused, DecisionRefused, IssueRefused, BillingRefused, TrainingRefused];

/** Answer a known refusal with its own status; false for anything else (a 500 via next). */
export function refuseKnown(res: Response, err: unknown): boolean {
  if (err instanceof z.ZodError) { res.status(400).json({ error: 'Invalid request', issues: err.issues }); return true; }
  if (KNOWN.some((K) => err instanceof K)) { const e = err as Error & { status: number }; res.status(e.status).json({ error: e.message }); return true; }
  return false;
}

/** Validate :id and resolve the company; 400 for a malformed id. Throws PortalSwitchRefused (404 / 409). */
export async function orgFromParams(req: Request): Promise<string> {
  const p = params.safeParse(req.params);
  if (!p.success) throw new z.ZodError(p.error.issues);
  return orgIdForIntake(p.data.id);
}

/** JSON route wrapper: resolve the company, run the handler, map refusals; anything else is a 500. */
export function withOrg(handler: (orgId: string, req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!params.safeParse(req.params).success) return res.status(400).json({ error: 'Invalid enterprise client id' });
    try {
      return res.json(await handler(await orgFromParams(req), req));
    } catch (err) {
      return refuseKnown(res, err) ? undefined : next(err);
    }
  };
}

export const uuidParam = (req: Request, name: string): string => z.string().uuid().parse(req.params[name]);
