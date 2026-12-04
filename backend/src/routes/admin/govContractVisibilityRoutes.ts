import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireSection, requireFullAdmin } from '../../middlewares/authMiddleware';
import { resolveGovProjectActor } from '../../middlewares/govProjectAccess';

/**
 * Hide a gov contract from the management side, or show it again (Ali, 2026-12-03: "close this out and hide it
 * from the management portal; we are moving on to the new process").
 *
 *   GET  /api/admin/gov-contracts/:projectId/visibility   -> { hidden }
 *   POST /api/admin/gov-contracts/:projectId/visibility   { hidden: boolean } -> { hidden, changed }
 *
 * Kept out of govContractsRoutes.ts, which is past the 500-line ceiling. Reads are section-gated (gov_contracts);
 * the write stacks requireFullAdmin, because it removes a contract from every management list (the
 * mark-submitted precedent). The service is idempotent, so a double click or a retry is harmless.
 */
const router = Router();

const ProjectId = z.string().uuid();
const Body = z.object({ hidden: z.boolean() }).strict();

function logFail(event: string, err: unknown, context: Record<string, unknown>): void {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'backend', event, outcome: 'failure',
    error_class: (err as { constructor?: { name?: string } })?.constructor?.name ?? 'UnknownError',
    context: { ...context, message: (err as { message?: string })?.message },
  }));
}

router.get('/api/admin/gov-contracts/:projectId/visibility', requireSection('gov_contracts'), async (req: Request, res: Response) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { res.status(400).json({ error: 'A valid project id is required.', error_class: 'ValidationError' }); return; }
  try {
    const { getGovContractVisibility } = await import('../../services/factory/govContractVisibility');
    const out = await getGovContractVisibility(id.data);
    if (!out) { res.status(404).json({ error: 'Not found', error_class: 'NotFound' }); return; }
    res.json(out);
  } catch (err: unknown) {
    logFail('gov_contract_visibility_read_failed', err, { projectId: id.data });
    res.status(500).json({ error: 'Could not read whether this contract is hidden.' });
  }
});

router.post('/api/admin/gov-contracts/:projectId/visibility', requireSection('gov_contracts'), requireFullAdmin, async (req: Request, res: Response) => {
  const id = ProjectId.safeParse(req.params.projectId);
  const body = Body.safeParse(req.body ?? {});
  if (!id.success || !body.success) {
    res.status(400).json({ error: 'Send { hidden: true } or { hidden: false } for a valid project id.', error_class: 'ValidationError' });
    return;
  }
  try {
    const actor = await resolveGovProjectActor(req);
    const { setGovContractHidden } = await import('../../services/factory/govContractVisibility');
    const out = await setGovContractHidden(id.data, body.data.hidden, actor?.platformIdentityId ?? null);
    if (!out) { res.status(404).json({ error: 'Not found', error_class: 'NotFound' }); return; }
    console.log(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'gov_contract_visibility_set',
      outcome: 'success', context: { projectId: id.data, hidden: out.hidden, changed: out.changed, actor: actor?.platformIdentityId ?? null },
    }));
    res.json(out);
  } catch (err: unknown) {
    logFail('gov_contract_visibility_write_failed', err, { projectId: id.data });
    res.status(500).json({ error: 'Could not change whether this contract is hidden.' });
  }
});

export default router;
