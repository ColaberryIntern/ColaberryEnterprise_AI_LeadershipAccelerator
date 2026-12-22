/**
 * enterpriseIntakeService - the Colaberry Enterprise intake, Phase 1 (W28).
 *
 *     "an intake process that starts from the moment they decide to fill out the form...
 *      upon completing that they can have the AI call them."  (Ali, 2026-11-20)
 *
 * Decisions (Ali, 2026-11-20): the AI interview runs right after the form (Q1 A); the time
 * figure shown is built from their own numbers (Q2 A); calls come from a new Enterprise
 * agent with its own number (Q3 A).
 *
 * What this module owns is only the Enterprise door. The interview itself is the ONE intake
 * (`runIntakeTurn` / `finishIntake`, shared with AI Flotation and the admin side), so the
 * mirror rule holds: a change to how we interview changes it everywhere. Two things differ
 * here, on purpose:
 *   - No student project is built: every turn and every call ends with `buildFor: none`, because
 *     that route starts a student-mode build. The first finished interview starts the client's
 *     Command Center and demo instead (enterpriseIntakeDemo, through sbp/clientDemo), for Ali to
 *     show on the call. It is never shown or sent to the client automatically.
 *   - The written brief is composed on the server from the stored form and put in front of
 *     the conversation, so the interviewer never asks what the form already answered and
 *     the browser cannot rewrite what the form said.
 */
import { randomUUID } from 'crypto';
import { z } from 'zod';
import EnterpriseIntake from '../../models/EnterpriseIntake';
import { createLead, leadSchema } from '../leadService';
import { capturePhoneConsent } from '../consent/capturePhoneConsent';
import { requiredPhone } from '../../schemas/phone';
import { runIntakeTurn, boundTurns } from '../delivery/projectIntake';
import type { IntakeOutcome } from '../delivery/projectIntake';
import { requestInstantCallback } from '../callbackRequestService';
import { env } from '../../config/env';
import { normalizeService, serviceLabel } from '../revenueFlow/enterprisePlans';
import { ENTERPRISE_INTAKE_SOURCE } from './enterpriseIntakeSource';
import { resolveAgentId } from '../synthflowService';
import { isVoicePathAllowed } from '../voice/voiceCallPaths';
import { openClientListSoon, postInterviewSoon } from './enterpriseIntakeBasecamp';
import { accountSoon } from './enterpriseClientAccount';
import { clientResearchBlock } from './enterpriseIntakeFiles';
import { engagementFrom } from './enterpriseEngagement';
import { guideFocusLines } from './enterpriseIntakeSteps';
import { trainingBriefLines } from './enterpriseIntakeTrainingText';
import { noteLeadContentSoon } from '../brandContent/contentAttribution';

export const FORM_TYPE = 'demo_pilot_request';

const text = (max: number) => z.string().trim().max(max).optional().default('');
const figure = (max: number) => z.number().min(0).max(max).nullable().optional().default(null);

export const intakeFormSchema = z.object({
  fullName: z.string().trim().min(1, 'Name is required').max(255),
  email: z.string().trim().email('Invalid email address').max(255),
  company: z.string().trim().min(1, 'Company is required').max(255),
  role: text(100),
  // PH1 (Ali 2026-11-19): every public lead form requires a phone number. Same rule as /api/leads.
  phone: requiredPhone,
  callConsent: z.boolean().optional().default(false),
  website: text(255),
  /**
   * R23 Phase 5: canonicalized, not rejected.
   *
   * The form now submits one of `build`, `guide`, `train` or `not_sure`, and this is where
   * that becomes the stored contract: `normalizeService` maps today's display words, a
   * buyer's own "not sure" phrasing and any case or spacing onto those four, so the revenue
   * funnel groups on a key instead of guessing from prose.
   *
   * It is deliberately NOT `z.enum([...])`. A strict enum here would answer 400 to every
   * submission from a page loaded before the deploy, and on a lead form a dropped
   * submission is unrecoverable because nobody writes in to say their form failed. See
   * `normalizeService`'s header for the full argument.
   */
  service: text(50).transform(normalizeService),
  department: text(100),
  process: z.string().trim().min(1, 'Name one process').max(5000),
  peopleCount: figure(100000),
  hoursPerWeek: figure(100000),
  requiredReturn: text(500),
  startTiming: text(50),
  otherDeciders: text(500),
  /**
   * 2026-12-13 (Ali): optional "How would you like to grow after the pilot?" on /demo-pilot.
   * One of step_by_step / budget / not_sure, or blank. Not a column: it rides in the lead's
   * written brief so sales knows which conversation to have, with no schema change.
   */
  growthPreference: text(50),
  consentContact: z.literal(true, { message: 'Consent is required' }),
  utmSource: text(255),
  utmMedium: text(255),
  utmCampaign: text(255),
  /**
   * BE7.2: cut, not refused. An address is ours to store, not theirs to get right, and a long one (a click id, a tracked
   * link) used to fail the whole form.
   */
  pageUrl: z.string().trim().optional().default('').transform((s) => s.slice(0, 500)),
  /** BE7.2: "What brought you here?", asked only of visitors from the Split the Work page. Kept beside the tracked source. */
  heardFrom: z.string().trim().optional().default('').transform((s) => s.slice(0, 50)),
});

