/**
 * cronOverrideNames: pair a schedule override with its registry row when the two are filed under
 * different names (CC-20261210-b9e0, change request BC 10598552130).
 *
 * THE PROBLEM. The scheduler (aiOpsScheduler SCHEDULE_REGISTRY) looks up its override in
 * `cron_schedule_configs` by ITS OWN name, e.g. `AdmissionsAssistant`. The agent registry
 * (`ai_agents`) names the same timer `AdmissionsAssistantAgent`. Measured on production 2026-12-11:
 * 19 of the 37 override rows are filed under the scheduler's name, so anything that paired the two
 * tables by exact name (the Operations page, Ellis's read_timer_registry_entry) showed the registry
 * schedule and "no override" for timers whose override is what really runs.
 *
 * DO NOT FIX THIS BY RENAMING ROWS. Renaming an override to the registry name would make the
 * scheduler miss it and silently fall back to its hard-coded default. The names stay; this map
 * says which belong together.
 *
 * HOW EACH PAIR WAS ESTABLISHED: not by spelling. Every registry agent's run times in
 * ai_agent_activity_logs (2026-12-11) fall on the minutes of the override it is paired with here.
 * For example, AdmissionsAssistantAgent ran at :34, its override is 4,14,24,34,44,54, and its
 * registry schedule says *\/10. The three pairs whose names differ by more than a suffix were
 * checked the same way: AdmissionsHighIntentLeadAgent at :06/:16/:26/:36 (override 6,16,...),
 * AdmissionsInsightsAgent at :10/:40 (override 10,40), OpenclawInfraMonitorAgent every 5 minutes
 * (override *\/5).
 *
 * A NEW MISMATCH IS NOT CAUGHT HERE AUTOMATICALLY. cronOverrideNames.test.ts pins every scheduler
 * name to SCHEDULE_REGISTRY and every registry name to the registry seed, so a rename on either
 * side fails a test. A brand-new timer filed under two names still needs a line added here.
 *
 * Pure: no imports, no I/O.
 */

/** Registry name (ai_agents.agent_name) -> the name its override row is filed under (the scheduler's). */
export const OVERRIDE_NAME_FOR_REGISTRY: Readonly<Record<string, string>> = Object.freeze({
  AdmissionsAssistantAgent: 'AdmissionsAssistant',
  AdmissionsCallbackManagementAgent: 'AdmissionsCallbackManagement',
  AdmissionsCallComplianceMonitor: 'AdmissionsCallCompliance',
  AdmissionsConversationContinuityAgent: 'AdmissionsConversationContinuity',
  AdmissionsConversationMemoryAgent: 'AdmissionsConversationMemory',
  AdmissionsExecutiveUpdateAgent: 'AdmissionsExecutiveUpdate',
  AdmissionsHighIntentLeadAgent: 'AdmissionsHighIntentDetection',
  AdmissionsInsightsAgent: 'AdmissionsInsightsAggregation',
  AdmissionsIntentDetectionAgent: 'AdmissionsIntentDetection',
  AdmissionsProactiveOutreachAgent: 'AdmissionsProactiveOutreach',
  AdmissionsVisitorActivityAgent: 'AdmissionsVisitorActivity',
  OpenclawBrowserWorkerAgent: 'OpenclawBrowserWorker',
  OpenclawContentResponseAgent: 'OpenclawContentResponse',
  OpenclawConversationDetectionAgent: 'OpenclawConversationDetection',
  OpenclawInfraMonitorAgent: 'OpenclawInfrastructureMonitor',
  OpenclawLearningOptimizationAgent: 'OpenclawLearningOptimization',
  OpenclawMarketSignalAgent: 'OpenclawMarketSignal',
  OpenclawSupervisorAgent: 'OpenclawSupervisor',
  OpenclawTechResearchAgent: 'OpenclawTechResearch',
});

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

const REGISTRY_FOR_OVERRIDE: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(OVERRIDE_NAME_FOR_REGISTRY).map(([reg, ovr]) => [ovr, reg])),
);

/** The name the override for this registry agent is filed under. Same name when it is not mapped. */
export function overrideNameFor(registryName: string): string {
  return has(OVERRIDE_NAME_FOR_REGISTRY, registryName) ? OVERRIDE_NAME_FOR_REGISTRY[registryName] : registryName;
}

/** The registry name for an override row's name. Same name when it is not mapped. */
export function registryNameFor(overrideName: string): string {
  return has(REGISTRY_FOR_OVERRIDE, overrideName) ? REGISTRY_FOR_OVERRIDE[overrideName] : overrideName;
}

/** Both names one timer may appear under, registry name first, without duplicates. */
export function namesForTimer(name: string): string[] {
  const reg = registryNameFor(name);
  return [...new Set([reg, overrideNameFor(reg)])];
}

/**
 * The override schedule for each registry name: enabled overrides only, keyed by the REGISTRY
 * name, an exact-name override winning over a mapped one. Used by the Operations page.
 *
 * Note on precedence: if BOTH an exact-name row and a scheduler-name row exist, the scheduler reads
 * only its own name. We still prefer the exact match here because that is what the page showed
 * before this change, so this map can only ADD pairings, never change one that already showed.
 */
export function overridesByRegistryName(
  overrides: ReadonlyArray<{ agent_name: string; active_schedule: string | null; enabled: boolean }>,
): Map<string, string> {
  const exact = new Map<string, string>();
  const mapped = new Map<string, string>();
  for (const o of overrides) {
    if (!o.enabled || !o.active_schedule) continue;
    const reg = registryNameFor(o.agent_name);
    if (reg === o.agent_name) exact.set(reg, o.active_schedule);
    else mapped.set(reg, o.active_schedule);
  }
  const out = new Map(mapped);
  for (const [k, v] of exact) out.set(k, v);
  return out;
}
