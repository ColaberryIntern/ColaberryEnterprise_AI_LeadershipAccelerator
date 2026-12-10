/**
 * govSharathSectionData (GV2.2): the database side of govSharathSection. Every read is bounded to the live contracts'
 * delivery project ids; nothing here writes except the answer-claim table below.
 *
 * Table gov_section_need_answers: additive and lazy (CREATE TABLE IF NOT EXISTS on first use, the govAssignRuns pattern),
 * read by nothing else. ONE row per (delivery project, need key), unique, so an answer is recorded once:
 *   state 'pending'   claimed by the caller answering now (released on failure; one older than STALE_MINUTES is ignored and
 *                     replaced, so a process that died mid-answer never blocks the need)
 *   state 'answered'  answered; a second answer is a no-op (200, already: true)
 * Statement timeout: each query runs with the pool's default; the reads are indexed on delivery_project_id.
 */
import { QueryTypes } from 'sequelize';
import type { AnswerDeps, PackageDocRow, SectionContract, SectionDeps, SubmissionRow } from './govSharathSection';

export const STALE_MINUTES = 5;

async function seq() {
  const { sequelize } = await import('../../config/database');
  return sequelize;
}

let ready: Promise<void> | null = null;
async function claimsDb() {
  const s = await seq();
  if (!ready) {
    ready = (async () => {
      await s.query(`CREATE TABLE IF NOT EXISTS gov_section_need_answers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), delivery_project_id uuid NOT NULL, need_key text NOT NULL,
        answered_by text NOT NULL, state text NOT NULL DEFAULT 'pending',
        created_at timestamptz NOT NULL DEFAULT NOW(), answered_at timestamptz)`);
      await s.query(`CREATE UNIQUE INDEX IF NOT EXISTS gov_section_need_answers_one ON gov_section_need_answers (delivery_project_id, need_key)`);
    })().catch((err) => { ready = null; throw err; });
  }
  await ready;
  return s;
}

/** Every live gov contract (not passed, with a delivery project), for a gov_contracts holder: the broad list, as the gov team sees it. */
export async function liveContracts(email: string, sections: readonly string[]): Promise<SectionContract[] | null> {
  const { listGovContractsFor } = await import('./govContractsList');
  const res = await listGovContractsFor({ email, sections: sections.includes('program') ? sections : [...sections, 'program'] });
  if (!res) return null;
  const cards = res.projects as Array<{ deliveryProjectId: string | null; title: string | null; agency: string | null; stage: string;
    closeDate: string | null; updatedAt: string | null; build?: { studentProjectName?: string } | null }>;
  // GP5: a retired contract (its own head no_bid) leaves the deadline, results and needs lists; a failed read filters nothing.
  const { withoutRetired, sqlRetiredIds } = await import('../board/govRetired');
  const live = await withoutRetired(cards.filter((c) => c.stage !== 'passed' && c.deliveryProjectId), (c) => c.deliveryProjectId,
    (ids) => sqlRetiredIds(ids));
  return live
    .map((c) => ({ deliveryProjectId: String(c.deliveryProjectId), title: c.title || c.build?.studentProjectName || 'Untitled pursuit',
      agency: c.agency ?? null, closeDate: c.closeDate ?? null, updatedAt: c.updatedAt ?? null }));
}

/** The needs a gov lead answers on one contract: the intern-safe projection (no pricing, no approvals). */
export async function leadNeeds(projectId: string) {
  const { collectProjectNeeds } = await import('./proposal/collectProjectNeeds');
  const { needsForViewer, withNeedScope } = await import('./proposal/aggregateNeeds');
  return needsForViewer(withNeedScope(await collectProjectNeeds(projectId)), { includePricing: false, canApprove: false });
}

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

