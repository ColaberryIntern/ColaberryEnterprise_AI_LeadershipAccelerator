/**
 * One Enterprise Client as staff see it (W32 admin page; EI1.1 SYNAPSE E-Intake).
 *
 * Moved unchanged out of routes/admin/enterpriseClientsRoutes.ts so the admin page and Ali's
 * E-Intake tab read the same assembly. It never includes the Command Center and demo links:
 * those are signed 12-hour links, minted only by a caller that means to show them
 * (the admin route adds `demo` itself; E-Intake mints them on a click).
 */
import { engagementOf } from './enterpriseEngagement';
import EnterpriseIntake from '../../models/EnterpriseIntake';
import ProjectUnderstandingRecord from '../../models/ProjectUnderstandingRecord';
import { env } from '../../config/env';
import { businessAccountFor } from './enterpriseClientBusinessAccount';
import { stageOf } from './enterpriseIntakeSync';
import { PRICE_PLACEHOLDER } from './enterpriseIntakeActions';
import { MAX_RESEARCH_ATTEMPTS, researchStateOf } from './researchClaim';

export const basecampListUrl = (i: EnterpriseIntake): string | null =>
  i.bc_todolist_id && env.enterpriseIntakeBcProjectId
    ? `https://3.basecamp.com/3945211/buckets/${env.enterpriseIntakeBcProjectId}/todolists/${i.bc_todolist_id}`
    : null;

export const basecampProjectUrl = (i: EnterpriseIntake): string | null =>
  i.bc_project_id ? `https://3.basecamp.com/3945211/projects/${i.bc_project_id}` : null;

const yearly = (h: unknown) => (h === null || h === undefined ? null : Math.round(Number(h) * 52));

/** The list row (admin list and E-Intake list share it). */
export function clientSummary(i: EnterpriseIntake) {
  return {
    id: i.id,
    company: i.company,
    fullName: i.full_name,
    role: i.role,
    email: i.email,
    stage: stageOf(i),
    service: i.service,
    engagement: engagementOf(i),
    engagementOverride: i.engagement_override || null,
    startTiming: i.start_timing,
    peopleCount: i.people_count,
    hoursPerWeek: i.hours_per_week === null ? null : Number(i.hours_per_week),
    hoursPerYear: yearly(i.hours_per_week),
    createdAt: i.createdAt,
    interviewedAt: i.interviewed_at,
    basecampUrl: basecampListUrl(i),
  };
}

export type ClientSummary = ReturnType<typeof clientSummary>;

/** Everything the admin client page shows except `demo`. */
export async function clientDetail(i: EnterpriseIntake) {
  const record = i.understanding_id ? await ProjectUnderstandingRecord.findByPk(i.understanding_id) : null;
  // W41: one Enterprise Client. Their business account (training login, coworkers) lives here too.
  const businessAccount = await businessAccountFor(i.org_id);
  return {
    ...clientSummary(i),
    phone: i.phone,
    website: i.website,
    department: i.department,
    process: i.process,
    requiredReturn: i.required_return,
    otherDeciders: i.other_deciders,
    leadId: i.lead_id,
    callConsent: i.call_consent,
    interviewedVia: i.interviewed_via,
    writeup: ((record?.items as Array<{ dimension: string; value: string }>) || []).map((x) => ({ dimension: x.dimension, value: x.value })),
    transcript: i.transcript,
    research: i.research,
    // 2026-12-22: where the research stands, so a run that gave up is shown instead of "running" forever.
    researchState: researchStateOf(i, MAX_RESEARCH_ATTEMPTS),
    researchAttempts: i.research_attempts || 0,
    pilotOptions: i.pilot_options,
    optionsEmail: { subject: i.options_email_subject, body: i.options_email_body, sentAt: i.options_email_sent_at },
    proposal: { subject: i.proposal_subject, body: i.proposal_body, draftedAt: i.proposal_drafted_at, sentAt: i.proposal_sent_at },
    signedAt: i.signed_at,
    lostAt: i.lost_at,
    lostReason: i.lost_reason,
    projectUrl: basecampProjectUrl(i),
    pricePlaceholder: PRICE_PLACEHOLDER,
    // v2: what the client planned in their visit, and whether Ali's brief went out.
    plan: {
      interviewMode: i.interview_mode || null,
      interviewScheduledFor: i.interview_scheduled_for,
      meeting: i.meeting_start ? { start: i.meeting_start, end: i.meeting_end, link: i.meeting_link } : null,
      files: (i.client_files || []).map((f) => ({ name: f.name, size: f.size, chars: f.chars, uploadedAt: f.uploaded_at })),
      aliBriefSentAt: i.ali_brief_sent_at,
    },
    businessAccount,
  };
}

export type ClientDetail = Awaited<ReturnType<typeof clientDetail>>;
