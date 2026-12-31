/**
 * demoPilotModel - what /demo-pilot asks, how it is checked, and the one figure the
 * intake shows back (W28).
 *
 * Ali, 2026-11-20: the form starts the intake, the AI interview asks the rest, and the page
 * shows the time this saves from THEIR numbers (Q2 A). So the form stays short and the cost
 * question is two numbers rather than free text: people, and hours a week between them.
 * Nothing here states a figure of our own; a measured one needs a Claim Registry row first.
 */

import { phoneProblem } from '../../utils/phone';
import { ENTERPRISE_PILOT_PRICE } from '../../config/claimsRegistry';

/**
 * The service question's answers (R23 Phase 5).
 *
 * ── WHY THE VALUE AND THE LABEL ARE DIFFERENT THINGS ─────────────────────────────────────
 *
 * The label is what the buyer reads and is unchanged: Build, Guide, Train are the site's own
 * verbs, from `config/v2Pricing.ts`'s SERVICE_SHAPES. The VALUE is what gets stored, and it
 * is now the plan key the backend groups revenue by.
 *
 * Before this, the form posted the label. It happened to work for three of the four, because
 * "Build" lowercases to the key "build", and it broke on the fourth: "Not sure yet" matched
 * no plan, so a prospect who answered honestly was counted as unreadable text, beside rows
 * where nobody had answered at all.
 *
 * A label can be rewritten for commercial reasons at any time. A key cannot, because every
 * row already recorded against it must keep counting. Sending the key is what makes the copy
 * free to change. `enterprisePlansMatchTheSite.test.ts` fails if these four values stop
 * matching the backend's own, so this cannot drift unnoticed.
 */
export const SERVICE_CHOICES: readonly { value: string; label: string }[] = [
  { value: 'build', label: 'Build' },
  { value: 'guide', label: 'Guide' },
  { value: 'train', label: 'Train' },
  { value: 'not_sure', label: 'Not sure yet' },
];

export const DEPARTMENTS = [
  'Finance',
  'Operations',
  'Customer service',
  'Sales',
  'HR',
  'IT & Data',
  'Company-wide',
  'Other',
] as const;

export const START_TIMINGS = ['This month', 'This quarter', 'Next quarter', 'Just exploring'] as const;

export const WHAT_HAPPENS: readonly { n: string; title: string; body: string }[] = [
  {
    n: '1',
    title: 'A 10-minute AI interview, now or later',
    body: 'One person with the answers, instead of a 20 to 30 minute call with everyone. Add any research you already have.',
  },
  {
    n: '2',
    title: 'We do the homework',
    body: 'Your company, your industry, its trends and news, and where AI fits. Pilot options ranked by potential return.',
  },
  {
    n: '3',
    title: 'Meet with Business Development, booked in the same visit',
    body: 'Thirty minutes that start with your options, not our questions. Then you see the demo pilot and decide.',
  },
  {
    // 2026-12-13 (Ali): the paid Pilot is the step after the demo, and both ways to grow stay open.
    // WS2.7: no emoji here or in GROWTH_CHOICES (Aleem's v6 page has none; the emoji ratchet only goes down).
    n: '4',
    title: 'Start your Pilot, then grow your way',
    body:
      `Your Pilot (${ENTERPRISE_PILOT_PRICE.replace(/^From/, 'from')}) builds it for real. After that, grow one ` +
      'step at a time and let the value help fund each build, or start a bigger partnership right away.',
  },
];

/** Optional: how they want to grow after the pilot. Tells sales which conversation to have. */
export const GROWTH_CHOICES: readonly { value: string; label: string }[] = [
  { value: 'step_by_step', label: 'Step by step, and let the value help fund each next build' },
  { value: 'budget', label: 'We have a budget for a bigger project' },
  { value: 'not_sure', label: 'Not sure yet' },
];

export interface PilotForm {
  fullName: string;
  email: string;
  company: string;
  role: string;
  phone: string;
  callConsent: boolean;
  website: string;
  service: string;
  department: string;
  process: string;
  peopleCount: string;
  hoursPerWeek: string;
  requiredReturn: string;
  startTiming: string;
  otherDeciders: string;
  growthPreference: string;
  /** BE7.2: "What brought you here?", asked only of visitors from the Split the Work page. */
  heardFrom: string;
  consentContact: boolean;
}

export const EMPTY: PilotForm = {
  fullName: '',
  email: '',
  company: '',
  role: '',
  phone: '',
  callConsent: false,
  website: '',
  service: '',
  department: '',
  process: '',
  peopleCount: '',
  hoursPerWeek: '',
  requiredReturn: '',
  startTiming: '',
  otherDeciders: '',
  growthPreference: '',
  heardFrom: '',
  consentContact: false,
};

