import { Request, Response } from 'express';
import { z } from 'zod';
import { INITIATIVE_TYPES } from '../db/ensureEvidenceLinkSchema';
import { askInitiative, AskRejected, MAX_QUESTION_CHARS } from '../services/revenueRoom/revenueAskService';
import { getAskHistory } from '../services/revenueRoom/revenueAskLog';

/**
 * R6 — "Ask this initiative". Two admin-gated endpoints.
 *
 * MOUNTED AS A LITERAL SEGMENT UNDER /api/admin/commercialization, for the two reasons already
 * written into `commercializationRoutes.ts` and `revenueRoomController.ts`:
 *
 *   1. `mgmtSectionGate.ts` is deny-by-default and maps this prefix to the `revenue` section. A
 *      new prefix would 403 a scoped revenue identity with nothing in the response saying why.
 *   2. `/revenue-room/:cardKey` already exists and would swallow any new child of
 *      /revenue-room/. `initiative-ask` is a sibling of that parameterized route, never a child,
 *      so it cannot be shadowed.
 *
 * The initiative is named by the caller as `(initiativeType, initiativeKey)` — the same pair the
 * evidence spine is keyed on — rather than by the board's `cardKey`. The drill-down already
 * renders that pair in the timeline it fetches, so the panel passes through what it is holding.
 * Mapping a card to an initiative in a second place would be a second copy of a mapping that
 * `revenueRoomDrilldown.ts` already owns, and the two would eventually disagree.
 */

const AskBody = z.object({
  initiativeType: z.enum(INITIATIVE_TYPES),
  initiativeKey: z.string().min(1).max(255),
  question: z.string().min(1).max(MAX_QUESTION_CHARS),
});

const HistoryQuery = z.object({
  initiativeType: z.enum(INITIATIVE_TYPES),
  initiativeKey: z.string().min(1).max(255),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const actorOf = (req: Request): string =>
  req.admin?.email || req.admin?.role || 'unknown-admin';

export async function handleAskInitiative(req: Request, res: Response): Promise<void> {
  const parsed = AskBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      error: 'invalid request',
      error_class: 'ValidationError',
      details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }

  try {
    const result = await askInitiative({
      ...parsed.data,
      askedBy: actorOf(req),
      correlationId: (req.headers['x-correlation-id'] as string) || null,
    });
    // A refusal is a 200 carrying a typed outcome, not an error status. The question was
    // answered — with "the evidence does not support an answer", which is a finding the panel
    // renders and the log keeps. A 4xx here would make the browser treat a legitimate result
    // as a failed request, and would teach the reader that refusals are bugs.
    res.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof AskRejected) {
      res.status(400).json({ success: false, error: error.message, error_class: error.error_class });
      return;
    }
    const err = error as Error;
    console.error(JSON.stringify({
      level: 'error',
      service: 'revenue-room',
      event: 'revenue_ask_failed',
      error_class: err.name || 'UnknownError',
      outcome: 'failure',
      message: err.message,
      context: { initiative_key: parsed.data.initiativeKey },
    }));
    res.status(500).json({
      success: false,
      error: 'the question could not be processed',
      error_class: err.name || 'UnknownError',
    });
  }
}

export async function handleGetAskHistory(req: Request, res: Response): Promise<void> {
  const parsed = HistoryQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      error: 'invalid request',
      error_class: 'ValidationError',
      details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }

  const { initiativeType, initiativeKey, limit } = parsed.data;
  const entries = await getAskHistory(initiativeType, initiativeKey, limit ?? 20);
  // `null` travels to the client as `available: false`. "The log could not be read" and "nothing
  // has been asked yet" look identical as an empty array, and only one of them means the
  // feature is working.
  res.json({
    success: true,
    data: entries === null
      ? { available: false, entries: [] }
      : { available: true, entries },
  });
}