export type IntakeForm = z.infer<typeof intakeFormSchema>;

/** A number we may dial: the person gave one AND ticked "the AI may call me". */
export const callable = (i: { phone: string; call_consent: boolean }): boolean =>
  i.call_consent && i.phone.replace(/\D/g, '').length >= 7;

/**
 * Whether "Call me now" can work at all on this server: voice on, a key, an agent the dial would
 * actually use (resolveAgentId, so this and the dial can never disagree), and the intake's path on
 * the VOICE_CALL_PATHS allowlist. Anything missing means typing only.
 */
export const voiceConfigured = (): boolean =>
  Boolean(env.enableVoiceCalls && env.synthflowApiKey
    && resolveAgentId({ callType: 'callback', brandSlug: ENTERPRISE_INTAKE_SOURCE })
    && isVoicePathAllowed(ENTERPRISE_INTAKE_SOURCE));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function findIntake(token: string): Promise<EnterpriseIntake | null> {
  if (!UUID.test(String(token || ''))) return null;
  return EnterpriseIntake.findByPk(token);
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

/**
 * Everything the form said, as the person's own opening message. It is the lead's message
 * (so the existing pipeline sees every answer), the first turn of the typed interview, and
 * the brief the call opens from.
 */
/** The words for the optional growth answer, or null when blank or unknown. */
export function growthLabel(v: string | undefined): string | null {
  switch ((v || '').trim()) {
    case 'step_by_step': return 'Step by step, letting the value help fund each next build';
    case 'budget': return 'Has a budget for a bigger project';
    case 'not_sure': return 'Not sure yet';
    default: return null;
  }
}

export function writtenBrief(i: {
  company: string; role: string; website: string; service: string; department: string;
  process: string; people_count: number | null; hours_per_week: number | null;
  required_return: string; start_timing: string; other_deciders: string;
  engagement_override?: string | null; train_answers?: unknown; growth_preference?: string;
}): string {
  // 2026-12-05: a Guide interview covers the team plan; a Train client's questionnaire answers ride along.
  const engagement = engagementFrom(i.engagement_override, i.service);
  const extra = engagement === 'guide' ? guideFocusLines() : engagement === 'train' ? trainingBriefLines(i.train_answers) : [];
  const people = num(i.people_count);
  const hours = num(i.hours_per_week);
  const cost =
    people !== null || hours !== null
      ? [people !== null ? `${people} ${people === 1 ? 'person' : 'people'}` : null,
         hours !== null ? `${hours} hours a week in total` : null].filter(Boolean).join(', ')
      : 'not stated';
  const or = (v: string) => (v && v.trim()) || 'not stated';
  return [
    `Company: ${or(i.company)}${i.website ? ` (${i.website})` : ''}`,
    `My role: ${or(i.role)}`,
    // The row stores a key; a person reading the brief gets the words. One value, one
    // rendering of it, rather than a second stored field that can disagree with the first.
    `Service considered: ${or(serviceLabel(i.service))}`,
    `Department: ${or(i.department)}`,
    '',
    'Process to start with:',
    or(i.process),
    '',
    `Who does it today: ${cost}`,
    `What AI needs to return: ${or(i.required_return)}`,
    `When we want to start: ${or(i.start_timing)}`,
    `Who else decides: ${or(i.other_deciders)}`,
    ...(growthLabel(i.growth_preference) ? [`After the pilot: ${growthLabel(i.growth_preference)}`] : []),
    ...(extra.length ? ['', ...extra] : []),
  ].join('\n');
}

export interface CreatedIntake {
  token: string;
  callAvailable: boolean;
}

/**
 * The form arrives: write the lead (the pipeline everyone already watches), record the
 * phone permission against the number, then open the intake.
 */
export async function createEnterpriseIntake(
  form: IntakeForm,
  meta: { ipAddress: string | null; userAgent: string | null },
): Promise<CreatedIntake> {
  const row = {
    full_name: form.fullName,
    email: form.email.toLowerCase(),
    company: form.company,
    role: form.role,
    phone: form.phone,
    call_consent: Boolean(form.callConsent && form.phone),
    website: form.website,
    service: form.service,
    department: form.department,
    process: form.process,
    people_count: form.peopleCount === null ? null : Math.round(form.peopleCount),
    hours_per_week: form.hoursPerWeek,
    required_return: form.requiredReturn,
    start_timing: form.startTiming,
    other_deciders: form.otherDeciders,
  };

  const leadData = leadSchema.parse({
    name: form.fullName,
    email: form.email,
    company: form.company,
    title: form.role,
    phone: form.phone,
    message: writtenBrief({ ...row, growth_preference: form.growthPreference }),
    form_type: FORM_TYPE,
    consent_contact: true,
    phone_consent: row.call_consent,
    // Words, not the key. `interest_area` is read by the growth-journey classifier, the AI
    // message service and the acquisition panels, all of which were written against the
    // display words this field has always carried. Canonicalizing the stored intake row is
    // the point of this phase; silently changing what a dozen downstream readers see is not.
    interest_area: serviceLabel(form.service),
    timeline: form.startTiming.slice(0, 50),
    utm_source: form.utmSource,
    utm_medium: form.utmMedium,
    utm_campaign: form.utmCampaign,
    page_url: form.pageUrl,
  });
  const { lead } = await createLead(leadData);

  // Before the response, as /api/leads does: a stored number must never exist without the
  // grant that lets us call it.
  await capturePhoneConsent({
    phone: leadData.phone,
    email: leadData.email,
    phoneConsent: leadData.phone_consent,
    source: `lead_form:${FORM_TYPE}`,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });

  const intake = await EnterpriseIntake.create({
    ...row,
    lead_id: (lead as any)?.id ?? null,
    status: 'form',
    call_id: null,
    call_requested_at: null,
    understanding_id: null,
    interviewed_via: null,
    interviewed_at: null,
    bc_todolist_id: null,
    transcript: null,
    bc_writeup_posted_at: null,
  });

  // BE7.2: which post or video brought them. After the lead exists, never in its way.
  const leadId = Number((lead as { id?: number } | null)?.id);
  if (leadId && form.pageUrl) void noteLeadContentSoon({ leadId, pageUrl: form.pageUrl, heardFrom: form.heardFrom, form: FORM_TYPE });

  // W29: the client's Basecamp list. After the response is decided, never in its way.
  openClientListSoon(intake.id);
  // W38: the client's business account (training login, invite coworkers), same rule.
  accountSoon(intake.id);

  return { token: intake.id, callAvailable: voiceConfigured() && callable(intake) };
}

const factsOf = (i: EnterpriseIntake) => ({ name: i.full_name, company: i.company || null, role: i.role || null });

export type EnterpriseTurnResult =
  | { done: false; message: string; exchanges?: number }
  | { done: true; message: string; understood: boolean };

/**
 * One turn of the typed interview. The browser sends only the conversation; the brief is
 * put back in front of it here, from the stored form.
 */
export async function runEnterpriseInterviewTurn(
  intake: EnterpriseIntake,
  rawTurns: unknown,
): Promise<EnterpriseTurnResult> {
  const spoken = boundTurns(rawTurns);
  // v2: research they uploaded rides along with the form (fenced as data, capped), so the
  // interview skips what their documents already answer.
  const docs = clientResearchBlock(intake, 3000);
  const turns = [{ role: 'user' as const, text: docs ? `${writtenBrief(intake)}

${docs}` : writtenBrief(intake) }, ...spoken];
  const result = await runIntakeTurn({
    turns,
    facts: factsOf(intake),
    sourceRef: `enterprise-chat:${intake.id}`,
    leadId: intake.lead_id,
    buildFor: { kind: 'none' },
  });
  if (!result.done) return { done: false, message: result.message, exchanges: result.exchanges };

  const transcript = [...spoken, { role: 'assistant' as const, text: result.message }]
    .map((t) => `${t.role === 'assistant' ? 'AI' : 'Them'}: ${t.text}`)
    .join('\n');
  const understood = await recordInterviewed(intake, result, 'chat', transcript);
  return { done: true, message: result.message, understood };
}

async function recordInterviewed(
  intake: EnterpriseIntake,
  outcome: IntakeOutcome,
  via: 'chat' | 'call',
  transcript: string | null = null,
): Promise<boolean> {
  const ok = (outcome.understanding === 'created' || outcome.understanding === 'deduplicated') && !!outcome.understanding_id;
  // The first finished interview is the record. A repeated final turn, or a webhook delivered
  // again, must not overwrite the transcript that was already posted to the client's list.
  if (ok && intake.understanding_id && intake.interviewed_at) return true;
  if (ok) {
    await intake.update({
      status: 'interviewed',
      understanding_id: outcome.understanding_id!,
      interviewed_via: via,
      interviewed_at: new Date(),
      transcript: transcript ? transcript.slice(0, 100000) : null,
    });
    // W29: the write-up and transcript go on the client's Basecamp list.
    postInterviewSoon(intake.id);
    // W30: then the homework, research and pilot options. Lazy: the research module reads
    // this one (writtenBrief), so a static import would be a cycle.
    import('./enterpriseIntakeResearch')
      .then(({ researchSoon }) => researchSoon(intake.id))
      .catch(() => undefined);
    // L13.7: and their Command Center and demo. Never awaited. If it cannot start now the sweep tries again.
    import('./enterpriseIntakeDemo')
      .then(({ demoSoon }) => demoSoon(intake.id))
      .catch((err) => console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'enterprise-intake-demo', event: 'enterprise_demo_not_attempted', outcome: 'failure', error_class: (err as Error)?.name || 'UnknownError', context: { intake_id: intake.id, message: String((err as Error)?.message || err).slice(0, 200) } })));
  }
  return ok;
}

