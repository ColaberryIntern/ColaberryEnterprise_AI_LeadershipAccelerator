import { Router, type Response } from 'express';
import { z } from 'zod';
import { sendValidated } from '../campusRoutes';
import { fail } from './boardRouteKit';
import type { RoomAccessContext } from '../../services/communityRooms/roomEntitlementService';
import { MessageRefused, myEnrollment, onlineFor, openConversation } from '../../services/board/boardOnline';

/**
 * Online now + direct messages in SYNAPSE (AB2.1, CC-20261205-sch1). Behind requireBoard.
 *
 *   GET  /api/board/online                    people this person may see (onlineNow rules), online first. Names, never emails.
 *   GET  /api/board/messages                  my DM conversations, with unread flags (the portal's own list)
 *   POST /api/board/messages/open {peerKey}   open or find the thread with someone in my Online now list (403 otherwise)
 *   GET  /api/board/messages/:roomId          the thread (the portal checks I am in it)
 *   POST /api/board/messages/:roomId {content}  send. A request can be pointed to with [capability:<uuid>]; SYNAPSE draws it as a live card.
 *   POST /api/board/messages/:roomId/read     mark read
 * A message never approves anything: there is no decision route here.
 */
const router = Router();
const ctxOf = (me: { id: string; cohortId: string | null }): RoomAccessContext => ({ enrollmentId: me.id, cohortId: me.cohortId, isAdmin: false });
const Room = z.string().uuid();
const OnlineOut = z.object({ people: z.array(z.object({ peerKey: z.string().nullable(), name: z.string(), relation: z.string(),
  kind: z.enum(['employee', 'intern', 'other']), status: z.enum(['active', 'live', 'offline']), lastSeen: z.string().nullable() }).strict()) }).strict();
const ConversationsOut = z.object({ conversations: z.array(z.object({ roomId: z.string(), peerKey: z.string().nullable(), peerName: z.string(),
  lastMessage: z.string(), lastAt: z.string(), unread: z.boolean() }).strict()), unread: z.number().int().min(0) }).strict();
const ThreadOut = z.object({ messages: z.array(z.object({ content: z.string(), at: z.string().nullable(), mine: z.boolean() }).strict()) }).strict();

function refused(res: Response, err: unknown, event: string): void {
  if (err instanceof MessageRefused) { res.status(err.status).json({ error: err.message, error_class: 'MessageRefused' }); return; }
  if ((err as Error)?.name === 'DmError') { res.status(400).json({ error: (err as Error).message, error_class: 'DmError' }); return; }
  // The room services tag their refusals with error_class (participantRoutes.communityErrorStatus reads the same field).
  const cls = (err as { error_class?: string })?.error_class;
  if (cls === 'ForbiddenError' || cls === 'NotFoundError') { res.status(403).json({ error: 'That conversation is not yours.', error_class: 'NotYourConversation' }); return; }
  if (cls === 'ValidationError') { res.status(400).json({ error: (err as Error).message, error_class: 'ValidationError' }); return; }
  fail(res, err, event);
}

router.get('/api/board/online', async (req, res) => {
  try { const { people } = await onlineFor(req.board!); sendValidated(res, OnlineOut, { people }, 'board_online'); } catch (err) { refused(res, err, 'board_online_failed'); }
});

router.get('/api/board/messages', async (req, res) => {
  try {
    const me = await myEnrollment(req.board!);
    const { listConversations } = await import('../../services/communityRooms/dmService');
    const conversations = (await listConversations(me.id)).slice(0, 50).map((c) => ({ roomId: String(c.roomId), peerKey: c.peerId == null ? null : String(c.peerId),
      peerName: String(c.peerName ?? ''), lastMessage: String(c.lastMessage ?? '').slice(0, 300), lastAt: new Date(c.lastAt).toISOString(), unread: !!c.unread }));
    sendValidated(res, ConversationsOut, { conversations, unread: conversations.filter((c) => c.unread).length }, 'board_messages');
  } catch (err) { refused(res, err, 'board_messages_failed'); }
});

router.post('/api/board/messages/open', async (req, res) => {
  const b = z.object({ peerKey: z.string().uuid() }).strict().safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Pick someone from Online now.' }); return; }
  try {
    const peerEmail = (await onlineFor(req.board!)).emailByPeer.get(b.data.peerKey);
    if (!peerEmail) { res.status(403).json({ error: 'You can message only the people in your Online now list.', error_class: 'NotInYourList' }); return; }
    res.json(await openConversation(req.board!, b.data.peerKey, peerEmail));
  } catch (err) { refused(res, err, 'board_messages_open_failed'); }
});

router.get('/api/board/messages/:roomId', async (req, res) => {
  const r = Room.safeParse(req.params.roomId);
  if (!r.success) { res.status(400).json({ error: 'Invalid conversation.' }); return; }
  try {
    const me = await myEnrollment(req.board!);
    const { listDmMessages } = await import('../../services/communityRooms/dmService');
    // Only what SYNAPSE draws: the text, when, and whether I wrote it. No other person's enrollment id goes back.
    const out = await listDmMessages(ctxOf(me), r.data);
    const messages = ((out.messages || []) as Array<{ enrollment_id?: string; content?: string; created_at?: Date | string }>).slice(-100)
      .map((m) => ({ content: String(m.content ?? '').slice(0, 4000), at: m.created_at ? new Date(m.created_at).toISOString() : null, mine: m.enrollment_id === me.id }));
    sendValidated(res, ThreadOut, { messages }, 'board_messages_thread');
  } catch (err) { refused(res, err, 'board_messages_read_failed'); }
});

router.post('/api/board/messages/:roomId', async (req, res) => {
  const r = Room.safeParse(req.params.roomId), b = z.object({ content: z.string().trim().min(1).max(4000) }).strict().safeParse(req.body);
  if (!r.success || !b.success) { res.status(400).json({ error: 'Write a message (up to 4,000 characters).' }); return; }
  try {
    const me = await myEnrollment(req.board!);
    const { sendDmMessage } = await import('../../services/communityRooms/dmService');
    const message = await sendDmMessage(ctxOf(me), r.data, b.data.content, []);
    res.status(201).json({ id: String((message as { id?: unknown }).id ?? '') });
  } catch (err) { refused(res, err, 'board_messages_send_failed'); }
});

router.post('/api/board/messages/:roomId/read', async (req, res) => {
  const r = Room.safeParse(req.params.roomId);
  if (!r.success) { res.status(400).json({ error: 'Invalid conversation.' }); return; }
  try {
    const me = await myEnrollment(req.board!);
    const { markDmRead } = await import('../../services/communityRooms/dmService');
    await markDmRead(me.id, r.data);
    res.json({ ok: true });
  } catch (err) { refused(res, err, 'board_messages_mark_failed'); }
});

export default router;
