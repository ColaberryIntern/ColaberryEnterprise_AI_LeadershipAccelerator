import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { sendValidated } from '../campusRoutes';
import { fail } from './boardRouteKit';

/**
 * GP5 (CC-20261205-sch1): the two Brief pages that replace the brief-button row (My / Sharath's / Ali's / Contract Brief).
 * Behind the board sign-in (boardRoutes mounts requireBoard on /api/board, so no token is a 401 before these run).
 *
 *   GET /api/board/gov/needs-summary          the gov lead (BOARD_GOV_LEAD_EMAIL) and approvers: every open need on every
 *                                             live contract, grouped, as an email-ready page + its text   403 anyone else
 *                                             503 the gov workspace is not configured   500 logged
 *   GET /api/board/gov/:projectId/brief?view=package   (served by boardGovRoutes' Brief route, gate requireGovProject)
 *                                             the contract's Package Brief page: 200 { status: 'ok' | 'unavailable', html }
 *                                             ('unavailable' = the record could not be read: a readable page, never a 500)
 *                                             404 not a gov contract
 *
 * Replaces GET /api/board/gov/brief?kind= (removed, A12; it now answers 404). Read only.
 */
const router = Router();

/** The gov lead or an approver; everyone else 403 before anything is read. */
export async function requireNeedsSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  const who = req.board!;
  const { govLeadEmail } = await import('../../services/board/govTeam');
  if (who.isApprover || who.email.trim().toLowerCase() === govLeadEmail()) { next(); return; }
  res.status(403).json({ error: 'The needs summary is for the gov proposals lead and the approvers.', error_class: 'NotGovLead' });
}

const SummaryOut = z.object({ html: z.string(), text: z.string(), contracts: z.number().int().nonnegative(), needs: z.number().int().nonnegative() }).strict();

router.get('/api/board/gov/needs-summary', requireNeedsSummary, async (req, res) => {
  try {
    const { buildGovSection } = await import('../../services/factory/govSharathSection');
    const { sectionDeps } = await import('../../services/factory/govSharathSectionData');
    const who = req.board!;
    // The gate above admitted the lead / an approver; the section reads the broad live list as the gov team sees it.
    const sections = who.sections.includes('gov_contracts') ? who.sections : [...who.sections, 'gov_contracts'];
    const section = await buildGovSection(sectionDeps({ email: who.email, sections }));
    if (!section) { res.status(503).json({ error: 'The government contracts workspace is not configured.', error_class: 'UpstreamUnavailable' }); return; }
    const { needsSummary } = await import('../../services/board/govNeedsSummary');
    sendValidated(res, SummaryOut, needsSummary(section.needs, section.generatedAtCt, section.unreadable), 'board_gov_needs_summary');
  } catch (err) { fail(res, err, 'board_gov_needs_summary_failed'); }
});

const PackageOut = z.object({ status: z.enum(['ok', 'unavailable']), title: z.string(), html: z.string() }).strict();

/** The Package Brief for one contract (the caller has already passed requireGovProject). */
export async function sendPackageBrief(projectId: string, res: Response): Promise<void> {
  try {
    const { loadPackageBrief, defaultPackageDeps } = await import('../../services/board/govPackageBriefLoad');
    const out = await loadPackageBrief(projectId, defaultPackageDeps());
    if (out.status === 'not_found') { res.status(404).json({ error: 'Not found' }); return; }
    if (out.status === 'retired') { res.status(404).json({ error: 'This contract is retired.', error_class: 'Retired' }); return; }
    sendValidated(res, PackageOut, { status: out.status, title: out.render.title, html: out.render.html }, 'board_gov_package_brief');
  } catch (err) { fail(res, err, 'board_gov_package_brief_failed'); }
}

export default router;
