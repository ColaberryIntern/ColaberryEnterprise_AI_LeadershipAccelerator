import { Request, Response } from 'express';
import { z } from 'zod';
import { INITIATIVE_TYPES, RELATIONS } from '../db/ensureEvidenceLinkSchema';
import { unlinkEvidence } from '../services/revenueRoom/evidenceLinkService';
import { getIngestionHealth, getRecentRuns } from '../services/revenueRoom/revenueIngestionService';
import {
  effectiveCounterpartyMap,
  SEED_MAP,
} from '../services/revenueRoom/emailCounterpartyMap';
import {
  assignCounterparty,
  DeclarationRejected,
  listDeclarations,
  removeCounterparty,
} from '../services/revenueRoom/emailCounterpartyStore';
import { runEmailThreadIngestion, SOURCE_SYSTEM } from '../services/revenueRoom/emailThreadIngestion';

/**
 * R8 — the email evidence endpoints.
 *
 * MOUNTED UNDER /api/admin/commercialization, as every other Revenue Room surface is, and that
 * carries a hazard worth naming. `mgmtSectionPaths.ts` maps this prefix to section `revenue`,
 * while inbox surfaces map to `inbox_content` — a section deliberately WITHHELD from management
 * admins (`ADMIN_EXCEPT_INBOX`). So an email surface here is reachable by identities that are
 * explicitly denied the inbox.
 *
 * That is survivable only because of what this endpoint can return, and it is worth being
 * precise about it. Under Ali's 2026-11-30 decision a linked thread carries a subject, a
 * counterparty, a date span and a count — no body text, which the spine cannot store anyway
 * (`FORBIDDEN_CONTENT_COLUMNS`). The data-level guards do the rest: Ali's personal mailboxes
 * and every financial sender are refused before a declaration is even consulted. The
 * protection is therefore in the DATA, not in the route, which is the right place for it:
 * a route can be re-mounted by someone who does not know why it was where it was.
 */

const Body = z.object({
  kind: z.enum(['sender_address', 'sender_domain']),
  id: z.string().min(1).max(320),
  label: z.string().min(1).max(200),
  initiativeType: z.enum(INITIATIVE_TYPES),
  initiativeKey: z.string().min(1).max(255),
  relation: z.enum(RELATIONS),
  confidence: z.number().min(0).max(1),
  evidence: z.string().min(10).max(2000),
});

const RemoveQuery = z.object({
  kind: z.enum(['sender_address', 'sender_domain']),
  id: z.string().min(1).max(320),
});

const UnlinkBody = z.object({
  id: z.string().uuid(),
  // Required, not optional. An unlink is a human overruling the machine, and R3's rule is that
  // automation never overturns a human - which is only auditable if the human said why.
  reason: z.string().min(5).max(500),
});

const actorOf = (req: Request): string =>
  req.admin?.email || req.admin?.role || 'unknown-admin';

const badRequest = (res: Response, parsed: { error: z.ZodError }): void => {
  res.status(400).json({
    success: false,
    error: 'invalid request',
    error_class: 'ValidationError',
    details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  });
};

export async function handleGetEmailEvidence(_req: Request, res: Response): Promise<void> {
  try {
    const [health, runs, stored] = await Promise.all([
      getIngestionHealth(SOURCE_SYSTEM),
      getRecentRuns(SOURCE_SYSTEM, 10),
      listDeclarations(),
    ]);
    res.json({
      success: true,
      data: {
        health,
        runs,
        // `null` means the table could not be read, which is not the same as nobody having
        // declared anything. The panel draws them differently.
        declarationsAvailable: stored !== null,
        declarations: effectiveCounterpartyMap(stored ?? []),
        seedCount: SEED_MAP.length,
        // Stated so nobody has to infer it from an empty body field.
        visibility: 'metadata_only',
      },
    });
  } catch (error) {
    const err = error as Error;
    console.error(JSON.stringify({
      level: 'error',
      service: 'revenue-room',
      event: 'email_evidence_read_failed',
      error_class: err.name || 'UnknownError',
      outcome: 'failure',
      message: err.message,
    }));
    res.status(500).json({
      success: false,
      error: 'the email evidence state could not be read',
      error_class: err.name || 'UnknownError',
    });
  }
}

export async function handleRunEmailIngestion(req: Request, res: Response): Promise<void> {
  // Never throws by contract, and reports its own failure in the run row, so there is no
  // try/catch here that could turn a reported failure into an unreported 500.
  const result = await runEmailThreadIngestion('manual');
  res.json({ success: true, data: { ...result, requestedBy: actorOf(req) } });
}

export async function handleAssignCounterparty(req: Request, res: Response): Promise<void> {
  const parsed = Body.safeParse(req.body);
  if (!parsed.success) { badRequest(res, parsed); return; }
  try {
    await assignCounterparty(parsed.data, actorOf(req));
    res.json({ success: true, data: { declared: parsed.data.id } });
  } catch (error) {
    if (error instanceof DeclarationRejected) {
      res.status(400).json({ success: false, error: error.message, error_class: error.error_class });
      return;
    }
    const err = error as Error;
    res.status(500).json({
      success: false,
      error: 'the declaration was not stored',
      error_class: err.name || 'UnknownError',
    });
  }
}

export async function handleRemoveCounterparty(req: Request, res: Response): Promise<void> {
  const parsed = RemoveQuery.safeParse(req.query);
  if (!parsed.success) { badRequest(res, parsed); return; }
  const removed = await removeCounterparty(parsed.data.kind, parsed.data.id);
  // Said plainly, because un-declaring looks like it should retract the links and does not.
  res.json({
    success: true,
    data: {
      removed,
      note: 'Future runs will stop linking this counterparty. Links already on a timeline stay '
        + 'until they are unlinked individually, which records who did it and why.',
    },
  });
}

/**
 * Retract one link. The ticket's third Done-means: "Ali can unlink a thread that was matched
 * wrongly."
 *
 * Deliberately NOT email-specific. `unlinkEvidence` has existed since R3 with no caller at
 * all, so until now nothing in the product could undo a wrong link of any kind — including
 * R5's 256 Basecamp links. One endpoint serves every source system, because a second
 * email-only unlink would have left that gap open for everything else.
 */
export async function handleUnlinkEvidence(req: Request, res: Response): Promise<void> {
  const parsed = UnlinkBody.safeParse(req.body);
  if (!parsed.success) { badRequest(res, parsed); return; }
  try {
    const unlinked = await unlinkEvidence(parsed.data.id, actorOf(req), parsed.data.reason);
    if (!unlinked) {
      // Already unlinked, or no such link. Not an error: the end state the caller wanted is
      // the end state that holds.
      res.json({ success: true, data: { unlinked: false, note: 'No live link with that id.' } });
      return;
    }
    res.json({
      success: true,
      data: {
        unlinked: true,
        note: 'The link is retracted and the row is kept, so no scheduled run can restore it.',
      },
    });
  } catch (error) {
    const err = error as Error;
    console.error(JSON.stringify({
      level: 'error',
      service: 'revenue-room',
      event: 'evidence_unlink_failed',
      error_class: err.name || 'UnknownError',
      outcome: 'failure',
      message: err.message,
    }));
    res.status(500).json({
      success: false,
      error: 'the link was not retracted',
      error_class: err.name || 'UnknownError',
    });
  }
}
