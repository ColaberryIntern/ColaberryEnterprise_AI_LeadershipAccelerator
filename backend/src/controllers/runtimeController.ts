/**
 * runtimeController — participant HTTP boundary for the Learning Runtime.
 * enrollmentId = req.participant.sub. The Runtime consumes the frozen Timeline/
 * Composer/progression; it never edits curriculum.
 */
import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { openCard, completeActivity, readinessSummary, cardContext } from '../services/runtime/runtimeService';
import { recordWatchBeat, getWatchVerdict } from '../services/runtime/watchProgressService';
import { recordReadBeat, collectBlog } from '../services/runtime/blogReadGateService';
import { recordMediaBeat, getMediaVerdict, collectMedia } from '../services/runtime/ambientMediaGateService';
import { getBlogReader } from '../services/blog/blogReaderService';
import { recordDwellBeat } from '../services/runtime/cardDwellService';
import { coach, reflectionPrompts, MentorMode } from '../services/runtime/mentorService';
import { attachmentsSchema } from '../services/agents/tools/attachmentSchema';
import { getNudge } from '../services/runtime/mentorNudgeService';
import { evaluatePrompt } from '../services/runtime/promptLabRuntime';
import { listNotes, createNote, deleteNote } from '../services/runtime/notebookService';
import { getSurvey, saveSurvey } from '../services/runtime/surveyResponseService';
import { getWeekReview, saveReflectionSignals } from '../services/runtime/weekReviewService';
import { getRitualWall, submitRitualPost } from '../services/runtime/peerWinsService';
import { toggleLike } from '../services/communityService';
import { getAssessment, submitAssessment, sectionResultsSummary } from '../services/runtime/assessmentService';
import {
  getState as architectState, advance as architectAdvance, saveInterview as architectSaveInterview,
  evaluate as architectEvaluate, complete as architectComplete, getLedger as architectLedger,
} from '../services/runtime/architectMindsetService';
import { ensureFreshContent } from '../services/timeline/cardContentService';
import { uploadCertificate, getCertificateFile } from '../services/runtime/certificateService';
import { submitBadgeLink, getBadgeLinkStatus } from '../services/runtime/badgeLinkService';
import { uploadFieldGuide, getFieldGuideStatus } from '../services/runtime/fieldGuideService';
import { uploadBuildArtifact } from '../services/runtime/buildArtifactService';
import { submitClaudeStudio, getClaudeStudioStatus } from '../services/runtime/claudeStudioService';
import fs from 'fs/promises';

function fail(res: Response, err: any, next: NextFunction) {
  if (err instanceof z.ZodError) return res.status(400).json({ error: 'Invalid input', issues: err.issues });
  if (err && typeof err.status === 'number') return res.status(err.status).json({ error: err.message });
  return next(err);
}
const eid = (req: Request) => req.participant!.sub;

export async function handleOpenCard(req: Request, res: Response, next: NextFunction) {
  // Read-only "view as": open the card for viewing but never create a progress
  // row (which would mark the member as having started it).
  try { res.json(await openCard(eid(req), String(req.params.cardId), { readOnly: !!req.participant?.read_only })); } catch (e) { fail(res, e, next); }
}

// `attachments` = ids of files the student handed the mentor on this turn
// (read_attachments tool). Same contract as the project workspace's mentor
// route, so both surfaces post identical bodies.
const mentorSchema = z.object({ mode: z.enum(['ask', 'hint', 'explain', 'review']).default('ask'), message: z.string().default(''), history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })).optional(), attachments: attachmentsSchema });
export async function handleMentor(req: Request, res: Response, next: NextFunction) {
  try {
    const b = mentorSchema.parse(req.body || {});
    const ctx = await cardContext(String(req.params.cardId));
    res.json(await coach(eid(req), ctx, b.mode as MentorMode, b.message, b.history || [], b.attachments || []));
  } catch (e) { fail(res, e, next); }
}

// Proactive nudge: on card open, if the student looks stuck, the mentor offers
// help unprompted. Read-only + fail-safe; returns { struggling, reasons, message }.
export async function handleNudge(req: Request, res: Response, next: NextFunction) {
  try { res.json(await getNudge(eid(req), String(req.params.cardId))); } catch (e) { fail(res, e, next); }
}

