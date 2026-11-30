/**
 * R5 — reading and writing the ingestion's own record of itself.
 *
 * Two jobs, both of which exist so that an empty timeline can be interrogated:
 *
 *   1. RUN RECORDS. Append-only rows saying what each ingestion attempt did. The reason is
 *      in `ensureRevenueIngestionSchema`: without them, "nothing is linked" and "the linker
 *      has been broken since Tuesday" are the same screen.
 *
 *   2. THE STORED CONTAINER MAP. Ali's declarations about which Basecamp container serves
 *      which initiative, overlaid on the three-entry seed in `basecampInitiativeMap`.
 *
 * TABLE-ABSENT IS A FIRST-CLASS ANSWER, as in R3. These tables are created by a boot ensure
 * that warns and continues on failure, so a database without them is a state that really
 * occurs, and reporting "no runs yet" for "I could not look" would be the same lie this
 * subsystem exists to stop telling.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type {
  ContainerKind,
  InitiativeMapEntry,
  UnmatchedContainer,
} from './basecampInitiativeMap';
import { effectiveMap } from './basecampInitiativeMap';
import type { InitiativeType, Relation } from './evidenceLinkService';

/** How a run was started. `cron` is the scheduler; `manual` is a human in the Room. */
export type IngestionTrigger = 'cron' | 'manual';

/**
 * `partial` is the one that earns its place: a run that linked 200 of 256 and threw on the
 * rest is neither a success nor a failure, and collapsing it into either would mean a
 * half-filled timeline reading as complete or a mostly-working job reading as down.
 */
export type IngestionStatus = 'running' | 'success' | 'partial' | 'failed';

export interface IngestionRunRecord {
  id: string;
  sourceSystem: string;
  trigger: IngestionTrigger;
  status: IngestionStatus;
  considered: number;
  matched: number;
  createdLinks: number;
  alreadyLinked: number;
  blockedByUnlink: number;
  rejected: number;
  skipped: Record<string, number>;
  /** Undeclared containers this run saw, biggest first. The coverage gap, named. */
  unmatchedContainers: UnmatchedContainer[];
  correlationId: string | null;
  errorClass: string | null;
  errorSummary: string | null;
  startedAt: string;
  completedAt: string | null;
}

/** What a read of the run history found. `absent` is not `none`. */
export type RunHistoryState = 'ready' | 'absent';

export interface IngestionHealth {
  state: RunHistoryState;
  latest: IngestionRunRecord | null;
  /**
   * Whether an empty timeline may honestly be reported as a measured zero.
   *
   * False whenever nobody can show that the ingestion has ever completed cleanly — the
   * tables are missing, no run exists, or the newest run failed. This single boolean is what
   * R5 adds to every initiative's drill-down.
   */
  zeroIsTrustworthy: boolean;
  /** Why, in one sentence a reader can act on. Null only when there is nothing to explain. */
  note: string | null;
}

