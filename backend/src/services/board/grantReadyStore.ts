/**
 * The production wiring for grantReady (CC-20261222-tmag): the reads and the three governed writes, each through the
 * service that already owns it. Nothing here writes a table directly.
 *
 *   confirm -> capabilityConfirmationService.recordCapabilityConfirmation (super_admin rule, evidence rules, by name)
 *   grant   -> agentToolGrantService.grantToolToAgent (approver list, never the requester, scope ceiling, row lock)
 *   enable  -> workforce/agentReactivationService.reactivateAgent at 'observe' (the level every enabled domain agent runs at)
 *
 * Timeouts: every read is a single Postgres statement under the pool's statement timeout; there is no outbound HTTP here.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { domainAgentToolNames } from '../agentDomain/domainAgentTools';
import { loadConfirmedCapabilityIds, recordCapabilityConfirmation } from '../agentDomain/capabilityConfirmationService';
import { grantToolToAgent } from '../agentDomain/agentToolGrantService';
import type { ToolEnvironment } from '../../db/ensureAgentDomainToolRequestSchema';
import { reactivateAgent } from '../workforce/agentReactivationService';
import type { GrantReadyDeps, ReadyRow } from './grantReady';

interface RawRow {
  id: string; title: string; requested_by_identity: string; domain_key: string; agent_id: string; agent_name: string | null;
  tool_name: string; capability_id: string; environment: string | null; read_datasets: unknown; judged_threshold: string | null;
  last_verb: string | null; status: string; kind: string; tools_granted: unknown; enabled: boolean | null;
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : []);

async function loadRows(id?: string): Promise<ReadyRow[]> {
  const rows = await sequelize.query<RawRow>(
    `SELECT r.id, r.title, r.requested_by_identity, d.domain_key, d.agent_id, a.agent_name, d.tool_name, d.capability_id,
            d.environment, d.read_datasets, d.judged_threshold, r.status, r.kind, a.tools_granted, a.enabled,
            (SELECT x.verb FROM agent_domain_tool_request_decisions x WHERE x.change_request_id = r.id
              ORDER BY x.decided_at DESC LIMIT 1) AS last_verb
       FROM agent_domain_change_requests r
       JOIN agent_domain_tool_request_details d ON d.change_request_id = r.id
       LEFT JOIN ai_agents a ON a.id = d.agent_id
      WHERE r.kind = 'tool' AND r.status = 'approved' ${id ? 'AND r.id = :id' : ''}
      ORDER BY r.approved_at ASC NULLS LAST`,
    { type: QueryTypes.SELECT, replacements: id ? { id } : {} },
  );
  let tickets = new Map<string, string>();
  try {
    const { ticketUrls } = await import('./ticketStore');
    tickets = await ticketUrls('request', rows.map((r) => String(r.id)));
  } catch (err) {
    // The link is a convenience for the evidence draft; losing it never hides a ready request.
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'grant_ready_tickets_failed', error_class: (err as Error)?.name ?? 'UnknownError' }));
  }
  return rows.map((r) => ({
    id: String(r.id), title: r.title, requestedBy: r.requested_by_identity, domainKey: r.domain_key, agentId: String(r.agent_id),
    agentName: r.agent_name ?? '', toolName: r.tool_name, capabilityId: r.capability_id, environment: String(r.environment ?? ''),
    datasets: asList(r.read_datasets), judgedThreshold: String(r.judged_threshold ?? ''), lastVerb: r.last_verb, status: r.status,
    kind: r.kind, toolsGranted: asList(r.tools_granted), agentEnabled: !!r.enabled, ticketUrl: tickets.get(String(r.id)) ?? null,
  }));
}

async function roleOf(email: string): Promise<string | null> {
  const rows = await sequelize.query<{ role: string }>(
    'SELECT role FROM admin_users WHERE lower(email) = lower(:email) LIMIT 1',
    { type: QueryTypes.SELECT, replacements: { email } },
  );
  return rows[0]?.role ?? null;
}

export const sqlGrantReadyDeps: GrantReadyDeps = {
  loadRows,
  registeredTools: (agentName) => (agentName ? domainAgentToolNames(agentName) : []),
  confirmedIds: () => loadConfirmedCapabilityIds(),
  roleOf,
  confirm: async ({ email, actorRole, capabilityId, evidence }) => {
    await recordCapabilityConfirmation({ sequelize, email, actorRole, capabilityId, evidence });
  },
  grant: async (a) => {
    const r = await grantToolToAgent(sequelize, { ...a, environment: a.environment as ToolEnvironment });
    return { unchanged: r.unchanged };
  },
  enable: async (agentId) => { await reactivateAgent(agentId, 'observe'); },
};