export async function handleReflection(req: Request, res: Response, next: NextFunction) {
  try {
    const ctx = await cardContext(String(req.params.cardId));
    // The reflection sits after the section's Evaluation + Survey — feed their
    // results in so the questions help the student make sense of them.
    const results = await sectionResultsSummary(eid(req), (ctx as any).program_id, (ctx as any).week);
    res.json(await reflectionPrompts(ctx, results));
  } catch (e) { fail(res, e, next); }
}
// The first student to open a card whose content is missing or >30 days old
// regenerates it once (class-wide); the fresh copy then lasts 30 days.
export async function handleEnsureContent(req: Request, res: Response, next: NextFunction) {
  try { res.json(await ensureFreshContent(String(req.params.cardId))); } catch (e) { fail(res, e, next); }
}

// Anthropic Skills Course: verify the uploaded certificate is real (AI check).
// Valid → the client completes the card; invalid → a clear reason to retry.
export async function handleUploadCertificate(req: Request, res: Response, next: NextFunction) {
  try {
    const file = (req as any).file;
    if (!file) { res.status(400).json({ error: 'No certificate file uploaded.' }); return; }
    res.json(await uploadCertificate(eid(req), String(req.params.cardId), file));
  } catch (e) { fail(res, e, next); }
}

// Serve THIS student's co-branded (Colaberry-logo) certificate image for download/share.
export async function handleGetCertificate(req: Request, res: Response, next: NextFunction) {
  try {
    const cert = await getCertificateFile(eid(req), String(req.params.cardId));
    if (!cert) { res.status(404).json({ error: 'No certificate on file yet.' }); return; }
    const buf = await fs.readFile(cert.path);
    res.setHeader('Content-Type', cert.mime);
    res.setHeader('Content-Disposition', `inline; filename="${cert.download}"`);
    res.send(buf);
  } catch (e) { fail(res, e, next); }
}

// Claude Academy badge LINK: the public /verify/<code> page from the badge's
// "Copy link" button. Recorded beside the uploaded badge as evidence a reviewer
// can open on Anthropic's own domain. It does NOT complete the card - we never
// fetch it, so on its own it is weaker proof than the AI-checked upload.
const badgeLinkSchema = z.object({ url: z.string().min(1, 'Paste your badge link to continue.') });

export async function handleSubmitBadgeLink(req: Request, res: Response, next: NextFunction) {
  try {
    const { url } = badgeLinkSchema.parse(req.body || {});
    res.json(await submitBadgeLink(eid(req), String(req.params.cardId), url));
  } catch (e) { fail(res, e, next); }
}

export async function handleGetBadgeLink(req: Request, res: Response, next: NextFunction) {
  try { res.json(await getBadgeLinkStatus(eid(req), String(req.params.cardId))); } catch (e) { fail(res, e, next); }
}

// Deep Dive Field Guide: the student uploads the .html they built in Claude Code.
// Stores it as a portfolio artifact + awards a one-time 100-point bonus. GET = status.
export async function handleUploadFieldGuide(req: Request, res: Response, next: NextFunction) {
  try {
    const file = (req as any).file;
    if (!file) { res.status(400).json({ error: 'No Field Guide file uploaded.' }); return; }
    res.json(await uploadFieldGuide(eid(req), String(req.params.cardId), file));
  } catch (e) { fail(res, e, next); }
}
export async function handleGetFieldGuide(req: Request, res: Response, next: NextFunction) {
  try { res.json(await getFieldGuideStatus(eid(req), String(req.params.cardId))); } catch (e) { fail(res, e, next); }
}

// Build Artifact(s) Lab: the student uploads the document they built in Claude
// Code. It is stored as a PortfolioArtifact linked to (enrollment, card) so it
// lands in the portfolio + is available for instructor review. The client then
// completes the card (points on the first build; completion is idempotent).
export async function handleBuildArtifactUpload(req: Request, res: Response, next: NextFunction) {
  try {
    // Multer puts the non-file multipart fields on req.body. They are the
    // student's own selection, so they are recorded, never trusted as
    // instruction, and length-capped in the service.
    const body = (req.body || {}) as { project_label?: string; is_sample?: string };
    res.json(await uploadBuildArtifact(eid(req), String(req.params.cardId), (req as any).file, {
      project_label: body.project_label,
      is_sample: body.is_sample as unknown as boolean,
    }));
  } catch (e) { fail(res, e, next); }
}

