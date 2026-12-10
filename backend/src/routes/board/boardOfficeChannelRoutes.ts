import { Router, type Response } from 'express';
import { z } from 'zod';
import { MessageRefused, myEnrollment } from '../../services/board/boardOnline';
import { sqlOfficeRoomStore } from '../../services/board/officeRooms';
import { OfficeChannelError, MAX_TEXT, liveMessagePort, listChannel, postChannel, sqlChannelRoomStore, sqlClaimStore, type ChannelDeps } from '../../services/board/officeChannels';
import { sendValidated } from '../campusRoutes';
import { failOffice, officeViewer } from './boardOfficeRoutes';
import { officeLog, type OfficeCtx } from './officeLog';

/**
 * Office text channels as chat in SYNAPSE (WC2.2, CC-20261205-sch1). Behind requireBoard (401).
 *
 *   GET  /api/board/office/channels/:key/messages          the newest 100 messages (403 audience, 404 unknown or hidden)
 *   POST /api/board/office/channels/:key/messages {text, clientId}   post once per clientId (200, duplicate:true on a replay;
 *        409 while the first attempt is in flight or when the id belongs to someone else)
 * The unread count is the extension's (a local cursor per channel, like School Connect); there is no server read state.
 */
const Key = z.string().regex(/^[a-z0-9-]{1,60}$/);
const PostIn = z.object({ text: z.string().trim().min(1).max(MAX_TEXT), clientId: z.string().uuid() }).strict();
const MessagesOut = z.object({ key: z.string(), name: z.string(), messages: z.array(z.object({ id: z.string(), sender: z.string(), text: z.string(),
  at: z.string().nullable(), mine: z.boolean() }).strict()) }).strict();
const PostOut = z.object({ id: z.string(), duplicate: z.boolean() }).strict();

const ctxOf = (res: Response) => res.locals.officeCtx as OfficeCtx | undefined;

function refuse(res: Response, err: unknown, event: string): void {
  if (err instanceof OfficeChannelError) {
    officeLog(ctxOf(res), 'warn', event, err.errorClass);
    res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return;
  }
  if (err instanceof MessageRefused) { officeLog(ctxOf(res), 'warn', event, 'MessageRefused'); res.status(err.status).json({ error: err.message, error_class: 'MessageRefused' }); return; }
  if ((err as { error_class?: string })?.error_class === 'ValidationError') { res.status(400).json({ error: (err as Error).message, error_class: 'ValidationError' }); return; }
  failOffice(res, err, event);
}

export function officeChannelRoutes(deps: ChannelDeps): Router {
  const router = Router();
  router.get('/api/board/office/channels/:key/messages', async (req, res) => {
    if (!officeViewer(req, res)) return;
    const k = Key.safeParse(req.params.key);
    if (!k.success) { res.status(404).json({ error: 'That channel does not exist.', error_class: 'NoSuchChannel' }); return; }
    try { sendValidated(res, MessagesOut, await listChannel(req.board!, k.data, deps), 'board_office_channel_read'); }
    catch (err) { refuse(res, err, 'board_office_channel_read_failed'); }
  });

  router.post('/api/board/office/channels/:key/messages', async (req, res) => {
    if (!officeViewer(req, res)) return;
    const k = Key.safeParse(req.params.key), b = PostIn.safeParse(req.body);
    if (!k.success) { res.status(404).json({ error: 'That channel does not exist.', error_class: 'NoSuchChannel' }); return; }
    if (!b.success) { res.status(400).json({ error: 'Write a message (up to 4,000 characters).', error_class: 'ValidationError' }); return; }
    try {
      const out = await postChannel(req.board!, k.data, b.data.text, b.data.clientId, deps);
      officeLog(ctxOf(res), 'info', 'board_office_channel_post', undefined, { duplicate: out.duplicate });
      sendValidated(res, PostOut, out, 'board_office_channel_post');
    } catch (err) { refuse(res, err, 'board_office_channel_post_failed'); }
  });
  return router;
}

export default officeChannelRoutes({ rooms: sqlOfficeRoomStore, roomStore: sqlChannelRoomStore, messages: liveMessagePort, claims: sqlClaimStore, enrollment: myEnrollment });
