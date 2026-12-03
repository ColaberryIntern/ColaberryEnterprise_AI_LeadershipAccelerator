import { Request, Response } from 'express';
import { adminAllowedSections, type AuthPayload } from '../middlewares/authMiddleware';
import { loadBuilderAgreements } from '../services/agentDomain/agentBuilderAgreements';

/**
 * Agent workspace R4. Same posture as `agentExplainabilityController`: 400 on a missing id, a
 * generic 500 on an unexpected failure, and never a raw stack trace in the body.
 *
 * The one decision this file makes is `maySeeBuilderName`. The route's own gate,
 * `requireAgentManagerOrAdmin`, says the caller may read THIS AGENT. It says nothing about
 * whether they may read an intern's name, which `agentDomainRoutes` keeps behind its own
 * `internship` section because intern names are applicant data. So the section is tested here rather
 * than assumed from the route gate, through `adminAllowedSections`, which the middleware's own
 * header calls "the one source both requireSection() and GET /api/admin/me read from".
 *
 * Tested, not enforced: a caller without the section still gets the whole payload, minus the name,
 * with `builderNameVisibility: 'withheld'` saying so. Refusing the request outright would hide the
 * agreement data from every agent manager in order to protect a field they did not ask for.
 */

function agentIdParam(req: Request): string | null {
  const idParam = req.params.id;
  const id = Array.isArray(idParam) ? idParam[0] : idParam;
  return id || null;
}

/** PURE and exported so the gating rule is testable without an Express request. */
export function maySeeBuilderName(admin: AuthPayload | undefined): boolean {
  if (!admin) return false;
  return adminAllowedSections(admin).includes('internship');
}

export async function handleGetAgentBuilderAgreements(req: Request, res: Response) {
  try {
    const id = agentIdParam(req);
    if (!id) {
      res.status(400).json({ error: 'Agent id is required' });
      return;
    }
    const result = await loadBuilderAgreements(id, { maySeeBuilderName: maySeeBuilderName(req.admin) });
    res.json(result);
  } catch (err: any) {
    console.error('[AgentBuilderAgreements] Error:', err.message);
    res.status(500).json({ error: 'Failed to load builder and agreements' });
  }
}