export function sectionDeps(viewer: { email: string; sections: readonly string[] }): SectionDeps {
  return {
    contracts: () => liveContracts(viewer.email, viewer.sections),
    needs: leadNeeds,
    async needSince(ids) {
      const rows: Array<{ pid: string; need_key: string; since: unknown }> = await (await seq()).query(
        `SELECT delivery_project_id::text AS pid, need_key, MIN(created_at) AS since FROM gov_proposal_document_gaps
          WHERE delivery_project_id IN (:ids) AND need_key IS NOT NULL AND resolution = 'open' GROUP BY 1, 2`,
        { replacements: { ids }, type: QueryTypes.SELECT });
      return new Map(rows.map((r) => [`${r.pid}:${r.need_key}`, iso(r.since)!]));
    },
    async packageDocs(ids): Promise<PackageDocRow[]> {
      const rows: Array<{ pid: string; doc_key: string; superseded: boolean; passes: boolean; gold_status: string | null; version_at: unknown }> =
        await (await seq()).query(
          `SELECT d.delivery_project_id::text AS pid, d.doc_key, d.superseded, v.passes, gr.status AS gold_status, v.created_at AS version_at
             FROM gov_proposal_documents d
             JOIN gov_proposal_document_versions v ON d.current_version_id = v.id
             LEFT JOIN gov_proposal_gate_reviews gr ON gr.document_id = d.id AND gr.gate = 'gold'
            WHERE d.delivery_project_id IN (:ids)`,
          { replacements: { ids }, type: QueryTypes.SELECT });
      return rows.map((r) => ({ projectId: r.pid, versionAt: iso(r.version_at),
        doc: { docKey: r.doc_key, passes: !!r.passes, superseded: !!r.superseded, goldApproved: r.gold_status === 'approved' } }));
    },
    async submissions(ids): Promise<SubmissionRow[]> {
      const rows: Array<{ pid: string; status: string; outcome: string; externally_submitted_at: unknown; external_ref: string | null }> =
        await (await seq()).query(
          `SELECT delivery_project_id::text AS pid, status, outcome, externally_submitted_at, external_ref FROM gov_submission
            WHERE delivery_project_id IN (:ids)`,
          { replacements: { ids }, type: QueryTypes.SELECT });
      return rows.map((r) => ({ projectId: r.pid, status: r.status, outcome: r.outcome,
        externallySubmittedAt: iso(r.externally_submitted_at), externalRef: r.external_ref ?? null }));
    },
    now: () => Date.now(),
  };
}

export function answerDeps(viewer: { email: string; sections: readonly string[] }): AnswerDeps {
  const rep = (projectId: string, key: string) => ({ pid: projectId, key });
  return {
    contracts: () => liveContracts(viewer.email, viewer.sections),
    needs: leadNeeds,
    async existing(projectId, key) {
      const rows: Array<{ state: 'pending' | 'answered'; answered_at: unknown; stale: boolean }> = await (await claimsDb()).query(
        `SELECT state, answered_at, (state = 'pending' AND created_at < NOW() - make_interval(mins => :stale)) AS stale
           FROM gov_section_need_answers WHERE delivery_project_id = :pid AND need_key = :key`,
        { replacements: { ...rep(projectId, key), stale: STALE_MINUTES }, type: QueryTypes.SELECT });
      const r = rows[0];
      if (!r || r.stale) return null;
      return { state: r.state, answeredAt: iso(r.answered_at) };
    },
    async claim(projectId, key, by) {
      const s = await claimsDb();
      // A stale pending claim (the answering process died) is cleared first, then the one row is claimed.
      await s.query(`DELETE FROM gov_section_need_answers WHERE delivery_project_id = :pid AND need_key = :key AND state = 'pending'
          AND created_at < NOW() - make_interval(mins => :stale)`, { replacements: { ...rep(projectId, key), stale: STALE_MINUTES } });
      const got: unknown[] = await s.query(`INSERT INTO gov_section_need_answers (delivery_project_id, need_key, answered_by)
          VALUES (CAST(:pid AS uuid), :key, :by) ON CONFLICT (delivery_project_id, need_key) DO NOTHING RETURNING id`,
        { replacements: { ...rep(projectId, key), by: by.toLowerCase() }, type: QueryTypes.SELECT });
      return got.length === 1;
    },
    async markAnswered(projectId, key) {
      const rows: Array<{ answered_at: unknown }> = await (await claimsDb()).query(
        `UPDATE gov_section_need_answers SET state = 'answered', answered_at = NOW() WHERE delivery_project_id = :pid AND need_key = :key
          RETURNING answered_at`, { replacements: rep(projectId, key), type: QueryTypes.SELECT });
      return iso(rows[0]?.answered_at) ?? new Date().toISOString();
    },
    async release(projectId, key) {
      await (await claimsDb()).query(`DELETE FROM gov_section_need_answers WHERE delivery_project_id = :pid AND need_key = :key AND state = 'pending'`,
        { replacements: rep(projectId, key) });
    },
    async forget(projectId, key) {
      await (await claimsDb()).query(`DELETE FROM gov_section_need_answers WHERE delivery_project_id = :pid AND need_key = :key AND state = 'answered'`,
        { replacements: rep(projectId, key) });
    },
    async ingest(projectId, answers, actor) {
      const { ingestCollectionAnswers } = await import('./proposal/collectionForm');
      return ingestCollectionAnswers(projectId, answers, actor);
    },
  };
}
