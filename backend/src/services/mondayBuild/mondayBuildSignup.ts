import { z } from 'zod';
import { requiredPhone } from '../../schemas/phone';
import { noteLeadContentSoon, type NoteInput } from '../brandContent/contentAttribution';
import { captureSignupConsent, SIGNUP_CONSENT_TEXT } from '../consent/captureSignupConsent';
import { capturePhoneConsent } from '../consent/capturePhoneConsent';
import { createExplorerEnrollment, pushLeadToGhl } from '../enrollmentService';
import { OPEN_HOUSE_DOOR_SOURCE_SLUG } from '../leads/doorSlugs';
import { signupDoor } from '../leads/signupDoor';
import { greetInBackground, instantAccessFor, type InstantAccess } from '../openHouse/instantAccess';
import { nextMondayBuild, type MondayBuild } from './nextMondayBuild';

/**
 * Sign-up for the Monday build session (BE7.2), the learner's door on the brand's landing page.
 *
 * NOT THE OPEN HOUSE LIST. That list sends its own reminders, countdown and follow-up about the Open House, so a Monday
 * person must never be put on it. This makes the same account through the same service, records the phone permission the
 * same way, and hands back the week's Eventbrite page, which is where the seat and the joining link come from: Eventbrite
 * has no way for us to reserve a seat on someone's behalf, and the page says so plainly.
 *
 * IDEMPOTENT on the email address: a second submit finds the account, sends no second welcome and makes no second lead.
 *
 * FAILURE. The account is the one step that may fail the request. Both consent writes, the attribution and the greeting are
 * separate and logged, because none of them may cost a person their sign-up. Nothing retries here; the person can submit again.
 */
const flag = z.union([z.boolean(), z.string().max(10)]).optional();
export const mondaySignupSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(200),
  email: z.string().trim().email('a valid email is required').max(255),
  phone: requiredPhone,
  marketing_opt_in: flag,
  phone_consent: flag,
  utm_source: z.string().trim().max(255).optional(),
  utm_medium: z.string().trim().max(255).optional(),
  utm_campaign: z.string().trim().max(255).optional(),
  page_url: z.string().trim().max(2000).optional(),
  heard_from: z.string().trim().max(50).optional(),
}).strict();
export type MondaySignup = z.infer<typeof mondaySignupSchema>;

export interface MondaySignupResult { created: boolean; session: MondayBuild | null; access: InstantAccess | null }
export interface RequestMeta { ip: string | null; userAgent: string | null; correlationId: string }

export interface MondayDeps {
  enroll: typeof createExplorerEnrollment;
  emailConsent: typeof captureSignupConsent;
  phoneConsent: typeof capturePhoneConsent;
  session: () => Promise<MondayBuild | null>;
  /** The person's lead. An account older than lead capture has none, so one is made: their answer needs somewhere to live. */
  ensureLead(body: MondaySignup): Promise<number | null>;
  note(input: NoteInput): Promise<void>;
  greet(enrollmentId: string): void;
}

const warn = (event: string, correlationId: string, err: unknown): void => console.error(JSON.stringify({
  timestamp: new Date().toISOString(), level: 'error', service: 'monday_build', event, correlation_id: correlationId, outcome: 'failure',
  error_class: (err as Error)?.name ?? 'Error', context: { message: String((err as Error)?.message ?? err).slice(0, 200) },
}));

export const defaultMondayDeps: MondayDeps = {
  enroll: createExplorerEnrollment,
  emailConsent: captureSignupConsent,
  phoneConsent: capturePhoneConsent,
  session: () => nextMondayBuild(),
  async ensureLead(body) {
    const { Lead } = await import('../../models');
    const { resolveDoorSourceId } = await import('../leads/explorerSourceAttribution');
    const { leadSource } = signupDoor('monday_build');
    const email = body.email.toLowerCase();
    const found = await Lead.findOne({ where: { email }, attributes: ['id'] });
    const [lead, made] = found ? [found, false] : await Lead.findOrCreate({
      where: { email },
      defaults: {
        name: body.name, email, phone: body.phone, source: leadSource, form_type: leadSource, status: 'new',
        source_id: (await resolveDoorSourceId(OPEN_HOUSE_DOOR_SOURCE_SLUG)).sourceId, page_url: body.page_url?.slice(0, 500),
        utm_source: body.utm_source || 'monday_build', utm_medium: body.utm_medium, utm_campaign: body.utm_campaign || 'monday_build',
      } as never,
    });
    // The same push every other new sign-up gets; a CRM hiccup never costs a person their sign-up.
    if (made) void pushLeadToGhl(lead).catch((err) => warn('monday_crm_push_failed', '', err));
    return Number((lead as unknown as { id: number }).id) || null;
  },
  note: (input) => noteLeadContentSoon(input),
  greet: (id) => { void greetInBackground(id, (err) => warn('monday_signup_greeting_failed', '', err)); },
};

export async function signUpForMonday(body: MondaySignup, meta: RequestMeta, deps: MondayDeps = defaultMondayDeps): Promise<MondaySignupResult> {
  const { enrollment, created } = await deps.enroll({
    name: body.name, email: body.email, phone: body.phone,
    utm_source: body.utm_source || 'monday_build', utm_medium: body.utm_medium, utm_campaign: body.utm_campaign || 'monday_build',
    page_url: body.page_url?.slice(0, 500), source: 'Monday build signup (public)', sourceSlug: OPEN_HOUSE_DOOR_SOURCE_SLUG,
    door: 'monday_build',
  });
  const session = await deps.session();

  const tryStep = async (event: string, step: () => Promise<unknown>): Promise<void> => {
    try { await step(); } catch (err) { warn(event, meta.correlationId, err); }
  };
  await tryStep('monday_email_consent_failed', () => deps.emailConsent({
    email: body.email, marketingOptIn: body.marketing_opt_in, source: 'landing_page:monday_build', correlationId: meta.correlationId,
    consentText: SIGNUP_CONSENT_TEXT, ipAddress: meta.ip, userAgent: meta.userAgent,
  }));
  await tryStep('monday_phone_consent_failed', () => deps.phoneConsent({
    phone: body.phone, email: body.email, phoneConsent: body.phone_consent, source: 'monday_build', correlationId: meta.correlationId,
    ipAddress: meta.ip, userAgent: meta.userAgent,
  }));
  await tryStep('monday_attribution_failed', async () => {
    const leadId = await deps.ensureLead(body);
    if (leadId === null) return;
    await deps.note({
      leadId, pageUrl: body.page_url, heardFrom: body.heard_from, form: 'monday_build',
      ...(session ? { signup: { session: 'monday_build', event_id: session.event_id, starts_at: session.starts_at } } : {}),
    });
  });

  const access = instantAccessFor(enrollment, created);
  if (access) deps.greet(enrollment.id);
  return { created, session, access };
}
