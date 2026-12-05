import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireCoryAuthorized } from '../../middlewares/authMiddleware';
import { classifyError } from '../../utils/errorClassifier';
import { maskEmail } from '../../utils/piiRedaction';
import MayaOutboundApproval from '../../models/MayaOutboundApproval';
import {
  approveOutbound, countPendingOutbound, listPendingOutbound, rejectOutbound,
  type OutboundDecisionResult, type OutboundRefusal,
} from '../../services/maya/mayaOutboundQueue';
import type { ExplorerDecisionContext } from '../../services/explorerGrowth/drafts/explorerDecisionContext';

/**
 * The review surface over `maya_outbound_approvals`: the queue where every message Maya composed
 * for a real person waits for Ali to read it.
 *
 * ── WHO MAY DO WHAT, AND WHY THE TWO DIRECTIONS DIFFER ──────────────────────────────────────
 *
 *   GET     any admin                 (requireAdmin)          reading what is waiting risks nothing
 *   approve Ali or a super_admin      (requireCoryAuthorized) the chosen option is "held for YOUR approval"
 *   reject  any admin                 (requireAdmin)          stopping a message must never wait on one person
 *
 * That is the same asymmetry `mayaCapabilityRoutes` encodes between promote and revert, for the
 * same reason: widening what Maya does without a person is Ali's decision, and pulling her back
 * during an incident is any admin's.
 *
 * The approver handed to the service is ALWAYS the authenticated identity. There is no body field
 * for it, so a request cannot name somebody else as the person who decided, and the queue's own
 * positive lookup against recorded humans still runs behind this route rather than instead of it.
 *
 * ── THERE IS NO BULK APPROVE, AND THERE IS NO ROUTE SHAPED LIKE ONE ─────────────────────────
 *
 * Not `POST /outbound/approve-all`, not an `ids: []` body, not an `approve?status=pending` filter.
 * `mayaOutboundRoutes.access.test.ts` asserts that by reading this file, because the defect this
 * whole queue exists to prevent was a bulk decision: `approvalRequestTimeoutJob.ts` approved every
 * expired pending row at once and replayed 851 DMs to 52 students. One id, one decision, one
 * delivery.
 *
 * ── WHY THE LIST DOES NOT CARRY THE BODIES ──────────────────────────────────────────────────
 *
 * The list is metadata plus a short preview; the full bytes come from the single-row read. That is
 * a deliberate shape, not a payload optimisation: a list endpoint that hands back fifty complete
 * messages invites a screen that renders fifty of them with fifty buttons, which is the bulk
 * approve this feature refuses to have. Reviewing one message means fetching that one message.
 *
 * ── WHAT IS MASKED AND WHAT IS NOT ──────────────────────────────────────────────────────────
 *
 * `recipient_address` is masked to `a***@domain` in every response and every log line here: the
 * repo rule is that an API response carries no PII and an id is never an email address, which is
 * what `recipient_ref` is for. The BODY is returned in full and unmasked, because the body is the
 * thing being approved - a review of a redacted message would be a review of nothing.
 */

const router = Router();

/** A rejection says why. An approval does not have to; reading the message was the review. */
const ApproveBody = z.object({ decision_note: z.string().trim().max(500).optional() });
const RejectBody = z.object({ decision_note: z.string().trim().min(3).max(500) });
const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  // No upper bound: the queue's own size is the bound, and a page past the end returns empty
  // rather than an error, which is the honest answer to "show me rows 900 onward of 802".
  offset: z.coerce.number().int().min(0).optional(),
});

/**
 * How a refusal from the queue is answered. Every one is a sentence, never a 500.
 *
 * The four pacing refusals answer 429, which is the only code that means what they mean: the
 * request was well formed and permitted, and it was refused because of RATE. A 409 would say the
 * row is in the wrong state, and it is not - it is still `pending_approval` and the identical
 * click will succeed later, which is exactly what a 429 tells a caller.
 */
const REFUSAL_STATUS: Readonly<Record<OutboundRefusal, number>> = Object.freeze({
  row_not_found: 404,
  approver_missing: 403,
  approver_is_non_human: 403,
  approver_not_a_recorded_human: 403,
  body_changed_since_review: 409,
  not_awaiting_approval: 409,
  sending_too_soon: 429,
  person_contacted_too_recently: 429,
  daily_ceiling_reached: 429,
  outside_send_window: 429,
});

function badRequest(res: Response, message: string, issues?: z.ZodIssue[]): void {
  res.status(400).json({
    error: message, error_class: 'ValidationError',
    issues: issues?.map((i) => ({ path: i.path.join('.'), message: i.message })),
  });
}

function fail(res: Response, event: string, err: unknown): void {
  const errorClass = classifyError(err);
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'maya', event, outcome: 'failure',
    error_class: errorClass, context: { message: err instanceof Error ? err.message : String(err) },
  }));
  res.status(500).json({ error: 'Maya outbound queue request failed', error_class: errorClass });
}

function decider(req: Request): string {
  return String(req.admin?.email || req.admin?.sub || '').trim();
}

