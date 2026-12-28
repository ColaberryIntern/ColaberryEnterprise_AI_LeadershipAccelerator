import fs from 'fs';
import path from 'path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../../config/database';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import {
  captureUploadErrorStatus, connectTempPaths, connectUpload, connectUploadDir, storeCapture, type StoredCapture,
} from '../../config/connectUpload';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import { extractCard, type CardExtraction } from '../../services/synapseConnect/cardExtractor';
import { transcribeNote, type NoteResult } from '../../services/synapseConnect/noteTranscriber';
import { captureVoiceOnly, type VoiceContact } from '../../services/synapseConnect/voiceContact';
import { getCurrentSource } from '../../services/synapseConnect/leadSourceService';
import { sendValidated } from '../campusRoutes';

/**
 * Synapse Connect capture API (SC5.5). Same guards and flag-gated mount as the sources and contacts APIs.
 *
 *   POST /api/admin/connect/captures?mode=card|note|voice   one file, field "file" (nginx: exact location, 26m)
 *        card  -> the photo stored without metadata, read by cardExtractor (fields with confidence; low marked)
 *        note  -> the recording stored, transcribed by noteTranscriber (editable text, or a text box with the reason)
 *        voice -> as note, plus voiceContact's contact (missing and ambiguous fields named)
 *   GET  /api/admin/connect/today                            today's counts (Central) for Ali's active source
 *
 * The reply carries a FILE REFERENCE relative to the uploads volume (photos/<uuid>.jpg or audio/<uuid>/note.<ext>),
 * never an absolute path; contactService accepts only that shape (CAPTURE_REF), so a client cannot point a contact at
 * another file. Nothing is saved as a contact here: the screen saves through POST /contacts after Ali checks it.
 *
 * Failure modes: over 25 MB 413, not a photo or recording 415 (the temp file always removed); a photo sent as a note
 * (or the reverse) 415; the model or transcriber failing is NOT an error here (the services return empty fields or a
 * text box with a reason, which the screen shows); anything else 500 without detail.
 */
const CAPTURES = '/api/admin/connect/captures';
const TODAY = '/api/admin/connect/today';
const modeQuery = z.object({ mode: z.enum(['card', 'note', 'voice']) }).strict();

export interface CaptureDeps {
  store: (tempPath: string) => Promise<StoredCapture>;
  extract: (photoPath: string, cid: string) => Promise<CardExtraction>;
  transcribe: (audioPath: string, cid: string) => Promise<NoteResult>;
  voiceOnly: (audioPath: string, cid: string) => Promise<{ note: NoteResult; contact: VoiceContact }>;
  today: (adminId: string | null) => Promise<{ source: string; connections: number; sent: number; interested: number }>;
  uploadsDir: () => string;
}

const TODAY_SQL = `
  SELECT COUNT(*) FILTER (WHERE duplicate_of IS NULL)::int AS connections,
         COUNT(*) FILTER (WHERE status IN ('sent', 'opened'))::int AS sent,
         COUNT(*) FILTER (WHERE status = 'opened')::int AS interested
  FROM connect_contacts
  WHERE field_lead_source_id = :source
    AND created_at >= (date_trunc('day', NOW() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago')`;

export const defaultCaptureDeps: CaptureDeps = {
  store: (p) => storeCapture(p),
  extract: (p, cid) => extractCard(p, cid),
  transcribe: (p, cid) => transcribeNote(p, cid),
  voiceOnly: (p, cid) => captureVoiceOnly(p, cid),
  today: async (adminId) => {
    const source = await getCurrentSource(adminId);
    const rows = await sequelize.query<{ connections: number; sent: number; interested: number }>(TODAY_SQL, { type: QueryTypes.SELECT, replacements: { source: source.id } });
    return { source: source.name, ...(rows[0] ?? { connections: 0, sent: 0, interested: 0 }) };
  },
  uploadsDir: () => connectUploadDir(),
};

/** The stored file's path relative to the uploads volume, with forward slashes. Pure. */
export function captureRef(stored: string, uploadsDir: string): string {
  return path.relative(uploadsDir, stored).split(path.sep).join('/');
}

const n = z.string().nullable();
const FieldView = z.object({ value: n, confidence: z.number(), low: z.boolean() }).strict();
const Fields = z.object({ name: FieldView, title: FieldView, company: FieldView, email: FieldView, phone: FieldView, website: FieldView, address: FieldView }).strict();
const Inferred = z.object({ value: n, inferred: z.literal(true) }).strict();
const NoteView = z.union([
  z.object({ kind: z.literal('transcript'), text: z.string(), seconds: z.number(), editable: z.literal(true) }).strict(),
  z.object({ kind: z.literal('text_box'), reason: z.string(), audioKept: z.literal(true) }).strict(),
]);
const CardReply = z.object({ mode: z.literal('card'), file_ref: z.string(), extraction: z.object({ fields: Fields, industry: Inferred, city: Inferred, source: z.enum(['model', 'empty']), reason: n }).strict() }).strict();
const NoteReply = z.object({ mode: z.literal('note'), file_ref: z.string(), note: NoteView }).strict();
const VoiceReply = z.object({ mode: z.literal('voice'), file_ref: z.string(), note: NoteView,
  contact: z.object({ fields: Fields, missing: z.array(z.string()), ambiguous: z.array(z.string()), industry: Inferred, city: Inferred, reason: n }).strict() }).strict();
