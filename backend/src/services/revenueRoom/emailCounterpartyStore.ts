import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import {
  declarationProblem,
  type CounterpartyEntry,
  type CounterpartyKind,
} from './emailCounterpartyMap';
import type { InitiativeType, Relation } from './evidenceLinkService';

/**
 * R8 — reading and writing the counterparty declarations.
 *
 * Separate from the matcher (`emailCounterpartyMap.ts`, pure) and from the run
 * (`emailThreadIngestion.ts`), because those two have no business knowing how a declaration is
 * stored and this has no business deciding what a declaration means.
 *
 * Nothing here removes an existing link. Un-declaring a counterparty stops FUTURE runs linking
 * its threads; it does not retract what is already on the timeline, exactly as R5's
 * `removeAssignment` does not. Retracting a link is `unlinkEvidence`, which records who did it
 * and why — and leaves the row, so a cron can never resurrect it. The two operations are kept
 * distinct on purpose: "stop claiming this correspondent is relevant" and "that specific thread
 * was a mistake" are different statements, and a single button that did both would make the
 * second one invisible.
 */

interface DeclarationRow {
  counterparty_kind: CounterpartyKind;
  counterparty_id: string;
  label: string;
  initiative_type: InitiativeType;
  initiative_key: string;
  relation: Relation;
  confidence: number | string;
  evidence: string;
  assigned_by: string;
  updated_at: Date | string;
}

export interface StoredDeclaration extends CounterpartyEntry {
  assignedBy: string;
  updatedAt: string;
}

/**
 * Stored declarations, or `null` when the table cannot be read.
 *
 * Null rather than an empty array, because a missing table is not an empty one. An empty list
 * means "nobody has declared anything"; null means "we do not know what has been declared",
 * and the run reports the difference as `seedOnly` rather than silently linking less.
 */
export async function listDeclarations(): Promise<StoredDeclaration[] | null> {
  try {
    const rows = await sequelize.query<DeclarationRow>(
      `SELECT counterparty_kind, counterparty_id, label, initiative_type, initiative_key,
              relation, confidence, evidence, assigned_by, updated_at
         FROM revenue_email_counterparties
        ORDER BY counterparty_kind, counterparty_id`,
      { type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({
      kind: r.counterparty_kind,
      id: r.counterparty_id,
      label: r.label,
      initiativeType: r.initiative_type,
      initiativeKey: r.initiative_key,
      relation: r.relation,
      confidence: Number(r.confidence),
      evidence: r.evidence,
      source: 'assigned' as const,
      assignedBy: r.assigned_by,
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  } catch {
    return null;
  }
}

export interface CounterpartyAssignment {
  kind: CounterpartyKind;
  id: string;
  label: string;
  initiativeType: InitiativeType;
  initiativeKey: string;
  relation: Relation;
  confidence: number;
  evidence: string;
}

/** A declaration this feature refuses to store. Surfaces as a 400, never a silent no-op. */
export class DeclarationRejected extends Error {
  readonly error_class = 'ValidationError';
  constructor(message: string) {
    super(message);
    this.name = 'DeclarationRejected';
  }
}

/**
 * Create or replace one declaration. Idempotent on `(kind, id)`: a second declaration for the
 * same counterparty is an edit, not an addition, because a counterparty serving two
 * initiatives at once would make every link from it ambiguous.
 */
export async function assignCounterparty(
  a: CounterpartyAssignment,
  assignedBy: string,
): Promise<void> {
  const id = (a.id || '').toLowerCase().trim();
  const problem = declarationProblem(a.kind, id);
  if (problem) throw new DeclarationRejected(problem);
  if (!a.label?.trim()) throw new DeclarationRejected('a label is required');
  if (!(a.confidence >= 0 && a.confidence <= 1)) {
    throw new DeclarationRejected('confidence must be between 0 and 1');
  }
  // The same rule the database enforces, checked here so the message is useful rather than a
  // constraint-violation string. A mapping nobody can audit is indistinguishable from a guess.
  if ((a.evidence || '').trim().length < 10) {
    throw new DeclarationRejected('say why this counterparty belongs to that initiative, in a sentence');
  }

  await sequelize.query(
    `INSERT INTO revenue_email_counterparties
       (counterparty_kind, counterparty_id, label, initiative_type, initiative_key,
        relation, confidence, evidence, assigned_by)
     VALUES (:kind, :id, :label, :initiativeType, :initiativeKey,
             :relation, :confidence, :evidence, :assignedBy)
     ON CONFLICT (counterparty_kind, counterparty_id) DO UPDATE
        SET label = EXCLUDED.label,
            initiative_type = EXCLUDED.initiative_type,
            initiative_key = EXCLUDED.initiative_key,
            relation = EXCLUDED.relation,
            confidence = EXCLUDED.confidence,
            evidence = EXCLUDED.evidence,
            assigned_by = EXCLUDED.assigned_by,
            updated_at = NOW()`,
    {
      type: QueryTypes.INSERT,
      replacements: {
        kind: a.kind,
        id,
        label: a.label.trim(),
        initiativeType: a.initiativeType,
        initiativeKey: a.initiativeKey,
        relation: a.relation,
        confidence: a.confidence,
        evidence: a.evidence.trim(),
        assignedBy,
      },
    },
  );
}

/** Remove a declaration. True when a row went. Future runs stop linking; nothing is retracted. */
export async function removeCounterparty(kind: CounterpartyKind, id: string): Promise<boolean> {
  const [, meta] = await sequelize.query(
    `DELETE FROM revenue_email_counterparties
      WHERE counterparty_kind = :kind AND counterparty_id = :id`,
    { replacements: { kind, id: (id || '').toLowerCase().trim() } },
  );
  return ((meta as unknown as number) ?? 0) > 0;
}