/** Collapsed to one line and cut short: enough to recognise a message, not enough to review it. */
function preview(body: string): string {
  return body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 280);
}

function projectSummary(row: MayaOutboundApproval): Record<string, unknown> {
  return {
    id: row.id,
    recipient_ref: row.recipient_ref,
    recipient_masked: maskEmail(row.recipient_address),
    recipient_display: row.recipient_display,
    channel: row.channel,
    subject: row.subject,
    body_preview: preview(row.body),
    composed_by: row.composed_by,
    capability: row.capability,
    correlation_id: row.correlation_id,
    status: row.status,
    created_at: row.created_at,
    expires_at: row.expires_at,
  };
}

/** The one message being reviewed, with the exact bytes that would leave. */
function projectDetail(row: MayaOutboundApproval): Record<string, unknown> {
  return {
    ...projectSummary(row),
    body: row.body,
    body_hash: row.body_hash,
    decided_by: row.decided_by,
    decided_at: row.decided_at,
    decision_note: row.decision_note,
    delivered_at: row.delivered_at,
    failure_reason: row.failure_reason,
  };
}

router.get('/api/admin/maya/outbound', requireAdmin, async (req: Request, res: Response) => {
  const query = ListQuery.safeParse(req.query ?? {});
  if (!query.success) { badRequest(res, 'limit must be a number between 1 and 200', query.error.issues); return; }
  try {
    const limit = query.data.limit ?? 50;
    const offset = query.data.offset ?? 0;
    // `total` is a SEPARATE query over the same predicate, not rows.length - 2026-12-05.
    //
    // Until today this route returned `count: rows.length` and the tab rendered it as
    // "Waiting for you (50)". The queue held 802. A page length under a name that reads like
    // a total is worse than no number at all: it tells a reviewer the work is 6% of its real
    // size, and the 752 rows they cannot see look like rows that do not exist.
    //
    // `count` is kept, still meaning the page length, so no existing reader changes meaning.
    // The new fields say what they are.
    const [rows, total] = await Promise.all([listPendingOutbound(limit, offset), countPendingOutbound()]);
    res.json({ pending: rows.map(projectSummary), count: rows.length, total, limit, offset });
  } catch (err) {
    fail(res, 'maya_outbound_list_failed', err);
  }
});

router.get('/api/admin/maya/outbound/:id', requireAdmin, async (req: Request, res: Response) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) { badRequest(res, 'A queued message id must be a uuid'); return; }
  try {
    const row = await MayaOutboundApproval.findByPk(id.data);
    if (!row) { res.status(404).json({ error: 'No such queued message', error_class: 'NotFound' }); return; }
    // OH1o: an Explorer Growth email shows what the brain passed (profile, content piece, memory, screen).
    let explorerSnapshot: Record<string, unknown> | null = null;
    // ...and the Governor decision that chose this person and this action, so the reviewer can see
    // WHY the message exists and what was passed over, not only what it says.
    let explorerDecision: ExplorerDecisionContext | null = null;
    if (String(row.composed_by || '').startsWith('explorer_growth:')) {
      const { loadExplorerSnapshot } = await import('../../services/explorerGrowth/drafts/explorerApproval');
      const { loadExplorerDecisionContext } = await import('../../services/explorerGrowth/drafts/explorerDecisionContext');
      // Settled independently: a missing decision must not cost the reviewer the snapshot, and a
      // missing snapshot must not cost them the decision. Either absence is a normal, renderable
      // state, and neither may turn a readable queued message into a 500.
      [explorerSnapshot, explorerDecision] = await Promise.all([
        loadExplorerSnapshot(row.correlation_id).catch(() => null),
        loadExplorerDecisionContext(row.composed_by).catch(() => null),
      ]);
    }
    // The enrollment an admin could open READ-ONLY for this recipient, or null when there
    // is none to open. Most Explorers are leads who never enrolled, so null is the common
    // and correct answer; the screen renders plain text rather than a button that 404s.
    // Settled with its own catch for the same reason as the two above: a lookup failure
    // must not turn a readable queued message into a 500.
    const { resolveRecipientEnrollment } = await import('../../services/maya/recipientEnrollment');
    const { composeConfidence } = await import('../../services/maya/outboundConfidence');
    const { evaluatePacing } = await import('../../services/maya/outboundPacing');

    // Three independent reads, each settled on its own for the same reason the two above are: a
    // failure in any of them is a missing panel on the screen, never a 500 on a message that can
    // be read perfectly well without it.
    //
    // The pacing verdict is computed on the READ so the reviewer can see whether this click will
    // work before they make it, rather than learning it from a refusal. It is advisory here and
    // authoritative in `approveOutbound`: this one is a snapshot that may be seconds stale, and
    // the decision is re-measured at the moment of the click. A screen may never be the gate.
    const [recipientEnrollment, confidence, pacing] = await Promise.all([
      resolveRecipientEnrollment(row.recipient_ref).catch(() => null),
      composeConfidence(row, explorerDecision).catch(() => null),
      evaluatePacing(row).catch(() => null),
    ]);

    res.json({
      ...projectDetail(row),
      enrollment_id: recipientEnrollment?.enrollment_id ?? null,
      ...(confidence ? { confidence } : {}),
      ...(pacing ? { pacing } : {}),
      ...(explorerSnapshot ? { explorer_snapshot: explorerSnapshot } : {}),
      ...(explorerDecision ? { explorer_decision: explorerDecision } : {}),
    });
  } catch (err) {
    fail(res, 'maya_outbound_read_failed', err);
  }
});

