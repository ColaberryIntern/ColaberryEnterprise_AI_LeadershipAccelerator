import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { sequelizeProgramStore, type ProgramView } from '../services/brandContent/programStore';
import { WorkflowError } from '../services/content/contentWorkflowService';
import {
  defaultTranscriptDeps, getTranscript, requestTranscript, retryTranscript, transcriptStates, type TranscriptDeps,
} from '../services/brandContent/mediaTranscripts';
import { TRANSCRIPT_PROVIDERS, TRANSCRIPT_STATUSES } from '../services/brandContent/transcriptRules';
import type { QueueAccess } from './brandContentQueueRouter';
import { logFailure, sendValidated } from './campusRoutes';

/**
 * Brand video transcripts over HTTP (BE5.2), mounted beside the video library on both surfaces:
 *   admin  /api/admin/marketing/brand-content/videos   (requireAdmin)
 *   board  /api/board/brand-engine/videos              (requireBoard; SYNAPSE)
 *
 *   GET  <base>/transcripts?brandId=                 -> { transcripts: TranscriptState[] }  (status per video)
 *   GET  <base>/:videoId/transcript?brandId=         -> { transcript: TranscriptView | null }
 *   POST <base>/:videoId/transcript?brandId=         -> 202 { transcript, already }  (queues; 200 when it existed)
 *   POST <base>/:videoId/transcript/retry?brandId=   -> 202 { transcript }  (409 when it cannot be retried)
 *
 * Nothing here transcribes: a request writes a queued row and the BrandTranscripts cron does the work, so no
 * request waits minutes on Zoom or OpenAI. Access is the queue's: only the brand's approver. Answers: 400 bad
 * input, 403 not the approver, 404 no program or no such video, 409 not retryable, 500 logged with nothing leaked.
 */
const Query = z.object({ brandId: z.string().uuid() }).strict();
const VideoId = z.string().uuid();

const StateOut = z.object({
  video_id: z.string(), provider: z.enum(TRANSCRIPT_PROVIDERS), status: z.enum(TRANSCRIPT_STATUSES),
  error_class: z.string().nullable(), attempts: z.number(), can_retry: z.boolean(), duration_s: z.number().nullable(),
}).strict();
const SegmentOut = z.object({ start_s: z.number(), end_s: z.number(), speaker: z.string().nullable(), text: z.string() }).strict();
const ViewOut = StateOut.extend({ segments: z.array(SegmentOut), text: z.string() }).strict();
const ListOut = z.object({ transcripts: z.array(StateOut) }).strict();
const GetOut = z.object({ transcript: ViewOut.nullable() }).strict();
const RequestOut = z.object({ transcript: ViewOut, already: z.boolean() }).strict();
const RetryOut = z.object({ transcript: ViewOut }).strict();

export function makeTranscriptsRouter(
  base: string,
  guard: RequestHandler,
  access: QueueAccess,
  surface: 'admin' | 'board',
  deps: () => TranscriptDeps = defaultTranscriptDeps,
  programFor: (brandId: string) => Promise<ProgramView | null> = (b) => sequelizeProgramStore.getByBrand(b),
): Router {
  const router = Router();
  const event = (e: string) => `brand_transcripts_${surface}_${e}`;

  async function front(req: Request, res: Response): Promise<ProgramView | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID' }); return null; }
    const program = await programFor(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return null; }
    if (!(await access.actorFor(req, program))) { res.status(403).json({ error: 'Only the approver of this brand can use its videos' }); return null; }
    return program;
  }

  function refuse(res: Response, err: unknown, name: string): void {
    if (err instanceof WorkflowError && err.status < 500) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
    logFailure(event(`${name}_failed`), err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not do that. Reload to see the transcript, then try again.' });
  }

  function videoId(req: Request, res: Response): string | null {
    const id = VideoId.safeParse(req.params.videoId);
    if (!id.success) { res.status(400).json({ error: 'videoId must be a UUID', error_class: 'ValidationError' }); return null; }
    return id.data;
  }

  router.get(`${base}/transcripts`, guard, async (req, res) => {
    try {
      const program = await front(req, res);
      if (!program) return;
      sendValidated(res, ListOut, { transcripts: await transcriptStates(program, deps()) }, event('list'));
    } catch (err) { refuse(res, err, 'list'); }
  });

  router.get(`${base}/:videoId/transcript`, guard, async (req, res) => {
    try {
      const id = videoId(req, res);
      if (!id) return;
      const program = await front(req, res);
      if (!program) return;
      sendValidated(res, GetOut, { transcript: await getTranscript(program, id, deps()) }, event('get'));
    } catch (err) { refuse(res, err, 'get'); }
  });

  router.post(`${base}/:videoId/transcript`, guard, async (req, res) => {
    try {
      const id = videoId(req, res);
      if (!id) return;
      const program = await front(req, res);
      if (!program) return;
      const out = await requestTranscript(program, id, deps());
      res.status(out.already ? 200 : 202);
      sendValidated(res, RequestOut, out, event('request'));
    } catch (err) { refuse(res, err, 'request'); }
  });

  router.post(`${base}/:videoId/transcript/retry`, guard, async (req, res) => {
    try {
      const id = videoId(req, res);
      if (!id) return;
      const program = await front(req, res);
      if (!program) return;
      const transcript = await retryTranscript(program, id, deps());
      res.status(202);
      sendValidated(res, RetryOut, { transcript }, event('retry'));
    } catch (err) { refuse(res, err, 'retry'); }
  });

  return router;
}
