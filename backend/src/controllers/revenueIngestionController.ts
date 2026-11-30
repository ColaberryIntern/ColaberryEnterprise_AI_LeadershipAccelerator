import { Request, Response } from 'express';
import { z } from 'zod';
import {
  INITIATIVE_TYPES,
  RELATIONS,
} from '../db/ensureEvidenceLinkSchema';
import {
  EvidenceLinkRejected,
  validateLink,
} from '../services/revenueRoom/evidenceLinkService';
import {
  runBasecampTodoIngestion,
  SOURCE_SYSTEM,
} from '../services/revenueRoom/basecampTodoIngestion';
import {
  assignContainer,
  getEffectiveMap,
  getIngestionHealth,
  getRecentRuns,
  removeAssignment,
} from '../services/revenueRoom/revenueIngestionService';
import { INGESTION_ACTOR } from '../services/revenueRoom/basecampTodoIngestionPlan';
import { INITIATIVE_DEFINITIONS } from '../services/revenueRoom/revenueInitiatives';

/**
 * The initiatives a container may be declared against, served rather than duplicated in the
 * frontend. Derived from R1's card registry, so a card added or renamed there cannot leave a
 * dropdown offering an initiative that no longer exists.
 *
 * The government card is deliberately absent: its keys are `delivery_project_id` UUIDs that
 * only exist in the database, so there is no enumerable list to offer. Declaring a Basecamp
 * container against one bid is a real need and it is R5's gov phase, not this one.
 */
function assignableInitiatives(): Array<{ type: string; key: string; label: string }> {
  return INITIATIVE_DEFINITIONS
    .filter((d) => d.kind === 'hypothesis' || d.kind === 'membership')
    .map((d) => ({
      type: d.kind === 'hypothesis' ? 'hypothesis' : 'membership',
      key: d.key,
      label: d.label,
    }));
}

/**
 * R5 — the evidence ingestion's API.
 *
 * Three things a reader of the Revenue Room needs and could not get before: whether the
 * linker has run and what it did, which Basecamp containers are declared as belonging to
 * which initiative, and which large containers nobody has declared yet.
 *
 * ── WHY ASSIGNMENT IS VALIDATED THROUGH THE SPINE'S OWN VALIDATOR ────────────────────────
 *
 * A declaration names an `initiative_key`, and there is no foreign key on that column (R3's
 * header explains why). So a typo would be accepted here, stored, and then rejected one link
 * at a time by the next ingestion run — which would report `partial` with a message about a
 * link, giving no indication that the MAPPING is the thing that is wrong. Running the real
 * validator against a candidate link at assignment time makes the mistake fail where it was
 * made, and reuses the one validator rather than writing a second, weaker copy of it here.
 */

const KindEnum = z.enum(['todolist', 'project']);

const AssignBody = z.object({
  kind: KindEnum,
  // Basecamp ids are numeric but exceed 2^31, so they travel as strings everywhere in this
  // subsystem. Digits-only is checked because an id with a stray space silently matches
  // nothing and the symptom is "my assignment did nothing".
  id: z.string().regex(/^\d+$/, 'a Basecamp container id is digits only'),
  label: z.string().min(1).max(300),
  initiativeType: z.enum(INITIATIVE_TYPES),
  initiativeKey: z.string().min(1).max(200),
  relation: z.enum(RELATIONS),
  confidence: z.number().min(0).max(1),
  // Required, and not a nicety: an undeclared container becoming evidence on somebody's
  // judgment is exactly the thing a reader will want to argue with in three months.
  evidence: z.string().min(10).max(2000),
});

const RemoveBody = z.object({
  kind: KindEnum,
  id: z.string().regex(/^\d+$/),
});

const actorOf = (req: Request): string =>
  req.admin?.email || req.admin?.role || 'unknown-admin';

