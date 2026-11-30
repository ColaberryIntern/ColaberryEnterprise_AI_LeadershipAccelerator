import { Request, Response } from 'express';
import { z } from 'zod';
import {
  canEditCost,
  costAccessFor,
  refusalReason,
} from '../services/revenueRoom/costPanelAccess';
import { computeTotals, fullView, summaryView } from '../services/revenueRoom/costModel';
import {
  getCostInputs,
  setAssumption,
  setPerson,
} from '../services/revenueRoom/costPanelService';
import { ASSUMPTION_KEYS } from '../services/revenueRoom/costInputsSeed';

/**
 * R28 — the cost panel's API.
 *
 * ── THE GATE IS HERE, NOT IN THE UI ──────────────────────────────────────────────────────
 *
 * Ali: "Cost panel can only be seen by Super Admins. Taiwo can see top level costs, but Ram
 * and Ali and super admins can actually drill down and adjust."
 *
 * The panel could simply be hidden for Taiwo, and that would satisfy the screenshot and none
 * of the requirement: the endpoint would still answer her browser with every salary. So the
 * tier is resolved per request and the SHAPE of the response changes with it. A summary-tier
 * viewer is never sent a people array, because `summaryView` is built from totals and has no
 * field to carry one.
 *
 * Both reads go through one handler for the same reason: two handlers would be two places for
 * the rule to drift apart, and the one that drifted would be the one nobody tested.
 */

const AssumptionBody = z.object({
  key: z.enum(ASSUMPTION_KEYS),
  value: z.number().finite(),
});

const PersonBody = z.object({
  personId: z.string().min(1).max(64),
  amount: z.number().finite().nonnegative().optional(),
  unit: z.enum(['yr', 'mo', 'hr']).optional(),
  region: z.enum(['US', 'India', 'Other']).optional(),
  fullTime: z.boolean().optional(),
  active: z.boolean().optional(),
});

/** Who is asking, as the verified token describes them. */
const viewerOf = (req: Request) => ({
  email: req.admin?.email ?? null,
  role: req.admin?.role ?? null,
  mgmt_role: req.admin?.mgmt_role ?? null,
});

function refuse(req: Request, res: Response): void {
  res.status(403).json({
    error: 'CostPanelForbidden',
    message: refusalReason(viewerOf(req)),
  });
}

/**
 * GET the panel.
 *
 * Returns the full view or the summary view depending on the caller, and 403s everyone else.
 * The response always states its own access level, so the client renders what it was actually
 * given rather than what it assumed it would get.
 */
export async function handleGetCostPanel(req: Request, res: Response): Promise<void> {
  const access = costAccessFor(viewerOf(req));
  if (access === 'none') { refuse(req, res); return; }

  try {
    const { inputs, audit } = await getCostInputs();
    if (access === 'summary') {
      res.json({ data: { ...summaryView(computeTotals(inputs)), lastEdited: lastEditOf(audit) } });
      return;
    }
    res.json({ data: { ...fullView(inputs), audit, lastEdited: lastEditOf(audit) } });
  } catch (err: any) {
    console.error('[costPanel] read failed', err?.message);
    res.status(500).json({ error: 'CostPanelUnavailable' });
  }
}

/** The most recent edit, which both tiers may see: it is a timestamp, not a salary. */
function lastEditOf(audit: Array<{ updatedBy: string | null; updatedAt: string | null }>) {
  const dated = audit.filter((a) => a.updatedAt).sort((a, b) => (a.updatedAt! < b.updatedAt! ? 1 : -1));
  return dated.length ? { by: dated[0].updatedBy, at: dated[0].updatedAt } : null;
}

/** PUT one dial. Full tier only. */
export async function handleSetCostAssumption(req: Request, res: Response): Promise<void> {
  if (!canEditCost(viewerOf(req))) { refuse(req, res); return; }

  const parsed = AssumptionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'ValidationError', detail: parsed.error.issues[0]?.message });
    return;
  }
  try {
    const ok = await setAssumption(parsed.data.key, parsed.data.value, actorOf(req));
    if (!ok) { res.status(400).json({ error: 'ValidationError' }); return; }
    const { inputs, audit } = await getCostInputs();
    res.json({ data: { ...fullView(inputs), audit, lastEdited: lastEditOf(audit) } });
  } catch (err: any) {
    console.error('[costPanel] assumption write failed', err?.message);
    res.status(500).json({ error: 'CostPanelUnavailable' });
  }
}

/** PUT one person's pay. Full tier only, and the one write that touches compensation. */
export async function handleSetCostPerson(req: Request, res: Response): Promise<void> {
  if (!canEditCost(viewerOf(req))) { refuse(req, res); return; }

  const parsed = PersonBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'ValidationError', detail: parsed.error.issues[0]?.message });
    return;
  }
  const { personId, ...patch } = parsed.data;
  try {
    const ok = await setPerson(personId, patch, actorOf(req));
    if (!ok) { res.status(404).json({ error: 'UnknownPerson' }); return; }
    const { inputs, audit } = await getCostInputs();
    res.json({ data: { ...fullView(inputs), audit, lastEdited: lastEditOf(audit) } });
  } catch (err: any) {
    console.error('[costPanel] person write failed', err?.message);
    res.status(500).json({ error: 'CostPanelUnavailable' });
  }
}

/** Recorded on every change, so a figure that moved can be traced to a person. */
function actorOf(req: Request): string {
  return req.admin?.email ?? req.admin?.sub ?? 'unknown';
}
