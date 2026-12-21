/**
 * domainAgentTools: the compiled tool list for the Agent Factory domain agents (CC-20261203-q7dn).
 *
 * Reese has REESE_TOOLS and Dara has DARA_TOOLS. The ten domain agents (agentRegistry/domainAgents.ts)
 * had nothing, because no tool had ever been built for one: every approved request stopped at
 * "register the schema on the agent's tool list by hand" with no list to register it on. This is
 * that list. The first entry is read_curriculum_health_snapshots for PlatformDomainAgent.
 *
 * Registration stays compile-time, on purpose (docs/AGENT_TOOL_REQUEST_HANDOFF.md): a name gets
 * here by a reviewed code change, never by a row. Being listed means "this backend implements it
 * for this agent". It is NOT a grant: the agent still needs the tool in tools_granted (the review
 * console's grant), and it stays unusable while the agent is disabled.
 *
 * Pure data with schema-only imports, so registeredTools.ts and agentEffectiveAccessService.ts can
 * read it without pulling the models or the handlers into their boot graph.
 */
import type OpenAI from 'openai';
import { readCurriculumHealthSnapshotsSchema } from './scaffold/read_curriculum_health_snapshots/read_curriculum_health_snapshots.schema';
import { admissionsVisitorSignalsReaderSchema } from './scaffold/admissions_visitor_signals_reader/admissions_visitor_signals_reader.schema';
import { readTimerRegistryEntrySchema } from './scaffold/read_timer_registry_entry/read_timer_registry_entry.schema';
import { designTokenDriftScanSchema } from './scaffold/design_token_drift_scan/design_token_drift_scan.schema';
import { readTimerRunHistorySchema } from './scaffold/read_timer_run_history/read_timer_run_history.schema';
import { readRunFailureSchema } from './scaffold/read_run_failure/read_run_failure.schema';

export const DOMAIN_AGENT_TOOLS: Readonly<Record<string, ReadonlyArray<OpenAI.Chat.ChatCompletionTool>>> = Object.freeze({
  // read_timer_registry_entry (CC-20261210-b9e0): Quincy's approved request d0230108, Ellis task 1.
  // read_timer_run_history and read_run_failure (CC-20261221-wbaz): Ellis tasks 2 and 3, plan approved by Ali 2026-12-21.
  PlatformDomainAgent: [readCurriculumHealthSnapshotsSchema, readTimerRegistryEntrySchema, readTimerRunHistorySchema, readRunFailureSchema],
  // The second tool ever built for a domain agent (CC-20261202-r1ws), from Kalkidan Bezabeh's
  // approved request caa93019-39d3-4a4a-ab63-4ecdfa17eec4. Listed here is NOT granted: the
  // agent still needs it in tools_granted, and AdmissionsDomainAgent is disabled today, so
  // `usable` stays false until somebody grants it and switches the agent on.
  AdmissionsDomainAgent: [admissionsVisitorSignalsReaderSchema],
  // design_token_drift_scan (CC-20261218-cd73): Mihret Netsereab's approved request a3d013b3, Task 2
  // (design-system adherence) for "Maru". Listed is NOT granted, and a grant does not authorise
  // sandbox runs: Maru is at R0, and R3 runs need a separate decision.
  ProductExperienceDomainAgent: [designTokenDriftScanSchema],
});

const nameOf = (t: OpenAI.Chat.ChatCompletionTool): string | null => (t.type === 'function' ? t.function.name : null);

/** The tool names this backend implements for one domain agent, by its exact agent_name. Empty for any other. */
export function domainAgentToolNames(agentName: string): string[] {
  const tools = Object.prototype.hasOwnProperty.call(DOMAIN_AGENT_TOOLS, agentName) ? DOMAIN_AGENT_TOOLS[agentName] : [];
  return tools.map(nameOf).filter((n): n is string => n !== null);
}

/** Every domain agent tool name, for the grant gate's "is this a real tool" list. */
export function allDomainAgentToolNames(): string[] {
  return Object.keys(DOMAIN_AGENT_TOOLS).flatMap(domainAgentToolNames);
}