/** GET the ingestion's state: health, recent runs, and the map in force. */
export async function handleGetEvidenceIngestion(
  _req: Request, res: Response,
): Promise<void> {
  try {
    const [health, runs, map] = await Promise.all([
      getIngestionHealth(SOURCE_SYSTEM),
      getRecentRuns(SOURCE_SYSTEM, 10),
      getEffectiveMap(),
    ]);
    res.json({
      success: true,
      data: {
        sourceSystem: SOURCE_SYSTEM,
        health,
        runs,
        map,
        // The proposals come off the latest run rather than being recounted, so they cannot
        // disagree with the counts shown beside them. Empty before the first run, which the
        // health note already explains in words.
        proposals: health.latest?.unmatchedContainers ?? [],
        initiatives: assignableInitiatives(),
        actor: INGESTION_ACTOR,
      },
    });
  } catch (err: any) {
    res.status(500).json({
      error: 'EvidenceIngestionUnavailable',
      message: 'The ingestion state could not be read, so no claim is made about it.',
      error_class: err?.error_class || err?.name || 'Error',
    });
  }
}

/**
 * POST a run.
 *
 * Safe to double-click: linking is idempotent, so a second run creates nothing and reports
 * its links as already present. A second run while one is still going would write a second
 * run row, which is honest — two rows mean two attempts.
 */
export async function handleRunEvidenceIngestion(
  req: Request, res: Response,
): Promise<void> {
  try {
    const result = await runBasecampTodoIngestion('manual');
    // 200 even for a `failed` run: the request succeeded and its answer is that the
    // ingestion failed. A 500 here would be the caller's error channel reporting someone
    // else's failure, and the body carries what actually went wrong.
    res.json({ success: true, data: { ...result, requestedBy: actorOf(req) } });
  } catch (err: any) {
    // `runBasecampTodoIngestion` is documented not to throw. If it does, that is a defect
    // rather than a failure mode, so it is not dressed up as a normal result.
    res.status(500).json({
      error: 'EvidenceIngestionCrashed',
      message: 'The ingestion threw rather than reporting a failed run.',
      error_class: err?.error_class || err?.name || 'Error',
    });
  }
}

/** PUT a container declaration. Upsert: correcting one is the same call as making it. */
export async function handleAssignContainer(req: Request, res: Response): Promise<void> {
  const parsed = AssignBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'InvalidAssignment',
      message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    });
    return;
  }
  const a = parsed.data;

  // The real validator, against a candidate link. See the module header.
  try {
    validateLink({
      sourceSystem: 'basecamp_todo',
      sourceId: 'assignment-precheck',
      initiativeType: a.initiativeType,
      initiativeKey: a.initiativeKey,
      relation: a.relation,
      observedAt: new Date(),
      linkedBy: INGESTION_ACTOR,
      linkMethod: 'automatic',
      confidence: a.confidence,
    });
  } catch (err: any) {
    res.status(400).json({
      error: 'InvalidAssignment',
      message: err instanceof EvidenceLinkRejected
        ? `This declaration would produce links the spine refuses. ${err.message}`
        : String(err?.message || err),
    });
    return;
  }

  try {
    await assignContainer(a, actorOf(req));
    res.json({ success: true, data: { map: await getEffectiveMap() } });
  } catch (err: any) {
    res.status(500).json({
      error: 'AssignmentFailed',
      message: 'The declaration was not stored.',
      error_class: err?.error_class || err?.name || 'Error',
    });
  }
}

/**
 * DELETE a declaration.
 *
 * Deliberately does NOT unlink the evidence it produced. Those rows stay, because having a
 * timeline silently empty itself as a side effect of editing a dropdown is how people learn
 * not to touch the dropdown. Removing a link is `unlinkEvidence`, which records who and why.
 */
export async function handleRemoveAssignment(req: Request, res: Response): Promise<void> {
  const parsed = RemoveBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'InvalidAssignment', message: 'kind and id are required' });
    return;
  }
  try {
    const removed = await removeAssignment(parsed.data.kind, parsed.data.id);
    if (!removed) {
      res.status(404).json({
        error: 'AssignmentNotFound',
        message: 'No stored declaration for that container. A seeded one cannot be deleted '
          + 'here: it lives in basecampInitiativeMap.ts and is changed by assigning over it.',
      });
      return;
    }
    res.json({
      success: true,
      data: {
        map: await getEffectiveMap(),
        note: 'Evidence already linked under this declaration was left in place. Unlink '
          + 'those individually if they are wrong, so the removal is recorded against a '
          + 'person and a reason.',
      },
    });
  } catch (err: any) {
    res.status(500).json({
      error: 'AssignmentFailed',
      message: 'The declaration was not removed.',
      error_class: err?.error_class || err?.name || 'Error',
    });
  }
}
