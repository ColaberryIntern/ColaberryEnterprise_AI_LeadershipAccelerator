import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { AskOutcome } from '../../db/ensureRevenueAskSchema';
import type { InitiativeType } from './evidenceLinkService';

/**
 * The write and read side of R6's question log.
 *
 * Kept in its own module, away from the orchestrator, for one reason: the log must never be able
 * to cost an answer. `recordAsk` resolves to `false` on any failure instead of throwing, and the
 * service reports that as `logged: false` on an otherwise complete answer. The inverse rule also
 * holds — a lost log is reported, never swallowed — because a log that quietly stops writing
 * would read as "nobody is asking", which is the opposite of what it would mean.
 */

/** A pointer back to one piece of evidence. Never the passage text — see the schema module. */
export interface Citation {
  /** The number the answer cites, 1-based, matching the order passages were given to the model. */
  n: number;
  linkId: string;
  title: string;
  sourceSystem: string;
  sourceUrl: string | null;
  observedAt: string;
}

export interface AskLogRow {
  initiativeType: InitiativeType;
  initiativeKey: string;
  question: string;
  answer: string | null;
  outcome: AskOutcome;
  citations: Citation[];
  linksInScope: number;
  passagesUsed: number;
  askedBy: string;
  model: string | null;
  runtimeMs: number;
  correlationId: string | null;
}

/** True when the row landed. Never throws. */
export async function recordAsk(row: AskLogRow): Promise<boolean> {
  try {
    await sequelize.query(
      `INSERT INTO revenue_room_questions
         (initiative_type, initiative_key, question, answer, outcome, citations,
          links_in_scope, passages_used, asked_by, model, runtime_ms, correlation_id)
       VALUES
         (:initiativeType, :initiativeKey, :question, :answer, :outcome, CAST(:citations AS jsonb),
          :linksInScope, :passagesUsed, :askedBy, :model, :runtimeMs, :correlationId)`,
      {
        type: QueryTypes.INSERT,
        replacements: {
          initiativeType: row.initiativeType,
          initiativeKey: row.initiativeKey,
          question: row.question,
          answer: row.answer,
          outcome: row.outcome,
          citations: JSON.stringify(row.citations),
          linksInScope: row.linksInScope,
          passagesUsed: row.passagesUsed,
          askedBy: row.askedBy,
          model: row.model,
          runtimeMs: row.runtimeMs,
          correlationId: row.correlationId,
        },
      },
    );
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(JSON.stringify({
      level: 'warn',
      service: 'backend',
      event: 'revenue_ask_log_write_failed',
      outcome: 'partial',
      error_class: 'LogWriteFailed',
      context: {
        initiative_key: row.initiativeKey,
        outcome_logged: row.outcome,
        message,
      },
    }));
    return false;
  }
}

export interface AskHistoryEntry {
  id: string;
  question: string;
  answer: string | null;
  outcome: AskOutcome;
  citations: Citation[];
  passagesUsed: number;
  askedBy: string;
  createdAt: string;
}

/**
 * The recent asks for one initiative, newest first.
 *
 * Refusals are included deliberately. The questions this initiative could not answer are the
 * measured list of what its evidence is missing, and hiding them would make a thin spine look
 * complete in exact proportion to how little it could do.
 */
export async function getAskHistory(
  initiativeType: InitiativeType,
  initiativeKey: string,
  limit = 20,
): Promise<AskHistoryEntry[] | null> {
  try {
    const rows = await sequelize.query<{
      id: string;
      question: string;
      answer: string | null;
      outcome: AskOutcome;
      citations: unknown;
      passages_used: number;
      asked_by: string;
      created_at: Date | string;
    }>(
      `SELECT id, question, answer, outcome, citations, passages_used, asked_by, created_at
         FROM revenue_room_questions
        WHERE initiative_type = :initiativeType
          AND initiative_key = :initiativeKey
        ORDER BY created_at DESC
        LIMIT :limit`,
      { type: QueryTypes.SELECT, replacements: { initiativeType, initiativeKey, limit } },
    );
    return rows.map((r) => ({
      id: r.id,
      question: r.question,
      answer: r.answer,
      outcome: r.outcome,
      citations: Array.isArray(r.citations) ? (r.citations as Citation[]) : [],
      passagesUsed: Number(r.passages_used ?? 0),
      askedBy: r.asked_by,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  } catch {
    // `null`, not `[]`. An unreadable log and a log nobody has written to are different facts,
    // and the panel draws them differently — "history unavailable" versus "no questions yet".
    return null;
  }
}