// Claude Studio: the student did the work in their OWN Claude.ai account and
// submits the Artifact link, the stages they completed, their self-checks, and
// their written reflection. We never receive their conversations, prompts, or
// Project sources — see claudeStudioService for the privacy contract.
const claudeStudioSchema = z.object({
  artifact_url: z.string().min(1).max(2048),
  project_proof_url: z.string().max(2048).nullable().optional(),
  stages_completed: z.array(z.string().max(20)).max(8),
  checks_confirmed: z.array(z.number().int().min(0).max(50)).max(50),
  checks_total: z.number().int().min(0).max(50),
  reflection: z.string().min(1).max(8000),
  ai_disclosure: z.string().max(2000).nullable().optional(),
});

export async function handleClaudeStudioSubmit(req: Request, res: Response, next: NextFunction) {
  try {
    const body = claudeStudioSchema.parse(req.body || {});
    res.json(await submitClaudeStudio(eid(req), String(req.params.cardId), body));
  } catch (e) { fail(res, e, next); }
}

export async function handleClaudeStudioStatus(req: Request, res: Response, next: NextFunction) {
  try { res.json(await getClaudeStudioStatus(eid(req), String(req.params.cardId))); } catch (e) { fail(res, e, next); }
}

const labSchema = z.object({ prompt: z.string().min(1), output: z.string().optional() });
export async function handlePromptLab(req: Request, res: Response, next: NextFunction) {
  try {
    const b = labSchema.parse(req.body || {});
    res.json(await evaluatePrompt(await cardContext(String(req.params.cardId)), b.prompt, b.output));
  } catch (e) { fail(res, e, next); }
}

const completeSchema = z.object({ work: z.string().optional(), reflection: z.string().optional() });
const watchBeatSchema = z.object({
  delta_s: z.number().min(0).max(600),
  position_s: z.number().min(0).nullable().optional(),
  duration_s: z.number().min(0).nullable().optional(),
  provider: z.string().max(32).nullable().optional(),
});

/** POST /api/portal/runtime/cards/:cardId/watch — throttled watch heartbeat.
 *  Returns { watched_pct, required_pct, met } so the UI can sync the gate. */
export async function handleWatchBeat(req: Request, res: Response, next: NextFunction) {
  try {
    const beat = watchBeatSchema.parse(req.body);
    res.json(await recordWatchBeat(eid(req), String(req.params.cardId), beat));
  } catch (err) { fail(res, err, next); }
}

/** GET /api/portal/runtime/cards/:cardId/watch — current watch verdict, no write.
 *  The UI reads it on open so Mark complete starts dimmed until the bar is met. */
export async function handleWatchVerdict(req: Request, res: Response, next: NextFunction) {
  try { res.json(await getWatchVerdict(eid(req), String(req.params.cardId))); } catch (err) { fail(res, err, next); }
}

const readBeatSchema = z.object({ delta_s: z.number().min(0).max(600) });
const blogIdSchema = z.string().uuid();

/** POST /api/portal/runtime/today/blog/:blogId/read — throttled read heartbeat for
 *  the blog 2-minute read gate. Returns { read_s, required_s, met }. */
export async function handleBlogReadBeat(req: Request, res: Response, next: NextFunction) {
  try {
    const blogId = blogIdSchema.parse(req.params.blogId);
    const beat = readBeatSchema.parse(req.body);
    res.json(await recordReadBeat(eid(req), blogId, beat));
  } catch (err) { fail(res, err, next); }
}

/** POST /api/portal/runtime/today/blog/:blogId/collect — award blog points once the
 *  read gate is met (422 otherwise). Idempotent per blog. */
export async function handleBlogCollect(req: Request, res: Response, next: NextFunction) {
  try {
    const blogId = blogIdSchema.parse(req.params.blogId);
    res.json(await collectBlog(eid(req), blogId));
  } catch (err) { fail(res, err, next); }
}

// ── Ambient media (podcast / testimonial) listen-to-earn ────────────────────
// Same three-step shape as blogs and card videos: beat → verdict → collect.
// The media id is the provider's id from the feed ref (`podcast:<id>`); it is
// not a uuid for every provider, so it is bounded, not shape-checked.
const mediaKindSchema = z.enum(['podcast', 'testimonial']);
const mediaIdSchema = z.string().min(1).max(200).regex(/^[A-Za-z0-9_.:-]+$/, 'Invalid media id');

