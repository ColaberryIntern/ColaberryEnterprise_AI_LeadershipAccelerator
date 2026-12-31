import { Router } from 'express';
import { requireAlumni } from '../middlewares/alumniAuth';
import {
  handleAlumniLogin,
  handleGetProfile,
  handleUpdateProfile,
  handleGetReferrals,
  handleSubmitReferral,
  handleGetTimeline,
  handleGetEarnings,
} from '../controllers/alumniReferralController';
import { createReferralPartnerRouter } from './referralPartnerRoutes';

const router = Router();

// Public — alumni login (email verification against MSSQL)
router.post('/api/referrals/login', handleAlumniLogin);

// Protected — requires alumni JWT
router.get('/api/referrals/profile', requireAlumni, handleGetProfile);
router.patch('/api/referrals/profile', requireAlumni, handleUpdateProfile);
router.get('/api/referrals/list', requireAlumni, handleGetReferrals);
router.post('/api/referrals/submit', requireAlumni, handleSubmitReferral);
router.get('/api/referrals/:id/timeline', requireAlumni, handleGetTimeline);
router.get('/api/referrals/earnings', requireAlumni, handleGetEarnings);

// SP2.2: the partner's own Solution Pack links, QR and commission (requireAlumni inside).
router.use(createReferralPartnerRouter());

export default router;