async function tableExists(name: string): Promise<boolean> {
  const rows = await sequelize.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = :name`,
    { type: QueryTypes.SELECT, replacements: { name } },
  );
  return (rows[0]?.n ?? 0) > 0;
}

interface RunRow {
  id: string;
  source_system: string;
  trigger: string;
  status: string;
  considered: number;
  matched: number;
  created_links: number;
  already_linked: number;
  blocked_by_unlink: number;
  rejected: number;
  skipped: Record<string, number> | null;
  unmatched_containers: UnmatchedContainer[] | null;
  correlation_id: string | null;
  error_class: string | null;
  error_summary: string | null;
  started_at: Date | string;
  completed_at: Date | string | null;
}

const iso = (v: Date | string | null): string | null => {
  if (v === null) return null;
  return v instanceof Date ? v.toISOString() : String(v);
};

const toRun = (r: RunRow): IngestionRunRecord => ({
  id: r.id,
  sourceSystem: r.source_system,
  trigger: r.trigger as IngestionTrigger,
  status: r.status as IngestionStatus,
  considered: r.considered,
  matched: r.matched,
  createdLinks: r.created_links,
  alreadyLinked: r.already_linked,
  blockedByUnlink: r.blocked_by_unlink,
  rejected: r.rejected,
  skipped: r.skipped ?? {},
  unmatchedContainers: r.unmatched_containers ?? [],
  correlationId: r.correlation_id,
  errorClass: r.error_class,
  errorSummary: r.error_summary,
  startedAt: iso(r.started_at) as string,
  completedAt: iso(r.completed_at),
});

const RUN_COLUMNS = `id, source_system, trigger, status, considered, matched,
  created_links, already_linked, blocked_by_unlink, rejected, skipped,
  unmatched_containers,
  correlation_id, error_class, error_summary, started_at, completed_at`;

/** Open a run row and return its id. The row is finished by `finishRun`. */
export async function startRun(
  sourceSystem: string, trigger: IngestionTrigger, correlationId: string,
): Promise<string | null> {
  if (!(await tableExists('revenue_ingestion_runs'))) return null;
  const rows = await sequelize.query<{ id: string }>(
    `INSERT INTO revenue_ingestion_runs (source_system, trigger, status, correlation_id)
     VALUES (:sourceSystem, :trigger, 'running', :correlationId)
     RETURNING id`,
    { type: QueryTypes.SELECT, replacements: { sourceSystem, trigger, correlationId } },
  );
  return rows[0]?.id ?? null;
}

export interface RunOutcome {
  status: IngestionStatus;
  considered: number;
  matched: number;
  createdLinks: number;
  alreadyLinked: number;
  blockedByUnlink: number;
  rejected: number;
  skipped: Record<string, number>;
  /**
   * What no human has claimed yet, in the WRITING ingester's own shape.
   *
   * Deliberately wider than `UnmatchedContainer` on the write side. The column is JSONB and
   * this table carries more than one ingester: R5 writes Basecamp containers with a
   * `todoCount`, R8 writes email counterparties with a `threadCount`. Forcing R8's proposals
   * into a Basecamp-shaped type would mean calling a thread count a todo count, which is a
   * small lie that a later reader would believe. Each ingester's own reader knows which shape
   * its own rows carry; the read side below stays precise for R5's consumers.
   */
  unmatchedContainers: ReadonlyArray<unknown>;
  errorClass?: string | null;
  errorSummary?: string | null;
}

/** Close a run row. Never throws: a bookkeeping failure must not fail the ingestion. */
export async function finishRun(id: string | null, outcome: RunOutcome): Promise<void> {
  if (!id) return;
  try {
    await sequelize.query(
      `UPDATE revenue_ingestion_runs
          SET status = :status, considered = :considered, matched = :matched,
              created_links = :createdLinks, already_linked = :alreadyLinked,
              blocked_by_unlink = :blockedByUnlink, rejected = :rejected,
              skipped = CAST(:skipped AS jsonb),
              unmatched_containers = CAST(:unmatchedContainers AS jsonb),
              error_class = :errorClass, error_summary = :errorSummary,
              completed_at = now()
        WHERE id = :id`,
      {
        replacements: {
          id,
          status: outcome.status,
          considered: outcome.considered,
          matched: outcome.matched,
          createdLinks: outcome.createdLinks,
          alreadyLinked: outcome.alreadyLinked,
          blockedByUnlink: outcome.blockedByUnlink,
          rejected: outcome.rejected,
          skipped: JSON.stringify(outcome.skipped),
          unmatchedContainers: JSON.stringify(outcome.unmatchedContainers ?? []),
          errorClass: outcome.errorClass ?? null,
          // Truncated: an error body can be a whole stack, and the point of this column is
          // to be readable in a panel, not to be a log.
          errorSummary: outcome.errorSummary ? outcome.errorSummary.slice(0, 500) : null,
        },
      },
    );
  } catch (err: any) {
    console.warn('[R5] could not finish ingestion run row:', err?.message);
  }
}

/**
 * The latest run for one source system, and whether an empty timeline can be trusted.
 *
 * The four cases are deliberately separate sentences rather than one generic "unknown",
 * because each has a different fix: deploy the schema, run the ingestion, read the error,
 * or nothing.
 */
export async function getIngestionHealth(
  sourceSystem = 'basecamp_todo',
): Promise<IngestionHealth> {
  if (!(await tableExists('revenue_ingestion_runs'))) {
    return {
      state: 'absent',
      latest: null,
      zeroIsTrustworthy: false,
      note: 'revenue_ingestion_runs is not present in this database, so there is no record '
        + 'of whether evidence ingestion has ever run. An empty timeline below cannot be '
        + 'read as a measured zero.',
    };
  }

  const rows = await sequelize.query<RunRow>(
    `SELECT ${RUN_COLUMNS} FROM revenue_ingestion_runs
      WHERE source_system = :sourceSystem
      ORDER BY started_at DESC LIMIT 1`,
    { type: QueryTypes.SELECT, replacements: { sourceSystem } },
  );

  const latest = rows[0] ? toRun(rows[0]) : null;
  if (!latest) {
    return {
      state: 'ready',
      latest: null,
      zeroIsTrustworthy: false,
      note: `Evidence ingestion for ${sourceSystem} has never run, so nothing has had the `
        + 'chance to be linked yet. An empty timeline below is not a measured zero.',
    };
  }

  if (latest.status === 'failed') {
    return {
      state: 'ready',
      latest,
      zeroIsTrustworthy: false,
      note: `The last ${sourceSystem} ingestion FAILED at ${latest.startedAt}`
        + `${latest.errorClass ? ` (${latest.errorClass})` : ''}. An empty timeline below `
        + 'may be a gap in what could be read rather than a measured zero.',
    };
  }

  if (latest.status === 'running') {
    return {
      state: 'ready',
      latest,
      zeroIsTrustworthy: false,
      note: `A ${sourceSystem} ingestion started at ${latest.startedAt} and has not `
        + 'reported finishing. Counts below may be mid-write.',
    };
  }

  if (latest.status === 'partial') {
    return {
      state: 'ready',
      latest,
      zeroIsTrustworthy: false,
      note: `The last ${sourceSystem} ingestion completed PARTIALLY at ${latest.startedAt}: `
        + `${latest.rejected} of ${latest.matched} matched rows were refused. Some evidence `
        + 'that exists is not linked.',
    };
  }

  return { state: 'ready', latest, zeroIsTrustworthy: true, note: null };
}

/** The most recent runs, newest first, for the panel's history strip. */
export async function getRecentRuns(
  sourceSystem = 'basecamp_todo', limit = 10,
): Promise<IngestionRunRecord[]> {
  if (!(await tableExists('revenue_ingestion_runs'))) return [];
  const rows = await sequelize.query<RunRow>(
    `SELECT ${RUN_COLUMNS} FROM revenue_ingestion_runs
      WHERE source_system = :sourceSystem
      ORDER BY started_at DESC LIMIT :limit`,
    { type: QueryTypes.SELECT, replacements: { sourceSystem, limit } },
  );
  return rows.map(toRun);
}

interface MapRow {
  container_kind: string;
  container_id: string;
  label: string;
  initiative_type: string;
  initiative_key: string;
  relation: string;
  confidence: string | number;
  evidence: string;
  assigned_by: string;
}

/** Ali's stored declarations. Empty when the table is absent, which is safe: the seed stands. */
export async function getAssignedMap(): Promise<InitiativeMapEntry[]> {
  if (!(await tableExists('revenue_ingestion_container_map'))) return [];
  const rows = await sequelize.query<MapRow>(
    `SELECT container_kind, container_id, label, initiative_type, initiative_key,
            relation, confidence, evidence, assigned_by
       FROM revenue_ingestion_container_map
      ORDER BY label`,
    { type: QueryTypes.SELECT },
  );
  return rows.map((r) => ({
    kind: r.container_kind as ContainerKind,
    id: r.container_id,
    label: r.label,
    initiativeType: r.initiative_type as InitiativeType,
    initiativeKey: r.initiative_key,
    relation: r.relation as Relation,
    // NUMERIC arrives as a string from pg. Left as a Number here because the spine's
    // confidence check is numeric and a string would fail the 0-to-1 comparison silently.
    confidence: Number(r.confidence),
    evidence: r.evidence,
    source: 'assigned',
    assignedBy: r.assigned_by,
  }));
}

/** The seed with Ali's declarations layered over it: what an ingestion run will actually use. */
export async function getEffectiveMap(): Promise<InitiativeMapEntry[]> {
  return effectiveMap(await getAssignedMap());
}

export interface ContainerAssignment {
  kind: ContainerKind;
  id: string;
  label: string;
  initiativeType: InitiativeType;
  initiativeKey: string;
  relation: Relation;
  confidence: number;
  evidence: string;
}

/**
 * Declare (or re-declare) a container's initiative.
 *
 * An upsert rather than an insert, so correcting a wrong assignment is the same action as
 * making it. Note what this does NOT do: it does not unlink evidence already linked under
 * the previous declaration. Those rows stay, because deleting a human-visible timeline as a
 * side effect of editing a dropdown is the kind of surprise that makes people stop using a
 * tool. Removing them is `unlinkEvidence`, which records who did it and why.
 */
export async function assignContainer(
  a: ContainerAssignment, assignedBy: string,
): Promise<void> {
  await sequelize.query(
    `INSERT INTO revenue_ingestion_container_map (
       container_kind, container_id, label, initiative_type, initiative_key,
       relation, confidence, evidence, assigned_by
     ) VALUES (
       :kind, :id, :label, :initiativeType, :initiativeKey,
       :relation, :confidence, :evidence, :assignedBy
     )
     ON CONFLICT (container_kind, container_id) DO UPDATE SET
       label = EXCLUDED.label,
       initiative_type = EXCLUDED.initiative_type,
       initiative_key = EXCLUDED.initiative_key,
       relation = EXCLUDED.relation,
       confidence = EXCLUDED.confidence,
       evidence = EXCLUDED.evidence,
       assigned_by = EXCLUDED.assigned_by,
       updated_at = now()`,
    {
      replacements: {
        kind: a.kind,
        id: a.id,
        label: a.label,
        initiativeType: a.initiativeType,
        initiativeKey: a.initiativeKey,
        relation: a.relation,
        confidence: a.confidence,
        evidence: a.evidence,
        assignedBy,
      },
    },
  );
}

/** Withdraw a declaration. Existing links stay, for the reason `assignContainer` gives. */
export async function removeAssignment(kind: ContainerKind, id: string): Promise<boolean> {
  const rows = await sequelize.query<{ container_id: string }>(
    `DELETE FROM revenue_ingestion_container_map
      WHERE container_kind = :kind AND container_id = :id
      RETURNING container_id`,
    { type: QueryTypes.SELECT, replacements: { kind, id } },
  );
  return rows.length > 0;
}
