import { Router } from 'express';
import { z } from 'zod';
import { sendValidated } from '../campusRoutes';

/**
 * SYNAPSE Gmail sign-in for people on a SHARED Claude account (CC-20261201-4x3a; Ali 2026-12-04 chose option A).
 * A claude.ai Gmail connector belongs to the Claude account, so on a shared account it would read one person's mail for
 * everyone. Instead, SYNAPSE signs each person in to their OWN Google account (Google's installed-app flow: loopback
 * redirect + PKCE), keeps the token in VS Code's secret storage on their computer, and reads their inbox itself, read only.
 *
 *   GET /api/board/gmail/client   -> { clientId, clientSecret } of the "SYNAPSE" Desktop OAuth client
 *
 * Why serve it here: the staff download and this repo are public. Google treats a Desktop client's secret as not
 * confidential (it ships inside installed apps), but serving it only to a signed-in, Enterprise-known @colaberry.com
 * board keeps it off the public download. The client is set up as an INTERNAL app in Colaberry's Google Workspace, so
 * only @colaberry.com Google accounts can sign in at all. No token ever reaches this server.
 *
 * Config: SYNAPSE_GMAIL_CLIENT_ID, SYNAPSE_GMAIL_CLIENT_SECRET (prod env; setup steps in directives/synapse_gmail_signin.md).
 * Failure: not configured -> 503 GmailNotConfigured (the board says so and keeps the connector path); not a known
 * @colaberry.com sign-in -> 403 NotColaberry. Nothing is retried here; the board asks again on the next press.
 */
const router = Router();
const ClientOut = z.object({ clientId: z.string().min(10), clientSecret: z.string().min(6) }).strict();
const COLABERRY = /^[^@\s]+@colaberry\.com$/;

/** The configured client, or null. Exported for tests. */
export function gmailClientConfig(env: NodeJS.ProcessEnv = process.env): { clientId: string; clientSecret: string } | null {
  const clientId = String(env.SYNAPSE_GMAIL_CLIENT_ID || '').trim(), clientSecret = String(env.SYNAPSE_GMAIL_CLIENT_SECRET || '').trim();
  return /\.apps\.googleusercontent\.com$/.test(clientId) && clientSecret.length >= 6 ? { clientId, clientSecret } : null;
}

router.get('/api/board/gmail/client', (req, res) => {
  const who = req.board!;
  res.setHeader('Cache-Control', 'no-store');
  if (!who.known || !COLABERRY.test(String(who.email || '').trim().toLowerCase())) {
    res.status(403).json({ error: 'Gmail sign-in is for Colaberry staff signed in with their @colaberry.com email.', error_class: 'NotColaberry' });
    return;
  }
  const cfg = gmailClientConfig();
  if (!cfg) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_gmail_client_not_configured', outcome: 'failure', error_class: 'GmailNotConfigured' }));
    res.status(503).json({ error: 'Gmail sign-in is not set up yet. Ask Ali.', error_class: 'GmailNotConfigured' });
    return;
  }
  sendValidated(res, ClientOut, cfg, 'board_gmail_client');
});

export default router;
