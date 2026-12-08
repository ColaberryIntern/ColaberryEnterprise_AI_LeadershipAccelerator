import { Router, type NextFunction, type Request, type Response } from 'express';
import { sendValidated } from '../campusRoutes';
import { fail } from './boardRouteKit';
import { SectionOut } from '../admin/govSharathSectionRoutes';
import { buildGovSection } from '../../services/factory/govSharathSection';
import { sectionDeps } from '../../services/factory/govSharathSectionData';

/**
 * SYNAPSE's Gov Contracts section (GV2.2). Behind the board sign-in (boardRoutes mounts requireBoard on /api/board).
 * Reproduces the admin route's gate from the board identity, whose sections are the platform's own (mgmtRoles via
 * adminAllowedSections, read on every call): only a holder of 'gov_contracts' (the gov_proposals role, owner, admin) reads it.
 *
 *   GET /api/board/gov-section    200 the same four lists as GET /api/admin/gov-contracts/my-section   403 not a holder   503 no workspace
 *
 * Read only. Answering stays on the website section (and the board's existing per-contract needs route).
 */
const router = Router();

export function requireGovSection(req: Request, res: Response, next: NextFunction): void {
  if (!req.board?.sections.includes('gov_contracts')) {
    res.status(403).json({ error: 'The Gov Contracts section is for the gov proposals lead.', error_class: 'NotGovProposals' });
    return;
  }
  next();
}

router.get('/api/board/gov-section', requireGovSection, async (req, res) => {
  try {
    const out = await buildGovSection(sectionDeps({ email: req.board!.email, sections: req.board!.sections }));
    if (!out) { res.status(503).json({ error: 'The government contracts workspace is not configured.', error_class: 'UpstreamUnavailable' }); return; }
    sendValidated(res, SectionOut, out, 'board_gov_section');
  } catch (err) { fail(res, err, 'board_gov_section_failed'); }
});

export default router;
