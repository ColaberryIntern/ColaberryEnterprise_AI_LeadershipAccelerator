import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireCoryAuthorized } from '../../middlewares/authMiddleware';
import { isVaultAvailable, open, seal } from '../../services/security/credentialVault';
import { botStatus, clearBot, OfficeBotError, saveBot, sqlBotStore, testBot, TEST_TIMEOUT_MS, type BotDeps } from '../../services/discord/officeBotConfig';
import { sendValidated } from '../campusRoutes';
import { GATEWAY_STATES, officeGatewayHealth, type GatewayHealth } from '../../services/discord/officeGateway';

/**
 * The owner-only "Discord office bot" form (WC2.0, CC-20261205-sch1). Mounted in adminRoutes, so auditMiddleware
 * (adminRoutes.ts router.use(auditMiddleware)) snapshots every write body. The token field is named `botSecret` ON
 * PURPOSE: it normalises to `botsecret`, which auditRedaction's existing 'secret' entry redacts to '[redacted]'. A body
 * with any other field (a bare `token`) fails the strict schema with 400, and a 4xx writes no audit row at all.
 *
 *   GET    /api/admin/discord-office-bot        { saved, last4, savedAt, guildId, internRoleId, gateway: { state, closeCode } }   (never the token)
 *   PUT    /api/admin/discord-office-bot        { botSecret, guildId, internRoleId? } → the status   (same token twice = one row)
 *   DELETE /api/admin/discord-office-bot        clears it (the Release 2 kill switch; WC3.1: save and clear restart the gateway)
 *   POST   /api/admin/discord-office-bot/test   { ok, botName, guildName } | 502/504 with the reason
 * 401 without a token, 403 for anyone but the owner (requireCoryAuthorized), 503 when the vault is unavailable.
 */
// WC3.3-a: an optional intern role id (17 to 20 digits); absent → room audiences stay as seeded.
const SaveIn = z.object({ botSecret: z.string().regex(/^[A-Za-z0-9._-]{50,100}$/), guildId: z.string().regex(/^\d{17,20}$/),
  internRoleId: z.string().regex(/^\d{17,20}$/).optional() }).strict();
const StatusOut = z.object({ saved: z.boolean(), last4: z.string().nullable(), savedAt: z.string().nullable(), guildId: z.string().nullable(),
  internRoleId: z.string().nullable() }).strict();
/** WC3.1b: the GET also says how the gateway is doing, so the owner sees "token refused" and fixes it in this form. */
const StatusWithGatewayOut = StatusOut.extend({ gateway: z.object({ state: z.enum(GATEWAY_STATES), closeCode: z.number().int().nullable() }).strict() }).strict();
export type GatewayView = Pick<GatewayHealth, 'state' | 'closeCode'>;
const TestOut = z.object({ ok: z.literal(true), botName: z.string(), guildName: z.string() }).strict();

const logLine = (level: 'info' | 'warn' | 'error', event: string, fields: { status?: number; error_class?: string }) =>
  (level === 'error' ? console.error : console.log)(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event,
    outcome: level === 'info' ? 'success' : 'failure', ...fields, context: {} }));

export const liveBotDeps = (): BotDeps => ({
  store: sqlBotStore, vault: { available: isVaultAvailable, seal, open }, // Bounded twice: discordGet passes its own 10 s abort signal; a caller that passes none still gets this one.
  fetch: (url, init) => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(TEST_TIMEOUT_MS) }), log: logLine,
});

function failBot(res: Response, err: unknown, event: string, log: BotDeps['log']): void {
  if (err instanceof OfficeBotError) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
  const cls = (err as Error)?.name || 'UnknownError';
  log?.('error', event, { error_class: cls }); // the class only: an error message could quote the request
  res.status(cls.startsWith('Sequelize') ? 503 : 500).json({ error: 'The bot settings could not be read or saved just now.', error_class: cls });
}

const ownerEmail = (req: Request): string => req.admin?.email || 'owner'; // set by requireCoryAuthorized

/** WC3.1: a save or a clear restarts the office gateway (a clear leaves it dormant). Loaded lazily: the form never needs `ws`. */
export const liveRestart = async (): Promise<unknown> => (await import('../../services/discord/officeGateway')).restartOfficeGateway();
/** WC3.1b: the gateway's state for the GET (this process's gateway; `ws` itself loads only when a socket opens). */
export const liveGateway = async (): Promise<GatewayView> => {
  const h = officeGatewayHealth();
  return { state: h.state, closeCode: h.closeCode };
};
/** Fire and forget: the owner's answer never waits on Discord; a failure is one warn line with its class. */
function kick(restart: () => Promise<unknown>): void {
  restart().catch((err) => logLine('warn', 'discord_gateway_restart_failed', { error_class: (err as Error)?.name || 'UnknownError' }));
}

export function discordOfficeBotRoutes(deps: () => BotDeps = liveBotDeps, restart: () => Promise<unknown> = liveRestart,
  gateway: () => Promise<GatewayView> = liveGateway): Router {
  const router = Router();
  router.get('/api/admin/discord-office-bot', requireCoryAuthorized, async (_req, res) => {
    const d = deps();
    try {
      sendValidated(res, StatusWithGatewayOut, { ...(await botStatus(d)), gateway: await gateway() }, 'discord_office_bot_status');
    } catch (err) { failBot(res, err, 'discord_office_bot_status_failed', d.log); }
  });
  router.put('/api/admin/discord-office-bot', requireCoryAuthorized, async (req, res) => {
    const body = SaveIn.safeParse(req.body);
    if (!body.success) { res.status(400).json({ error: 'A bot token (50 to 100 letters, digits, dots, dashes or underscores) and a server id (17 to 20 digits) are needed.', error_class: 'ValidationError' }); return; }
    const d = deps();
    try { sendValidated(res, StatusOut, await saveBot(body.data.botSecret, body.data.guildId, ownerEmail(req), d, body.data.internRoleId ?? null), 'discord_office_bot_save'); } catch (err) { failBot(res, err, 'discord_office_bot_save_failed', d.log); return; }
    kick(restart);
  });
  router.delete('/api/admin/discord-office-bot', requireCoryAuthorized, async (_req, res) => {
    const d = deps();
    try { sendValidated(res, StatusOut, await clearBot(d), 'discord_office_bot_clear'); } catch (err) { failBot(res, err, 'discord_office_bot_clear_failed', d.log); return; }
    kick(restart);
  });
  router.post('/api/admin/discord-office-bot/test', requireCoryAuthorized, async (_req, res) => {
    const d = deps();
    try { sendValidated(res, TestOut, await testBot(d), 'discord_office_bot_test'); } catch (err) { failBot(res, err, 'discord_office_bot_test_failed', d.log); }
  });
  return router;
}

export default discordOfficeBotRoutes();