/** POST /api/portal/runtime/today/media/:kind/:id/watch — record a playback beat. */
export async function handleMediaBeat(req: Request, res: Response, next: NextFunction) {
  try {
    const kind = mediaKindSchema.parse(req.params.kind);
    const id = mediaIdSchema.parse(req.params.id);
    const beat = watchBeatSchema.parse(req.body);
    res.json(await recordMediaBeat(eid(req), kind, id, beat));
  } catch (err) { fail(res, err, next); }
}

/** GET /api/portal/runtime/today/media/:kind/:id/watch — current verdict, no write. */
export async function handleMediaVerdict(req: Request, res: Response, next: NextFunction) {
  try {
    const kind = mediaKindSchema.parse(req.params.kind);
    const id = mediaIdSchema.parse(req.params.id);
    res.json(await getMediaVerdict(eid(req), kind, id));
  } catch (err) { fail(res, err, next); }
}

/** POST /api/portal/runtime/today/media/:kind/:id/collect — award once the 75% bar
 *  is met (422 otherwise). Idempotent per (student, media item). */
export async function handleMediaCollect(req: Request, res: Response, next: NextFunction) {
  try {
    const kind = mediaKindSchema.parse(req.params.kind);
    const id = mediaIdSchema.parse(req.params.id);
    res.json(await collectMedia(eid(req), kind, id));
  } catch (err) { fail(res, err, next); }
}

/** GET /api/portal/runtime/today/blog/:blogId/reader — the post's article, fetched +
 *  sanitized server-side for in-Workspace reading (the training site refuses to be
 *  iframed). Fail-soft: { ok:false, source_url } lets the client fall back to the link. */
export async function handleBlogReader(req: Request, res: Response, next: NextFunction) {
  try {
    const blogId = blogIdSchema.parse(req.params.blogId);
    res.json(await getBlogReader(blogId));
  } catch (err) { fail(res, err, next); }
}

/** POST /api/portal/runtime/cards/:cardId/dwell — heartbeat for the generic dwell
 *  gate (passive-content types). Returns { dwell_s, required_s, met }. */
export async function handleDwellBeat(req: Request, res: Response, next: NextFunction) {
  try {
    const beat = readBeatSchema.parse(req.body);
    res.json(await recordDwellBeat(eid(req), String(req.params.cardId), beat));
  } catch (err) { fail(res, err, next); }
}

export async function handleComplete(req: Request, res: Response, next: NextFunction) {
  try { res.json(await completeActivity(eid(req), String(req.params.cardId), completeSchema.parse(req.body || {}))); } catch (e) { fail(res, e, next); }
}

export async function handleReadiness(req: Request, res: Response, next: NextFunction) {
  try { res.json(await readinessSummary(eid(req))); } catch (e) { fail(res, e, next); }
}

// weekly feedback survey — capture + store the student's answers
export async function handleGetSurvey(req: Request, res: Response, next: NextFunction) {
  try { res.json(await getSurvey(eid(req), String(req.params.cardId))); } catch (e) { fail(res, e, next); }
}
export async function handleSaveSurvey(req: Request, res: Response, next: NextFunction) {
  try { res.json(await saveSurvey(eid(req), String(req.params.cardId), req.body || {})); } catch (e) { fail(res, e, next); }
}

// Week in Review (reflection) — the PER-STUDENT data behind the weekly reflection
// panel (real completions, scores, survey, skill deltas, saved signals), and the
// upsert of the strategic signals the student captures (readiness/application/direction).
export async function handleGetWeekReview(req: Request, res: Response, next: NextFunction) {
  try { res.json(await getWeekReview(eid(req), String(req.params.cardId))); } catch (e) { fail(res, e, next); }
}
const reflectionSignalsSchema = z.object({
  readiness: z.number().int().min(1).max(5).nullable().optional(),
  application: z.string().max(64).nullable().optional(),
  application_text: z.string().max(1000).nullable().optional(),
  direction: z.string().max(64).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
});
export async function handleSaveReflectionSignals(req: Request, res: Response, next: NextFunction) {
  try {
    const body = reflectionSignalsSchema.parse(req.body || {});
    res.json(await saveReflectionSignals(eid(req), String(req.params.cardId), body));
  } catch (e) { fail(res, e, next); }
}

