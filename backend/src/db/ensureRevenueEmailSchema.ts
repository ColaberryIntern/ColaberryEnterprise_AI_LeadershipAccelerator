import { sequelize } from '../config/database';

/**
 * ensureRevenueEmailSchema — R8, "Email ingestion". One declaration table.
 *
 * WHAT IT HOLDS. Which email counterparty belongs to which revenue initiative, declared by a
 * human. Nothing links without a row here or a seed entry in `emailCounterpartyMap.ts`, which
 * is the whole mechanism by which 70,896 threads become the few hundred that are evidence.
 *
 * ── WHY NOT REUSE `revenue_ingestion_container_map` ──────────────────────────────────────
 *
 * R5's declaration table was the obvious candidate: its `container_kind` column is free text,
 * so `'sender_domain'` would physically fit beside `'todolist'`. It is rejected on purpose.
 *
 * `ContainerKind` in `basecampInitiativeMap.ts` is a CLOSED TypeScript union of `'todolist' |
 * 'project'`, and R5's matcher reads every row of that table. Widening the union so email
 * kinds could be stored would mean R5's Basecamp matcher is handed rows it has no meaning for,
 * and would quietly make `assignContainer` able to write an email declaration that R5 then
 * tries to match a todo against. The two features would share a table whose rows only some of
 * them understand — which is the shape of the `evidence_links` collision that broke every
 * Revenue Room drill-down for days.
 *
 * Run HISTORY is shared, and that is correct: `revenue_ingestion_runs.source_system` is free
 * text and was designed to carry more than one ingester, so R8 writes `'email_thread'` rows to
 * it and `getIngestionHealth('email_thread')` reads them back. History is generic; a
 * declaration is not.
 *
 * ── WHAT IS DELIBERATELY ABSENT ──────────────────────────────────────────────────────────
 *
 * No message text, no subject, no address list, no thread contents. This table names a
 * counterparty and an initiative and nothing else. Ali's decision on 2026-11-30 was metadata
 * only, and the cheapest way to honour a rule about message bodies is to have no column that
 * could hold one.
 */

const KINDS = ['sender_address', 'sender_domain'] as const;
export type CounterpartyKindValue = (typeof KINDS)[number];
export const COUNTERPARTY_KINDS = KINDS;

export function revenueEmailStatements(): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS revenue_email_counterparties (
       /* The declaration IS the identity: one counterparty serves one initiative. A second
          declaration for the same counterparty is an edit, not an addition. */
       counterparty_kind VARCHAR(20) NOT NULL,
       counterparty_id VARCHAR(320) NOT NULL,

       label VARCHAR(200) NOT NULL,
       initiative_type VARCHAR(40) NOT NULL,
       initiative_key VARCHAR(255) NOT NULL,
       relation VARCHAR(40) NOT NULL,
       confidence NUMERIC(3,2) NOT NULL,

       /* Required, and required to be substantial. A mapping nobody can audit is
          indistinguishable from a guess, and this is the sentence someone argues with in
          three months. */
       evidence TEXT NOT NULL,

       assigned_by VARCHAR(255) NOT NULL,
       created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
       updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

       PRIMARY KEY (counterparty_kind, counterparty_id)
     )`,

    // The run reads every declaration at once, so the primary key is the only index needed.
    // Reading by initiative is rare and small.
    `CREATE INDEX IF NOT EXISTS idx_revenue_email_counterparties_initiative
       ON revenue_email_counterparties (initiative_type, initiative_key)`,

    // Postgres has no ADD CONSTRAINT IF NOT EXISTS, so each check is dropped and re-added.
    `ALTER TABLE revenue_email_counterparties DROP CONSTRAINT IF EXISTS ck_revenue_email_counterparties_kind`,
    `ALTER TABLE revenue_email_counterparties ADD CONSTRAINT ck_revenue_email_counterparties_kind
       CHECK (counterparty_kind IN (${KINDS.map((k) => `'${k}'`).join(', ')}))`,

    `ALTER TABLE revenue_email_counterparties DROP CONSTRAINT IF EXISTS ck_revenue_email_counterparties_confidence`,
    `ALTER TABLE revenue_email_counterparties ADD CONSTRAINT ck_revenue_email_counterparties_confidence
       CHECK (confidence >= 0 AND confidence <= 1)`,

    // An address must look like one and a domain must not. Enforced here as well as in the
    // service so a direct SQL insert cannot create a declaration the matcher will never hit.
    `ALTER TABLE revenue_email_counterparties DROP CONSTRAINT IF EXISTS ck_revenue_email_counterparties_shape`,
    `ALTER TABLE revenue_email_counterparties ADD CONSTRAINT ck_revenue_email_counterparties_shape
       CHECK (
         (counterparty_kind = 'sender_address' AND counterparty_id LIKE '%@%')
         OR (counterparty_kind = 'sender_domain' AND counterparty_id NOT LIKE '%@%')
       )`,

    // THE AUDIT RULE, ENFORCED BY THE DATABASE. A declaration is a human claim that one
    // correspondent's mail is evidence for a revenue bet. Without a reason recorded, the only
    // thing distinguishing it from a guess is that somebody typed it.
    `ALTER TABLE revenue_email_counterparties DROP CONSTRAINT IF EXISTS ck_revenue_email_counterparties_evidence`,
    `ALTER TABLE revenue_email_counterparties ADD CONSTRAINT ck_revenue_email_counterparties_evidence
       CHECK (length(btrim(evidence)) >= 10)`,

    // Stored lower-cased so matching never depends on how it was typed.
    `ALTER TABLE revenue_email_counterparties DROP CONSTRAINT IF EXISTS ck_revenue_email_counterparties_lower`,
    `ALTER TABLE revenue_email_counterparties ADD CONSTRAINT ck_revenue_email_counterparties_lower
       CHECK (counterparty_id = lower(counterparty_id))`,
  ];
}

export async function ensureRevenueEmailSchema(): Promise<void> {
  for (const sql of revenueEmailStatements()) {
    try {
      await sequelize.query(sql);
    } catch (err) {
      // Self-healing, and the consequence is reported rather than hidden: without this table
      // the run falls back to the seed map and says so, which links less rather than linking
      // wrongly. The failure direction matters more than the failure.
      const message = err instanceof Error ? err.message : String(err);
      console.warn(JSON.stringify({
        level: 'warn',
        service: 'backend',
        event: 'ensure_revenue_email_schema_statement_failed',
        outcome: 'partial',
        error_class: 'SchemaEnsureWarning',
        context: { statement: sql.slice(0, 80), message },
      }));
    }
  }
}