/**
 * One decision route, used twice. The DECISION is the service call; everything here is the
 * boundary: a uuid, a validated body, an authenticated decider, and a refusal translated into a
 * status code rather than swallowed into a 200.
 */
function decisionRoute(
  decide: (id: string, by: string, note: string | undefined) => Promise<OutboundDecisionResult>,
  schema: z.ZodType<{ decision_note?: string }>,
  event: string,
  noteHelp: string,
) {
  return async (req: Request, res: Response): Promise<void> => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) { badRequest(res, 'A queued message id must be a uuid'); return; }
    const body = schema.safeParse(req.body ?? {});
    if (!body.success) { badRequest(res, noteHelp, body.error.issues); return; }
    const by = decider(req);
    if (!by) { res.status(401).json({ error: 'Authentication required' }); return; }

    try {
      const result = await decide(id.data, by, body.data.decision_note);
      if (!result.ok && result.refusal) {
        console.warn(JSON.stringify({
          timestamp: new Date().toISOString(), level: 'warn', service: 'maya',
          event: `${event}_refused`, outcome: 'failure', error_class: 'ContractViolation',
          context: { id: id.data, refusal: result.refusal, status: result.status, by },
        }));
        res.status(REFUSAL_STATUS[result.refusal]).json({
          error: result.message ?? `Refused: ${result.refusal}`,
          error_class: 'ContractViolation', refusal: result.refusal, status: result.status,
        });
        return;
      }
      // Decided, but the provider would not take it. The row records the failure and nothing was
      // sent; this is NOT retried here, for the reason `mayaOutboundQueue` gives at length.
      if (!result.ok) {
        res.status(502).json({
          error: result.message ?? 'Delivery failed. Nothing was sent.',
          error_class: 'UpstreamUnavailable', status: result.status, id: result.id,
        });
        return;
      }
      console.log(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'info', service: 'maya', event,
        outcome: 'success', context: { id: result.id, status: result.status, by },
      }));
      res.json(result);
    } catch (err) {
      fail(res, `${event}_failed`, err);
    }
  };
}

router.post(
  '/api/admin/maya/outbound/:id/approve',
  requireCoryAuthorized,
  decisionRoute(
    (id, by, note) => approveOutbound(id, by, note),
    ApproveBody,
    'maya_outbound_approved',
    'decision_note, if given, must be 500 characters or fewer',
  ),
);

router.post(
  '/api/admin/maya/outbound/:id/reject',
  requireAdmin,
  decisionRoute(
    // The note is required by the schema above, so it is present here; the service signature
    // takes it positionally rather than optionally, which is why this is not the same call shape.
    (id, by, note) => rejectOutbound(id, by, String(note)),
    RejectBody,
    'maya_outbound_rejected',
    'A decision_note of 3 to 500 characters is required to reject a message',
  ),
);

/**
 * The shadow record: at each candidate threshold, what an auto-approver WOULD have done, and how
 * many of those sends a person actually rejected.
 *
 * GET ONLY, and `requireAdmin` rather than `requireCoryAuthorized`, because reading evidence
 * risks nothing. There is deliberately no PUT: this route cannot set a threshold, and
 * `outboundAutomationControls` still reports `auto_approve_confidence` as not built. Evidence
 * first; a slider only if the evidence earns one.
 *
 * MOUNTED AT `/outbound-shadow-record`, NOT `/outbound/shadow-record`. The second would be
 * shadowed by `/outbound/:id` registered above it and answer 400 "must be a uuid". Moving this
 * route above that one would work too and is the worse fix: mount order in `adminRoutes.ts` and
 * in this file is test-pinned precisely so a path cannot quietly change meaning.
 */
router.get(
  '/api/admin/maya/outbound-shadow-record',
  requireAdmin,
  async (req: Request, res: Response) => {
    const capability = typeof req.query.capability === 'string' ? req.query.capability.trim() : '';
    if (capability && !/^[a-z0-9_.:-]{1,80}$/i.test(capability)) {
      badRequest(res, 'capability must be a short identifier');
      return;
    }
    try {
      const { reviewShadowRecord } = await import('../../services/maya/outboundShadowReview');
      // Null means every capability together: a useful total, and a misleading basis for a
      // threshold, since one slider would govern one capability. The response names which it is.
      res.json(await reviewShadowRecord(capability || null));
    } catch (err) {
      fail(res, 'maya_outbound_shadow_review_failed', err);
    }
  },
);

export default router;