// Community Rituals (community_discussion) — read the week's ritual + the cohort
// wall for a card, post/edit your own guided answer, and cheer a classmate's.
// Field values are ritual-specific (see communityRituals.ts); the service validates
// required fields against the resolved ritual, so the schema here is intentionally open.
const submitRitualSchema = z.object({
  values: z.record(z.string(), z.union([z.string(), z.array(z.string())])).default({}),
});
export async function handleGetPeerWins(req: Request, res: Response, next: NextFunction) {
  try { res.json(await getRitualWall(eid(req), String(req.params.cardId))); } catch (e) { fail(res, e, next); }
}
export async function handleSubmitWin(req: Request, res: Response, next: NextFunction) {
  try { res.json(await submitRitualPost(eid(req), String(req.params.cardId), submitRitualSchema.parse(req.body || {}).values)); } catch (e) { fail(res, e, next); }
}
export async function handleCheerWin(req: Request, res: Response, next: NextFunction) {
  try { res.json(await toggleLike(eid(req), 'post', String(req.params.winId))); } catch (e) { fail(res, e, next); }
}

// Knowledge Check (quiz) + Evaluation — load questions (no answers leaked) / submit + score
const submitAssessmentSchema = z.object({
  responses: z.array(z.object({
    index: z.number().int(),
    selected_index: z.number().int().nullable(),
    time_ms: z.number().nullable().optional(),
  })).default([]),
  duration_ms: z.number().nullable().optional(),
  started_at: z.string().nullable().optional(),
});
export async function handleGetAssessment(req: Request, res: Response, next: NextFunction) {
  try { res.json(await getAssessment(eid(req), String(req.params.cardId))); } catch (e) { fail(res, e, next); }
}
export async function handleSubmitAssessment(req: Request, res: Response, next: NextFunction) {
  try { res.json(await submitAssessment(eid(req), String(req.params.cardId), submitAssessmentSchema.parse(req.body || {}))); } catch (e) { fail(res, e, next); }
}

// ── Architect Time Machine (curriculum type: architect_mindset) ──────────────
// A gap-aware error responder: gate/transition failures carry `code`/`gaps`/
// `questions` so the client can show exactly what remains (fail() sends only the message).
function failArchitect(res: Response, err: any, next: NextFunction) {
  if (err instanceof z.ZodError) return res.status(400).json({ error: 'Invalid input', issues: err.issues });
  if (err && typeof err.status === 'number') return res.status(err.status).json({ error: err.message, code: err.code, gaps: err.gaps, questions: err.questions });
  return next(err);
}
const architectAdvanceSchema = z.object({ to: z.string().min(1), patch: z.record(z.string(), z.any()).optional() });
const architectInterviewSchema = z.object({ part: z.union([z.literal(1), z.literal(2)]), answers: z.record(z.string(), z.any()).default({}) });

export async function handleArchitectState(req: Request, res: Response, next: NextFunction) {
  try { res.json(await architectState(eid(req), String(req.params.cardId))); } catch (e) { failArchitect(res, e, next); }
}
export async function handleArchitectAdvance(req: Request, res: Response, next: NextFunction) {
  try { res.json(await architectAdvance(eid(req), String(req.params.cardId), architectAdvanceSchema.parse(req.body || {}))); } catch (e) { failArchitect(res, e, next); }
}
export async function handleArchitectInterview(req: Request, res: Response, next: NextFunction) {
  try { res.json(await architectSaveInterview(eid(req), String(req.params.cardId), architectInterviewSchema.parse(req.body || {}) as any)); } catch (e) { failArchitect(res, e, next); }
}
export async function handleArchitectEvaluate(req: Request, res: Response, next: NextFunction) {
  try { res.json(await architectEvaluate(eid(req), String(req.params.cardId))); } catch (e) { failArchitect(res, e, next); }
}
export async function handleArchitectComplete(req: Request, res: Response, next: NextFunction) {
  try { res.json(await architectComplete(eid(req), String(req.params.cardId))); } catch (e) { failArchitect(res, e, next); }
}
export async function handleArchitectLedger(req: Request, res: Response, next: NextFunction) {
  try { res.json({ ledger: await architectLedger(eid(req)) }); } catch (e) { failArchitect(res, e, next); }
}

// notebook
export async function handleListNotes(req: Request, res: Response, next: NextFunction) {
  try { res.json({ notes: await listNotes(eid(req), { kind: req.query.kind as string, q: req.query.q as string }) }); } catch (e) { fail(res, e, next); }
}
export async function handleCreateNote(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await createNote(eid(req), req.body || {})); } catch (e) { fail(res, e, next); }
}
export async function handleDeleteNote(req: Request, res: Response, next: NextFunction) {
  try { res.json(await deleteNote(eid(req), String(req.params.id))); } catch (e) { fail(res, e, next); }
}
