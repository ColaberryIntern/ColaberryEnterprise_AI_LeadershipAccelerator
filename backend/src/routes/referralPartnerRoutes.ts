import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'crypto';
import { requireAlumni } from '../middlewares/alumniAuth';
import { logConnect } from '../services/synapseConnect/connectLog';
import { SELF_VIEW } from '../services/solutionPacks/partners/partnerContracts';
import { PartnerError } from '../services/solutionPacks/partners/partnerRules';
import { defaultPartnerDeps, partnerDetail, type PartnerDeps } from '../services/solutionPacks/partners/partnerView';
import { sendValidated } from './campusRoutes';

/**
 * The partner's own Solution Pack links (SP2.2), for the "Solution Pack links" panel on the referral dashboard.
 *
 *   GET /api/referrals/solution-packs   requireAlumni (401 without a token, 403 for a non-alumni token)
 *
 * Reads ONLY the signed-in partner's codes (the token's sub is the profile id; nothing in the request picks another
 * partner). Answers links, QR, visits, demos tried, leads, customers and commission owed. Customer contact emails and
 * the partner's own email are left out. A partner with no codes gets an empty list (the panel then stays hidden).
 */
export const REFERRAL_PACKS_PATH = '/api/referrals/solution-packs';

export function createReferralPartnerRouter(deps: PartnerDeps = defaultPartnerDeps): Router {
  const router = Router();
  router.get(REFERRAL_PACKS_PATH, requireAlumni, async (req: Request, res: Response) => {
    const correlationId = randomUUID();
    try {
      res.setHeader('Cache-Control', 'private, no-store');
      sendValidated(res, SELF_VIEW, await partnerDetail(String(req.alumni?.sub ?? ''), deps, true), 'referral_pack_links');
    } catch (err) {
      if (err instanceof PartnerError && (err.errorClass === 'NotFound' || err.errorClass === 'ValidationError')) {
        res.status(404).json({ error: 'No referral profile for this sign-in.' });
        return;
      }
      logConnect({ level: 'error', event: 'referral_pack_links_failed', correlationId, outcome: 'failure',
        errorClass: (err as Error)?.name || 'UnknownError', context: { message: (err as Error)?.message?.slice(0, 200) } });
      if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Try again.' });
    }
  });
  return router;
}
