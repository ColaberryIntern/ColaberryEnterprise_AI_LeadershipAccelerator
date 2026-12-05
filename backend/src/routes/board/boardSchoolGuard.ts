import type { NextFunction, Request, Response } from 'express';

/**
 * The gate in front of every /api/board/school route after sign-in (SE1.1, CC-20261205-sch1). requireBoard has already
 * resolved the identity; `student` is present only while the email still has full Accelerator access (paid, comped or
 * staff; schoolAccess.ts, re-read at most daily, fail closed). Without it the answer is 401 `access_ended`, which
 * SYNAPSE turns into the enroll page instead of the sign-in page.
 */
export function requireSchoolStudent(req: Request, res: Response, next: NextFunction): void {
  if (!req.board?.student) {
    res.status(401).json({ error: 'Your Accelerator access has ended, so SYNAPSE School is closed for this account.', reason: 'access_ended' });
    return;
  }
  next();
}
