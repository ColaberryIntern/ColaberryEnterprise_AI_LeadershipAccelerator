import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { isCoryAuthorizedIdentity } from '../../middlewares/authMiddleware';
import { officeAudienceOf, officeFor, sqlOfficeRoomStore, type LiveInputs, type OfficeRoomStore, type Viewer } from '../../services/board/officeRooms';
import { officeGatewayHealth, type GatewayHealth } from '../../services/discord/officeGateway';
import { sendValidated } from '../campusRoutes';
import { fail } from './boardRouteKit';
import { officeCtx, officeLog, type OfficeCtx } from './officeLog';
import { savedGuildId } from '../../services/discord/officeBotConfig';

/**
 * Work Connect office (WC1.1, CC-20261205-sch1). Behind requireBoard (401 without a board sign-in).
 *
 *   GET /api/board/office                          the rooms this person may see, by category, each with its Join link.
 *                                                  Staff: every room that is not hidden. Intern: only `everyone` rooms.
 *                                                  A student-only or unknown sign-in: 403 (School has its own Connect).
 *   PUT /api/board/office/rooms/:id/channel {channelId}   owner only (Ali / super_admin): the Discord channel id of a room,
 *                                                  until the Release 2 bot fills them. Idempotent (same id twice = same row).
 */
export interface OfficeRouteDeps { store: OfficeRoomStore; serverId: () => Promise<string | null>; live?: () => LiveInputs; now?: () => number }

const JoinOut = z.object({ app: z.string(), web: z.string() }).strict();
const OfficeOut = z.object({
  server: z.object({ name: z.string(), joined: z.boolean() }).strict(),
  live: z.boolean(), note: z.string(),
  categories: z.array(z.object({ key: z.enum(['teams', 'conference', 'offices', 'channels']), label: z.string(),
    rooms: z.array(z.object({ id: z.number(), key: z.string(), name: z.string(), topic: z.string().nullable(), kind: z.enum(['voice', 'text']), join: JoinOut }).strict()) }).strict()),
}).strict();
const ChannelIn = z.object({ channelId: z.string().regex(/^\d{17,20}$/) }).strict();
const RoomId = z.coerce.number().int().positive();

/** The office audience of the signed-in person, or a 403 already sent. Shared by the agent and channel routes. */
export function officeViewer(req: Request, res: Response): Viewer | null {
  officeCtx(req, res);
  const v = officeAudienceOf(req.board!);
  if (!v) res.status(403).json({ error: 'The Work office is for Colaberry staff and interns.', error_class: 'NotInTheOffice' });
  return v;
}

/** A database that cannot be reached is a 503 the board retries; anything else is the board's usual 500. */
export function failOffice(res: Response, err: unknown, event: string): void {
  const name = (err as Error)?.name || '';
  if (name.startsWith('Sequelize') && !res.headersSent) {
    officeLog(res.locals.officeCtx as OfficeCtx | undefined, 'error', event, name);
    res.status(503).json({ error: 'The office could not be read just now. Try again in a minute.', error_class: name });
    return;
  }
  fail(res, err, event);
}

export function officeRoutes(deps: OfficeRouteDeps): Router {
  const router = Router();
  router.get('/api/board/office', async (req, res) => {
    const viewer = officeViewer(req, res);
    if (!viewer) return;
    try { sendValidated(res, OfficeOut, await officeFor(viewer, deps), 'board_office'); } catch (err) { failOffice(res, err, 'board_office_failed'); }
  });

  router.put('/api/board/office/rooms/:id/channel', async (req, res) => {
    officeCtx(req, res);
    if (!isCoryAuthorizedIdentity({ email: req.board!.email })) { res.status(403).json({ error: 'Only the owner can set a room\'s Discord channel.', error_class: 'NotOwner' }); return; }
    const id = RoomId.safeParse(req.params.id), body = ChannelIn.safeParse(req.body);
    if (!id.success || !body.success) { res.status(400).json({ error: 'A room id and a Discord channel id (17 to 20 digits) are needed.', error_class: 'ValidationError' }); return; }
    try {
      if (!(await deps.store.setChannel(id.data, body.data.channelId))) { res.status(404).json({ error: 'No such room.', error_class: 'NotFound' }); return; }
      res.json({ ok: true });
    } catch (err) { failOffice(res, err, 'board_office_channel_failed'); }
  });
  return router;
}

/**
 * WC3.5: what liveState() needs, from this process's gateway. Configured = the gateway is running (connecting, live or
 * waiting out its breaker); dormant, stopped or stopped by a fatal close (failed_auth / failed_config) is not. Any breaker
 * state but CLOSED counts as open (a half-open try has not proved anything yet).
 */
export function liveInputsFromHealth(h: Pick<GatewayHealth, 'state' | 'breaker' | 'lastEventAt'>): LiveInputs {
  const t = h.lastEventAt === null ? null : Date.parse(h.lastEventAt);
  return { configured: h.state === 'connecting' || h.state === 'live' || h.state === 'breaker_open', breakerOpen: h.breaker !== 'CLOSED',
    lastEventAt: t === null || Number.isNaN(t) ? null : t };
}

/** WC2.0: Join links use the server id saved in the owner's bot form; none saved (or unreadable) → Join opens Discord itself. */
export default officeRoutes({ store: sqlOfficeRoomStore, serverId: () => savedGuildId(), live: () => liveInputsFromHealth(officeGatewayHealth()) });
