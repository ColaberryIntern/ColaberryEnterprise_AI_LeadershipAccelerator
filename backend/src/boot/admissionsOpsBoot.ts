import { ensureAdmissionsOpsAgentSchema } from '../db/ensureAdmissionsOpsAgentSchema';
import { ensureAdmissionsOpsSourceSchema } from '../db/ensureAdmissionsOpsSourceSchema';
import { ensureAdmissionsOpsIdentitySchema } from '../db/ensureAdmissionsOpsIdentitySchema';
import { ensureAdmissionsOpsSavedViewsSchema } from '../db/ensureAdmissionsOpsSavedViewsSchema';
import { ensureAdmissionsOpsAlertsSchema } from '../db/ensureAdmissionsOpsAlertsSchema';
import { ensureAdmissionsOpsTargetsSchema } from '../db/ensureAdmissionsOpsTargetsSchema';
import { ensureAdmissionsOpsKnowledgeSchema } from '../db/ensureAdmissionsOpsKnowledgeSchema';
import { ensureAdmissionsOpsTfcSchema } from '../db/ensureAdmissionsOpsTfcSchema';
import { ensureAdmissionsOpsComplianceSchema } from '../db/ensureAdmissionsOpsComplianceSchema';
import { ensureAdmissionsOpsReportsSchema } from '../db/ensureAdmissionsOpsReportsSchema';
import { ensureAdmissionsOpsBriefingSchema } from '../db/ensureAdmissionsOpsBriefingSchema';
import { ensureAdmissionsOpsGuideSchema } from '../db/ensureAdmissionsOpsGuideSchema';
import { registerGuide } from '../services/admissionsOps/guide/guideState';

/**
 * Admissions & Ops Command Center: everything the workspace needs at boot, in ONE place, so server.ts (4,000+ lines,
 * over the ceiling) is touched by exactly one call and never again (the boot/placementBoot.ts pattern). Later releases
 * add their ensure*Schema calls here. Each schema module is additive and idempotent.
 */
export async function startAdmissionsOps(): Promise<void> {
  await ensureAdmissionsOpsAgentSchema();
  await ensureAdmissionsOpsSourceSchema(); // AO3.1: per-system sync state
  await ensureAdmissionsOpsIdentitySchema(); // AO3.3: identity links
  await ensureAdmissionsOpsSavedViewsSchema(); // AO4.1: saved views on Students
  await ensureAdmissionsOpsAlertsSchema(); // AO5.1: alerts and per-trigger run state
  await ensureAdmissionsOpsTargetsSchema(); // AO5.2: enrollment targets, append-only
  await ensureAdmissionsOpsKnowledgeSchema(); // AO5.4: versioned knowledge and saved findings
  await ensureAdmissionsOpsTfcSchema(); // AO6.4: TFC export snapshots
  await ensureAdmissionsOpsComplianceSchema(); // AO7.3: agency requests and compliance documents
  await ensureAdmissionsOpsReportsSchema(); // AO8.1: report runs
  await ensureAdmissionsOpsBriefingSchema(); // AO8.3: morning briefings and the setting audit
  await ensureAdmissionsOpsGuideSchema(); // AO9.1: the agent mode per person
  registerGuide(); // AO9.1: intents read real modes and the global switch, and push Guide events
}