/** A typed number, or null for blank or nonsense. Never negative. */
export function figure(raw: string): number | null {
  const t = String(raw || '').replace(/,/g, '').trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * 2026-12-28: the longest answer POST /api/enterprise/intake accepts for each free-text field
 * (intakeFormSchema in backend enterpriseIntakeService.ts). Kept equal to the server's numbers so
 * the form says "too long" before sending instead of the server refusing with a reason the page
 * never showed. A buyer (William, 28 Dec) was refused four times for a process over 5,000
 * characters and only saw "That did not send".
 */
export const FIELD_LIMITS: Partial<Record<keyof PilotForm, number>> = {
  fullName: 255,
  email: 255,
  company: 255,
  role: 100,
  website: 255,
  process: 5000,
  requiredReturn: 500,
  otherDeciders: 500,
};

/** What each field is called on the page, for an error that has to name it. */
export const FIELD_LABELS: Partial<Record<keyof PilotForm, string>> = {
  fullName: 'Your name',
  email: 'Work email',
  company: 'Company',
  role: 'Your role',
  phone: 'Mobile number',
  website: 'Company website',
  service: 'What you need',
  department: 'Department',
  process: 'The process you would start with',
  peopleCount: 'People who do it',
  hoursPerWeek: 'Hours a week',
  requiredReturn: 'What AI has to return',
  startTiming: 'When you would start',
  otherDeciders: 'Who else decides',
  consentContact: 'Agreement to be contacted',
};

export const tooLongText = (limit: number, length: number): string =>
  `Please keep this under ${limit.toLocaleString('en-US')} characters (it is ${length.toLocaleString('en-US')} now). The short version is enough here; the AI interview after this form is where the detail goes.`;

export function validate(f: PilotForm): Record<string, string> {
  const e: Record<string, string> = {};
  for (const [name, limit] of Object.entries(FIELD_LIMITS) as [keyof PilotForm, number][]) {
    const length = String(f[name] ?? '').trim().length;
    if (length > limit) e[name] = tooLongText(limit, length);
  }
  if (!f.fullName.trim()) e.fullName = 'Please tell us your name';
  if (!f.email.trim()) e.email = 'Please give us a work email';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = 'That does not look like an email address';
  if (!f.company.trim()) e.company = 'Please tell us your company, so we can research it before we meet';
  if (!f.process.trim()) e.process = 'Name one process, even roughly';
  // R23 Phase 5: an answer is required, and "Not sure yet" is one of the answers.
  //
  // It is required because optional made it skippable, and a skipped question is
  // indistinguishable on the revenue board from a question nobody was asked. It costs the
  // buyer one click on a chip already on screen, and it commits them to nothing: the last
  // choice says they have not decided, which is a true and common thing to say on first
  // contact. Requiring an answer is not the same as requiring a decision.
  if (!SERVICE_CHOICES.some((c) => c.value === f.service)) {
    e.service = 'Please pick one, or "Not sure yet"';
  }
  // PH1: every public lead form requires a phone number, checked by the one shared rule.
  const phoneError = phoneProblem(f.phone);
  if (phoneError) e.phone = phoneError;
  if (f.peopleCount.trim() && figure(f.peopleCount) === null) e.peopleCount = 'A number, please';
  if (f.hoursPerWeek.trim() && figure(f.hoursPerWeek) === null) e.hoursPerWeek = 'A number, please';
  // Blocking, deliberately: consent to be contacted is a compliance surface, not a style choice.
  if (!f.consentContact) e.consentContact = 'You must agree to be contacted';
  return e;
}

/** The body POST /api/enterprise/intake takes. */
export function toIntakeBody(
  f: PilotForm,
  tracking: { utmSource?: string; utmMedium?: string; utmCampaign?: string; pageUrl?: string },
): Record<string, unknown> {
  const phone = f.phone.trim();
  return {
    fullName: f.fullName.trim(),
    email: f.email.trim(),
    company: f.company.trim(),
    role: f.role.trim(),
    phone,
    callConsent: f.callConsent,
    website: f.website.trim(),
    service: f.service,
    department: f.department,
    process: f.process.trim(),
    peopleCount: figure(f.peopleCount),
    hoursPerWeek: figure(f.hoursPerWeek),
    requiredReturn: f.requiredReturn.trim(),
    startTiming: f.startTiming,
    otherDeciders: f.otherDeciders.trim(),
    growthPreference: GROWTH_CHOICES.some((c) => c.value === f.growthPreference) ? f.growthPreference : '',
    ...(f.heardFrom ? { heardFrom: f.heardFrom } : {}),
    consentContact: f.consentContact,
    utmSource: tracking.utmSource || '',
    utmMedium: tracking.utmMedium || '',
    utmCampaign: tracking.utmCampaign || '',
    pageUrl: tracking.pageUrl || '',
  };
}

/**
 * Their process, in hours a year, from their own two numbers. `hoursPerWeek` is already the
 * total across the people, as the form asks, so the people count is context, not a factor.
 * Null when they gave no hours: no figure beats an invented one.
 */
export function hoursPerYear(hoursPerWeek: number | null): number | null {
  if (hoursPerWeek === null || !(hoursPerWeek > 0)) return null;
  return Math.round(hoursPerWeek * 52);
}

export const formatHours = (n: number): string => n.toLocaleString('en-US');
