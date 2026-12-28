import type { Request, Response } from 'express';
import { z } from 'zod';
import { FLAGS } from '../config/featureFlags';
import { claimCardSession, type ClaimResult, type ClaimStore } from '../services/synapseConnect/cardSignup';
import { correlationIdFrom, logConnect } from '../services/synapseConnect/connectLog';
import { sendValidated } from '../routes/campusRoutes';

/**
 * POST /api/portal/org/claim-card-session { session_id } (SC8.3, R5_DESIGN_NOTE.md D1 step 4), behind requireParticipant
 * (401 without a session; read-only impersonation cannot write). The card visit joins the signed-in enrollment only when
 * the email typed at signup equals the signed-in email. Off with ENABLE_SYNAPSE_CONNECT (404), like the card's routes.
 *
 * Answers: 200 { claimed: true } (also when it was already yours: idempotent); 400 bad body; 403 a different email;
 * 404 not a card signup visit; 409 claimed by another account; 500 a plain message, the error class logged.
 */
const BODY = z.object({ session_id: z.string().trim().min(1).max(64) }).strict();
/** The success body, validated at the boundary (CLAUDE.md Contract Enforcement), as aliSignupRoutes does. */
export const ClaimResponse = z.object({ claimed: z.literal(true) }).strict();

const STATUS: Record<ClaimResult, number> = { claimed: 200, already_yours: 200, no_session: 404, other_email: 403, claimed_by_other: 409 };
const MESSAGE: Partial<Record<ClaimResult, string>> = {
  no_session: 'That card visit was not found.',
  other_email: 'This visit belongs to a different email address.',
  claimed_by_other: 'This visit is already joined to another account.',
};

type AfterClaim = (input: { sessionId: string; enrollmentId: string; correlationId: string }) => Promise<unknown>;

/** SC9.1: the draft intake, made once the claim proves the email (D4). Loaded lazily; never fails the claim. */
const createDraft: AfterClaim = async (input) => {
  const [{ createDraftAtClaim }, { defaultDraftDeps }] = await Promise.all([
    import('../services/synapseConnect/intakeDraft'), import('../services/synapseConnect/intakeDraftDeps')]);
  return createDraftAtClaim(input, defaultDraftDeps);
};

export function makeClaimCardSessionHandler(opts: { enabled?: () => boolean; store?: ClaimStore; afterClaim?: AfterClaim } = {}) {
  const enabled = opts.enabled ?? (() => FLAGS.synapseConnect);
  const afterClaim = opts.afterClaim ?? createDraft;
  return async (req: Request, res: Response): Promise<void> => {
    if (!enabled()) { res.status(404).json({ error: 'Not found' }); return; }
    // The caller's X-Correlation-ID when it is a UUID, else a new one; echoed back so a support trace can follow it.
    const correlationId = correlationIdFrom(req.header('x-correlation-id'));
    res.setHeader('X-Correlation-ID', correlationId);
    const body = BODY.safeParse(req.body);
    if (!body.success) { res.status(400).json({ error: 'session_id is required.' }); return; }
    const participant = (req as Request & { participant?: { sub?: string; email?: string } }).participant;
    if (!participant?.sub || !participant.email) { res.status(401).json({ error: 'Authentication required' }); return; }
    try {
      const result = await claimCardSession(body.data.session_id, participant.sub, participant.email, opts.store);
      logConnect({
        level: STATUS[result] === 200 ? 'info' : 'warn', event: 'synapse_connect_card_claim', correlationId,
        outcome: STATUS[result] === 200 ? 'success' : 'failure', errorClass: STATUS[result] === 200 ? undefined : `Claim_${result}`,
        context: { session_id: body.data.session_id.slice(0, 64), enrollment_id: participant.sub, result },
      });
      if (STATUS[result] === 200) {
        // Idempotent (one draft per account), so a repeated claim simply finds the draft there.
        try {
          await afterClaim({ sessionId: body.data.session_id, enrollmentId: participant.sub, correlationId });
        } catch (err) {
          logConnect({ level: 'error', event: 'synapse_connect_draft_create_failed', correlationId, outcome: 'partial', errorClass: (err as Error)?.name || 'UnknownError', context: { session_id: body.data.session_id.slice(0, 64), message: (err as Error)?.message?.slice(0, 200) } });
        }
        sendValidated(res, ClaimResponse, { claimed: true }, 'synapse_connect_card_claim');
        return;
      }
      res.status(STATUS[result]).json({ error: MESSAGE[result] });
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_card_claim_failed', correlationId, outcome: 'failure', errorClass: (err as Error)?.name || 'UnknownError', context: { message: (err as Error)?.message?.slice(0, 200) } });
      if (!res.headersSent) res.status(500).json({ error: 'That did not go through. Try again.' });
    }
  };
}

export const handleClaimCardSession = makeClaimCardSessionHandler();
