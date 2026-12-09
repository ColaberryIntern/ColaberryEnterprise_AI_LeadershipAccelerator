import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { adminAllowedSections, requireSection } from '../../middlewares/authMiddleware';
import { sendValidated } from '../campusRoutes';
import { answerSectionNeed, buildGovSection, errorClass, logEvent } from '../../services/factory/govSharathSection';
import { answerDeps, sectionDeps } from '../../services/factory/govSharathSectionData';

/**
 * Sharath's Gov Contracts section (GV2.2). Under /api/admin/gov-contracts, so mgmtSectionGate's existing row classifies it as
 * 'gov_contracts', and each route also carries requireSection('gov_contracts'): owner, admin and gov_proposals pass; a student
 * token, a token without a role and any other staff role get 403 (no token 401).
 *
 *   GET  /api/admin/gov-contracts/my-section                 200 { needs, packages, filings, results, week, problems }   503 no workspace
 *   POST /api/admin/gov-contracts/my-section/needs/answer    { projectId, key, submission }
 *        200 { answered: true, already }   (answering twice is one answer)   400 bad body / bad answer   404 not open or not live
 *        409 being answered right now   502 the answer could not be saved   503 no workspace
 *
 * Its own path segment 'my-section' can never be read as a :projectId (those are uuids).
 */
const router = Router();
const GATE = requireSection('gov_contracts');

const Submission = z.object({
  value: z.string().max(20000).optional(), fileRef: z.string().max(500).optional(), approve: z.boolean().optional(),
  note: z.string().max(4000).optional(), record: z.record(z.string().max(100), z.string().max(4000)).optional(),
}).strict().refine((s) => Object.keys(s).length > 0, 'empty answer');
const AnswerBody = z.object({ projectId: z.string().uuid(), key: z.string().min(1).max(200), submission: Submission }).strict();

const Need = z.object({ projectId: z.string(), contract: z.string(), key: z.string(), ask: z.string(), why: z.string(), kind: z.string(),
  format: z.string(), blocking: z.enum(['fatal', 'score']), options: z.array(z.string()), recordFields: z.array(z.string()),
  example: z.string().nullable(), waitingSince: z.string().nullable(), waitingSinceCt: z.string().nullable(), daysWaiting: z.number().nullable() }).strict();
const Pkg = z.object({ projectId: z.string(), contract: z.string(), agency: z.string().nullable(), documents: z.number(), readySince: z.string().nullable(),
  readySinceCt: z.string().nullable(), closeDate: z.string().nullable(), closeDateCt: z.string().nullable(), daysLeft: z.number().nullable() }).strict();
const Filing = z.object({ projectId: z.string(), contract: z.string(), agency: z.string().nullable(), closeDate: z.string(), closeDateCt: z.string(),
  daysLeft: z.number(), status: z.string() }).strict();
const Result = z.object({ projectId: z.string(), contract: z.string(), agency: z.string().nullable(), submittedAt: z.string().nullable(),
  submittedAtCt: z.string().nullable(), externalRef: z.string().nullable() }).strict();
export const SectionOut = z.object({ generatedAt: z.string(), generatedAtCt: z.string(), week: z.object({ from: z.string(), to: z.string() }).strict(),
  needs: z.array(Need), packages: z.array(Pkg), filings: z.array(Filing), results: z.array(Result), problems: z.array(z.string()), unreadable: z.array(z.string()) }).strict();

function viewer(req: Request): { email: string; sections: string[] } {
  const admin = req.admin ?? ({} as NonNullable<Request['admin']>);
  return { email: String(admin.email ?? ''), sections: adminAllowedSections(admin) };
}

function fail(res: Response, event: string, err: unknown, message: string): void {
  logEvent('error', event, { message: String((err as Error)?.message ?? '').slice(0, 200) }, errorClass(err));
  if (!res.headersSent) res.status(500).json({ error: message });
}

router.get('/api/admin/gov-contracts/my-section', GATE, async (req: Request, res: Response) => {
  try {
    const out = await buildGovSection(sectionDeps(viewer(req)));
    if (!out) { res.status(503).json({ error: 'The government contracts workspace is not configured.' }); return; }
    sendValidated(res, SectionOut, out, 'gov_section');
  } catch (err) { fail(res, 'gov_section_failed', err, 'Could not load your Gov Contracts section.'); }
});

router.post('/api/admin/gov-contracts/my-section/needs/answer', GATE, async (req: Request, res: Response) => {
  const body = AnswerBody.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: 'Send projectId, key and a non-empty answer.', error_class: 'ValidationError' }); return; }
  try {
    const v = viewer(req);
    const out = await answerSectionNeed({ email: v.email }, body.data, answerDeps(v));
    res.status(out.status).json(out.body);
  } catch (err) { fail(res, 'gov_section_answer_failed', err, 'Could not save that answer.'); }
});

export default router;
