import { sequelize } from '../config/database';

/**
 * Capability proposals and their decisions (AB1.2, CC-20261205-sch1; Ali's design 2026-12-08, SYNAPSE_AGENT_BUILDER_FLOW.html).
 *
 *   agent_capability_proposals   one row per (domain, capability): who proposed it, from where (research, the intern, the
 *                                manager, already started), where it stands (draft, with_manager, with_ali, approved,
 *                                sent_back, declined), and the manager's 7-question score with any override.
 *   agent_capability_decisions   APPEND-ONLY: every decision, by whom, at which stage, with the note and, when Ali acted
 *                                from View as, which role tab he was looking at.
 *
 * Not a second copy of the tool and change request approvals (decision C): those stay in agent_domain_change_requests. This
 * records the one thing nothing recorded before: whether a capability is wanted ("Do I need this functionality?") and
 * approved to build.
 *
 * Additive and idempotent (CREATE ... IF NOT EXISTS), run at boot by boardBoot. A failing statement is logged and boot goes
 * on; the routes then answer 503 for the role tab only.
 */
export const PROPOSAL_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS agent_capability_proposals (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     domain_key VARCHAR(80) NOT NULL,
     capability_key VARCHAR(200) NOT NULL,
     title VARCHAR(200) NOT NULL,
     summary TEXT NOT NULL DEFAULT '',
     source VARCHAR(20) NOT NULL,
     status VARCHAR(20) NOT NULL,
     proposed_by VARCHAR(320) NOT NULL,
     score JSONB,
     score_override JSONB,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     CONSTRAINT agent_capability_proposals_unique UNIQUE (domain_key, capability_key),
     CONSTRAINT agent_capability_proposals_source CHECK (source IN ('research','intern','manager','already_started')),
     CONSTRAINT agent_capability_proposals_status CHECK (status IN ('draft','with_manager','with_ali','approved','sent_back','declined','delivered'))
   )`,
  `CREATE INDEX IF NOT EXISTS agent_capability_proposals_domain_status ON agent_capability_proposals (domain_key, status)`,
  `CREATE TABLE IF NOT EXISTS agent_capability_decisions (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     proposal_id UUID NOT NULL REFERENCES agent_capability_proposals(id) ON DELETE CASCADE,
     stage VARCHAR(10) NOT NULL,
     verdict VARCHAR(12) NOT NULL,
     note TEXT NOT NULL DEFAULT '',
     decided_by VARCHAR(320) NOT NULL,
     viewing_as VARCHAR(40),
     decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     CONSTRAINT agent_capability_decisions_stage CHECK (stage IN ('send','manager','final','score','handover','pause'))
   )`,
  `CREATE INDEX IF NOT EXISTS agent_capability_decisions_proposal ON agent_capability_decisions (proposal_id, decided_at)`,
  // Release 2/3 (AB3.2 Paused, AB4.3 Delivered): additive upgrades, safe on every boot. The CHECKs are re-stated so a table made
  // by an earlier build of this file accepts the new values.
  `ALTER TABLE agent_capability_proposals ADD COLUMN IF NOT EXISTS paused_note TEXT`,
  `ALTER TABLE agent_capability_proposals ADD COLUMN IF NOT EXISTS paused_by VARCHAR(320)`,
  // AB4.3: the manager's open "Not yet" note at the hand-over (cleared on confirm). Guards a double click to one decision row.
  `ALTER TABLE agent_capability_proposals ADD COLUMN IF NOT EXISTS handover_note TEXT`,
  `ALTER TABLE agent_capability_proposals DROP CONSTRAINT IF EXISTS agent_capability_proposals_status`,
  `ALTER TABLE agent_capability_proposals ADD CONSTRAINT agent_capability_proposals_status CHECK (status IN ('draft','with_manager','with_ali','approved','sent_back','declined','delivered'))`,
  `ALTER TABLE agent_capability_decisions DROP CONSTRAINT IF EXISTS agent_capability_decisions_stage`,
  `ALTER TABLE agent_capability_decisions ADD CONSTRAINT agent_capability_decisions_stage CHECK (stage IN ('send','manager','final','score','handover','pause'))`,
  // AB4.1: a tool or change request filed against a capability, and (tools) the manager's "Do I need this tool?" before Ali.
  // One row per request; the request itself stays in agent_domain_change_requests (decision C: no second request system).
  `CREATE TABLE IF NOT EXISTS agent_request_capabilities (
     request_id UUID PRIMARY KEY,
     domain_key VARCHAR(80) NOT NULL,
     capability_key VARCHAR(200) NOT NULL,
     manager_verdict VARCHAR(12),
     manager_note TEXT NOT NULL DEFAULT '',
     manager_by VARCHAR(320),
     manager_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     CONSTRAINT agent_request_capabilities_verdict CHECK (manager_verdict IS NULL OR manager_verdict IN ('approve','decline'))
   )`,
  `CREATE INDEX IF NOT EXISTS agent_request_capabilities_cap ON agent_request_capabilities (domain_key, capability_key)`,
  // AB4.2: the ONE Basecamp group per capability, so approving twice or two tickets at once never make a second group.
  `CREATE TABLE IF NOT EXISTS agent_capability_bc_groups (
     domain_key VARCHAR(80) NOT NULL,
     capability_key VARCHAR(200) NOT NULL,
     group_id BIGINT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (domain_key, capability_key)
   )`,
  // AB4.2: the group's Basecamp page, the link back from SYNAPSE.
  `ALTER TABLE agent_capability_bc_groups ADD COLUMN IF NOT EXISTS group_url TEXT`,
];

export const PROPOSAL_TABLES = ['agent_capability_proposals', 'agent_capability_decisions', 'agent_request_capabilities', 'agent_capability_bc_groups'];

export async function ensureCapabilityProposalSchema(run: (sql: string) => Promise<unknown> = (sql) => sequelize.query(sql)): Promise<void> {
  for (const sql of PROPOSAL_STATEMENTS) {
    try { await run(sql); } catch (err) {
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'capability_proposal_schema_failed',
        outcome: 'failure', error_class: (err as Error)?.name || 'SchemaError', context: { statement: sql.slice(0, 80), message: String((err as Error)?.message || err).slice(0, 200) } }));
    }
  }
}