/** Called by the shared call completion once an Enterprise intake call has a write-up. */
export async function recordEnterpriseCallOutcome(
  callId: string,
  outcome: IntakeOutcome,
  transcript: string | null = null,
): Promise<void> {
  const intake = await EnterpriseIntake.findOne({ where: { call_id: callId } });
  if (intake) await recordInterviewed(intake, outcome, 'call', transcript);
}

export type CallRequestResult =
  | { status: 'calling' | 'already_calling'; callId: string | null }
  | { status: 'not_allowed' | 'unavailable' | 'blocked' | 'failed'; reason: string };

/** "Call me now": the same call AI Flotation places, on the Enterprise agent and script. */
export async function requestEnterpriseIntakeCall(intake: EnterpriseIntake): Promise<CallRequestResult> {
  if (!callable(intake)) return { status: 'not_allowed', reason: 'no_phone_or_consent' };
  if (!voiceConfigured()) return { status: 'unavailable', reason: 'voice_not_configured' };

  const result = await requestInstantCallback(
    {
      name: intake.full_name,
      email: intake.email,
      phone: intake.phone,
      source: ENTERPRISE_INTAKE_SOURCE,
      company: intake.company || undefined,
      role: intake.role || undefined,
      message: writtenBrief(intake),
      consent_contact: true,
    } as any,
    randomUUID(),
  );

  if (result.status === 'call_initiated' || result.status === 'deduplicated') {
    if (result.call_id) {
      await intake.update({ status: 'call_requested', call_id: result.call_id, call_requested_at: new Date() });
    }
    return { status: result.status === 'deduplicated' ? 'already_calling' : 'calling', callId: result.call_id };
  }
  if (result.status === 'skipped') return { status: 'unavailable', reason: result.reason || 'skipped' };
  return { status: result.status, reason: result.reason || result.status };
}