const CaptureReply = z.union([CardReply, NoteReply, VoiceReply]);

const TodayResponse = z.object({ source: z.string(), connections: z.number().int(), sent: z.number().int(), interested: z.number().int() }).strict();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const adminIdOf = (req: Request): string | null => (req.admin?.sub && UUID.test(req.admin.sub) ? req.admin.sub : null);

async function removeTemps(req: Request): Promise<void> {
  await Promise.all(connectTempPaths(req).map((p) => fs.promises.rm(p, { force: true })));
}

export function createConnectCaptureRouter(deps: CaptureDeps = defaultCaptureDeps): Router {
  const router = Router();
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];
  const upload = (req: Request, res: Response, next: NextFunction) => connectUpload.single('file')(req, res, (err?: unknown) => {
    if (!err) return next();
    void removeTemps(req).then(() => {
      const status = captureUploadErrorStatus(err) ?? 400;
      res.status(status).json({ error: status === 413 ? 'That file is over 25 MB.' : 'Send one photo or recording as "file".' });
    });
  });

  /** The work for one upload, as a status and body. The temp files are removed BEFORE the reply is sent. */
  async function handle(req: Request, cid: string): Promise<{ status: number; body: unknown; validate?: boolean }> {
    const q = modeQuery.safeParse(req.query);
    if (!q.success || !req.file) return { status: 400, body: { error: 'Send one file and a mode of card, note or voice.' } };
    let stored: StoredCapture;
    try {
      stored = await deps.store(req.file.path);
    } catch (err) {
      const status = captureUploadErrorStatus(err);
      if (status) return { status, body: { error: 'That is not a photo or a voice recording we can read.' } };
      throw err;
    }
    const want = q.data.mode === 'card' ? 'photo' : 'audio';
    if (stored.kind !== want) {
      await fs.promises.rm(stored.path, { force: true });
      return { status: 415, body: { error: want === 'photo' ? 'Scan a card with a photo.' : 'Record a voice note for this.' } };
    }
    const ref = captureRef(stored.path, deps.uploadsDir());
    logConnect({ level: 'info', event: 'synapse_connect_capture_received', correlationId: cid, outcome: 'success', context: { mode: q.data.mode, bytes: stored.bytes } });
    if (q.data.mode === 'card') return { status: 201, validate: true, body: { mode: 'card', file_ref: ref, extraction: await deps.extract(stored.path, cid) } };
    if (q.data.mode === 'note') return { status: 201, validate: true, body: { mode: 'note', file_ref: ref, note: await deps.transcribe(stored.path, cid) } };
    const v = await deps.voiceOnly(stored.path, cid);
    return { status: 201, validate: true, body: { mode: 'voice', file_ref: ref, note: v.note, contact: v.contact } };
  }

  router.post(CAPTURES, ...guard, upload, async (req: Request, res: Response) => {
    const cid = correlationIdOf(res);
    let out: { status: number; body: unknown; validate?: boolean };
    try {
      out = await handle(req, cid);
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_capture_failed', correlationId: cid, outcome: 'failure', errorClass: (err as Error)?.name || 'UnknownError',
        context: { message: (err as Error)?.message?.slice(0, 200) } });
      out = { status: 500, body: { error: 'Something went wrong. Try again.' } };
    }
    await removeTemps(req);
    res.status(out.status);
    try {
      if (out.validate) sendValidated(res, CaptureReply, out.body as z.infer<typeof CaptureReply>, 'synapse_connect_capture');
      else res.json(out.body);
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_capture_failed', correlationId: cid, outcome: 'failure', errorClass: 'ContractViolation', context: { message: (err as Error)?.message?.slice(0, 200) } });
      res.status(500).json({ error: 'Something went wrong. Try again.' });
    }
  });

  router.get(TODAY, ...guard, async (req: Request, res: Response) => {
    try {
      sendValidated(res, TodayResponse, await deps.today(adminIdOf(req)), 'synapse_connect_today');
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_today_failed', correlationId: correlationIdOf(res), outcome: 'failure', errorClass: (err as Error)?.name || 'UnknownError' });
      res.status(500).json({ error: 'Something went wrong. Try again.' });
    }
  });

  return router;
}
