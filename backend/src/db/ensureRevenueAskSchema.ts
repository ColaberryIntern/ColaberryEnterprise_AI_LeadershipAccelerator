import { sequelize } from '../config/database';

/**
 * ensureRevenueAskSchema — R6, "Ask this initiative". One append-only log table.
 *
 * WHAT IT IS FOR. R6 lets Ram ask a question of one revenue initiative and get an answer
 * drawn only from that initiative's linked evidence. This table is the fourth item in the
 * ticket's Done-means: "Questions and answers are logged so Ali can see what Ram is
 * actually asking."
 *
 * REFUSALS ARE THE POINT OF THE LOG, NOT AN EXCEPTION TO IT. A row is written for every
 * ask, including the ones the system declined to answer. The questions it CANNOT answer are
 * the more valuable half of this table: they are a measured list of what the evidence spine
 * is missing, and they are the only honest input to deciding which Basecamp container to
 * declare next. A log that recorded only successes would make the system look complete in
 * exact proportion to how little it was asked.
 *
 * ── WHY THE TABLE IS `revenue_room_questions` ────────────────────────────────────────────
 *
 * Namespaced to the feature that owns it, per the lesson written at the top of
 * `ensureEvidenceLinkSchema.ts`: `CREATE TABLE IF NOT EXISTS` protects against a second RUN,
 * not against a second OWNER, and it cannot tell the two apart. When R3 tried to call its
 * table `evidence_links`, a table of that name already existed with different columns; the
 * create was a silent no-op and every statement after it failed against someone else's
 * schema, breaking every Revenue Room drill-down for days. A generic name here — `questions`,
 * `qa_log` — would be the same bet.
 *
 * `qa_history` already exists in this codebase and was considered. It is rejected on purpose:
 * it has no initiative columns, no refusal outcome, and it is owned and written by the
 * intelligence orchestrator. Borrowing another feature's log to carry a field it does not
 * have is how the collision above happened in the first place. The one idea taken from it is
 * a citation list stored on the row.
 *
 * NO COST COLUMN, DELIBERATELY. Model calls route through `getInstrumentedOpenAI`, which
 * already writes an `ai_events` row carrying the computed `cost_usd`. A second copy here
 * would be a second source of truth that silently disagrees the first time one write
 * succeeds and the other does not.
 *
 * THE TABLE HOLDS THE ANSWER BUT NOT THE EVIDENCE. `citations` stores pointers — the link id,
 * the title, the source URL — and never the passage text. The evidence lives in the spine and
 * in Basecamp; copying it here would create a second copy that rots the moment the original
 * changes, which is the same rule R3's table is built on.
 */

const OUTCOMES = [
  // The system answered, from retrieved evidence, with at least one citation.
  'answered',
  // Nothing is linked to this initiative at all, so there was nothing to answer from.
  'refused_no_evidence',
  // Evidence exists, but none of it matched the question. Distinct from the line above on
  // purpose: "we hold nothing" and "we hold 199 documents and none mention this" are
  // different facts about the business, and collapsing them would hide which one is true.
  'refused_no_match',
  // Evidence matched and a draft answer came back, but it failed the grounding check and
  // did not survive repair. The answer is withheld rather than shown with a caveat.
  'refused_ungrounded',
  // The model could not be reached inside the budget. NOT a refusal: refusing is a finding
  // about the evidence, and this is a finding about the upstream. A panel that drew them the
  // same way would teach people that a timeout means "no evidence".
  'unavailable',
] as const;

export type AskOutcome = (typeof OUTCOMES)[number];
export const ASK_OUTCOMES = OUTCOMES;

export function revenueAskStatements(): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS revenue_room_questions (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

       initiative_type VARCHAR(40) NOT NULL,
       initiative_key VARCHAR(255) NOT NULL,

       question TEXT NOT NULL,
       answer TEXT,
       outcome VARCHAR(30) NOT NULL,

       /* [{ linkId, title, sourceSystem, sourceUrl, observedAt }], never passage text. */
       citations JSONB NOT NULL DEFAULT '[]'::jsonb,

       /* How much evidence was in scope, and how much of it reached the model. Together these
          say whether a refusal was about an empty spine or an unlucky question. */
       links_in_scope INTEGER NOT NULL DEFAULT 0,
       passages_used INTEGER NOT NULL DEFAULT 0,

       asked_by VARCHAR(255) NOT NULL,
       model VARCHAR(100),
       runtime_ms INTEGER,
       correlation_id UUID,

       created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`,

    // The history panel reads one initiative, newest first. Everything else is rare.
    `CREATE INDEX IF NOT EXISTS idx_revenue_room_questions_initiative
       ON revenue_room_questions (initiative_type, initiative_key, created_at DESC)`,

    // "What is Ram asking lately", across every initiative.
    `CREATE INDEX IF NOT EXISTS idx_revenue_room_questions_recent
       ON revenue_room_questions (created_at DESC)`,

    // Postgres has no ADD CONSTRAINT IF NOT EXISTS, so each check is dropped and re-added.
    // Both statements are independently idempotent, which is what this module promises.
    `ALTER TABLE revenue_room_questions DROP CONSTRAINT IF EXISTS ck_revenue_room_questions_outcome`,
    `ALTER TABLE revenue_room_questions ADD CONSTRAINT ck_revenue_room_questions_outcome
       CHECK (outcome IN (${OUTCOMES.map((o) => `'${o}'`).join(', ')}))`,

    // An answered row must carry an answer. Without this, a bug that lost the text would
    // leave a row that reads as a success and shows nothing, which is the worst of both.
    `ALTER TABLE revenue_room_questions DROP CONSTRAINT IF EXISTS ck_revenue_room_questions_answer_present`,
    `ALTER TABLE revenue_room_questions ADD CONSTRAINT ck_revenue_room_questions_answer_present
       CHECK (outcome <> 'answered' OR (answer IS NOT NULL AND length(btrim(answer)) > 0))`,

    // THE TICKET'S RULE, ENFORCED BY THE DATABASE. "Every answer cites the documents it
    // used." An answered row with an empty citation list is indistinguishable from general
    // knowledge, which is the one failure this whole system exists to prevent. The service
    // layer refuses such an answer before it ever gets here; this constraint means a future
    // caller that forgets cannot write one either.
    `ALTER TABLE revenue_room_questions DROP CONSTRAINT IF EXISTS ck_revenue_room_questions_answer_cited`,
    `ALTER TABLE revenue_room_questions ADD CONSTRAINT ck_revenue_room_questions_answer_cited
       CHECK (outcome <> 'answered' OR jsonb_array_length(citations) > 0)`,
  ];
}

export async function ensureRevenueAskSchema(): Promise<void> {
  for (const sql of revenueAskStatements()) {
    try {
      await sequelize.query(sql);
    } catch (err) {
      // Self-healing by design, and the consequence is reported rather than hidden: if this
      // table is missing, R6 still answers questions and says plainly that it could not log
      // them. Losing the log must never cost the answer, and a lost log must never be
      // mistaken for nobody having asked.
      const message = err instanceof Error ? err.message : String(err);
      console.warn(JSON.stringify({
        level: 'warn',
        service: 'backend',
        event: 'ensure_revenue_ask_schema_statement_failed',
        outcome: 'partial',
        error_class: 'SchemaEnsureWarning',
        context: { statement: sql.slice(0, 80), message },
      }));
    }
  }
}
