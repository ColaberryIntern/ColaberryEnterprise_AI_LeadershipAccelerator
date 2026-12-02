import { randomUUID } from 'crypto';
import type { Sequelize } from 'sequelize';

/**
 * The D8 test data (LB2.3, CC-20261201-hn2n): the people and the government pursuit whose reads the board's sign-in and
 * queue make. Integration tests only, after db/__tests__/helpers/libraryPlatformSchema.ts. Each value below is what the
 * reading code filters on (traced at this commit; file:line in the comments):
 *   gov container     tenant slug 'refactored', org GOV_ORG_NAME, an engagement on that org (factoryDemoContainer.ts:84-93)
 *   pursuit           gov_qualifications decision 'approved_bid_pursuit', status 'active', not superseded (govPipeline.ts:88, 298)
 *   AI vetting        gov_ai_vettings on the pursuit's key, read for the close date when the pursuit has none (govPipeline.ts:316-330)
 *   build progress    contract_tracks 'solution_build' -> a project whose STORY- tasks are half verified (govPipeline.ts:268-282)
 *   assigned intern   an ACTIVE builder member who is in the active internship roster: cohort_memberships 'internship'/'active'
 *                     in an 'ai_internship' cohort (internConsoleRoster.ts:160-163)
 *   open need         one passing proposal document (current version passes) whose Gold gate is not approved:
 *                     'approval:gold', which only an approver may answer (goldGate.ts, collectProjectNeeds.ts)
 *   manager           an org_members row in the agent-domain org that an agent domain names as its manager
 *   builder           a community member whose one display name is an agent domain's intended builder
 * Rows are written through their models with `hooks: false` (DeliveryProject's and Project's hooks write lifecycle rows that
 * need a schema this setup does not build) and agent_domain_projects, which has no model, with parameterized SQL.
 */

export const APPROVER = 'approver@lib.test';
export const KES = 'kes@lib.test';
export const INTERN = 'ivy.intern@lib.test';
export const MANAGER = 'max.manager@lib.test';
export const BUILDER = 'bea.builder@lib.test';
export const OPPORTUNITY = 'gws:11111111-1111-4111-8111-111111111111';
export const VETTED_CLOSE = '2099-12-31';
const AGENT_DOMAIN_ORG_ID = 'acdfa378-3613-4e6f-850f-1bbfb9d3e789';

export interface BoardSeed { deliveryProjectId: string; internIdentityId: string; internEnrollmentId: string }

type M = { create: (v: Record<string, unknown>, o?: { hooks?: boolean }) => Promise<unknown> };
const model = async (name: string): Promise<M> => (await import(`../../../../models/${name}`)).default as M;
async function make(name: string, values: Record<string, unknown>): Promise<string> {
  const row = await (await model(name)).create(values, { hooks: false }) as { id?: unknown; get?: (k: string) => unknown };
  return String(row.get ? row.get('id') : row.id);
}

export async function seedBoardPlatform(sequelize: Sequelize): Promise<BoardSeed> {
  const tenant = await make('Tenant', { slug: 'refactored', name: 'Refactored' });
  const govOrg = await make('Organization', { name: 'Colaberry Government Contracts', tenant_id: tenant });
  await make('Organization', { id: AGENT_DOMAIN_ORG_ID, name: 'Colaberry', tenant_id: tenant });
  const engagement = await make('DeliveryEngagement', { tenant_id: tenant, organization_id: govOrg, name: 'Government Contracts - delivery engagement' });
  const program = await make('ProgramBlueprint', { name: 'Library test program' });
  const cohort = await make('Cohort', { name: 'AI Internship', start_date: '2026-01-01', core_day: 'Mon', core_time: '10:00', cohort_type: 'ai_internship' });

  const enrollment = (email: string, name: string) => make('Enrollment', { full_name: name, email, company: 'Test' });
  const internEnrollmentId = await enrollment(INTERN, 'Ivy Intern');
  const managerEnrollment = await enrollment(MANAGER, 'Max Manager');
  const builderEnrollment = await enrollment(BUILDER, 'Bea Builder');
  const internIdentityId = await make('PlatformIdentity', { primary_email: INTERN, display_name: 'Ivy Intern' });

  // The pursuit, its AI vetting and its build.
  const dp = await make('DeliveryProject', { engagement_id: engagement, tenant_id: tenant, organization_id: govOrg, name: 'Test Pursuit', slug: 'test-pursuit' });
  await make('GovQualification', { tenant_id: tenant, bidding_entity: 'Colaberry', canonical_opportunity_id: OPPORTUNITY, delivery_project_id: dp,
    decision: 'approved_bid_pursuit', status: 'active', superseded_by_id: null, version: 1,
    requirements_json: { provenance: { title: 'Test Pursuit', agency: 'Test Agency' } }, source_snapshot: null });
  await make('GovAiVetting', { tenant_id: tenant, qualification_key: OPPORTUNITY, sha256: 'a'.repeat(64), status: 'done',
    opportunity_json: { closeDate: VETTED_CLOSE }, last_uploaded_at: new Date() });
  const buildProject = await make('Project', { enrollment_id: internEnrollmentId, program_id: program, name: 'Test Pursuit build', tenant_id: tenant });
  await make('ContractTrack', { delivery_project_id: dp, track_type: 'solution_build', solution_student_project_id: buildProject });
  const list = await make('StudentTaskList', { project_id: buildProject, enrollment_id: internEnrollmentId, cluster: 'build', title: 'R1' });
  await make('StudentTask', { task_list_id: list, project_id: buildProject, title: 'S1', story_id: 'STORY-1', verified_at: new Date() });
  await make('StudentTask', { task_list_id: list, project_id: buildProject, title: 'S2', story_id: 'STORY-2', verified_at: null });

  // The assigned intern: an active builder, in the active internship roster.
  await make('DeliveryProjectMember', { delivery_project_id: dp, platform_identity_id: internIdentityId, delivery_role: 'builder', status: 'active', granted_at: new Date() });
  await make('CohortMembership', { enrollment_id: internEnrollmentId, cohort_id: cohort, membership_type: 'internship', status: 'active', joined_at: new Date() });
  await make('InternshipApplication', { enrollment_id: internEnrollmentId, state: 'active' });

  // The proposal document, its version and its Gold gate review: the open approval need.
  const docId = randomUUID();
  const versionId = randomUUID();
  await make('GovProposalDocument', { id: docId, delivery_project_id: dp, doc_key: 'technical_volume', title: 'Technical Volume', superseded: false, current_version_id: versionId });
  await make('GovProposalDocumentVersion', { id: versionId, document_id: docId, version: 1, passes: true, findings: [] });
  await make('GovProposalGateReview', { document_id: docId, gate: 'gold', status: 'pending', version_id: versionId });

  // The manager (an org_members row an agent domain names) and the builder (one display name an agent domain names).
  const member = await make('OrgMember', { org_id: AGENT_DOMAIN_ORG_ID, email: MANAGER, enrollment_id: managerEnrollment });
  await make('CommunityMember', { enrollment_id: builderEnrollment, display_name: 'Bea Builder' });
  const managerProject = await make('Project', { enrollment_id: managerEnrollment, program_id: program, tenant_id: tenant, name: 'platform build' });
  await sequelize.query(`INSERT INTO agent_domain_projects (id, tenant_id, student_project_id, domain_key, provisioned_by, manager_identity_id)
                         VALUES (:id, :tenant, :project, 'platform', 'test', :manager)`,
  { replacements: { id: randomUUID(), tenant, project: managerProject, manager: member } });
  const builderProject = await make('Project', { enrollment_id: builderEnrollment, program_id: program, tenant_id: tenant, name: 'curriculum build' });
  await sequelize.query(`INSERT INTO agent_domain_projects (id, tenant_id, student_project_id, domain_key, provisioned_by, intended_builder, intended_builder_state)
                         VALUES (:id, :tenant, :project, 'curriculum', 'test', 'Bea Builder', 'verified_active')`,
  { replacements: { id: randomUUID(), tenant, project: builderProject } });

  return { deliveryProjectId: dp, internIdentityId, internEnrollmentId };
}
