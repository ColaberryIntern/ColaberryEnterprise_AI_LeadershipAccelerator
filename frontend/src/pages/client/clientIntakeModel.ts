import type { IntakeDraft, IntakeStepKey } from '../../services/orgApi';

/**
 * SC9.2 (R5_DESIGN_NOTE.md D5): the client-site intake's steps, pure. The fields per step match the server's
 * intakeDraftSteps.ts; the labels are /demo-pilot's own (DemoPilotV2.tsx), so the questions do not change.
 */
export type Values = Record<string, string | boolean>;

export const STEPS: readonly { key: IntakeStepKey; title: string; fields: readonly string[] }[] = [
  { key: 'process', title: 'Your process', fields: ['service', 'department', 'startTiming', 'process'] },
  { key: 'figures', title: 'The two figures', fields: ['peopleCount', 'hoursPerWeek', 'requiredReturn', 'otherDeciders'] },
  { key: 'about', title: 'About you', fields: ['fullName', 'company', 'role', 'website'] },
  { key: 'reach', title: 'How we reach you', fields: ['phone', 'callConsent', 'consentContact'] },
];

export const LABELS: Record<string, string> = {
  service: 'Which service are you considering?',
  department: 'Department',
  startTiming: 'When do you want to start?',
  process: 'The process you would start with',
  peopleCount: 'People who do this today',
  hoursPerWeek: 'Hours a week',
  requiredReturn: 'What AI needs to return',
  otherDeciders: 'Who else decides?',
  fullName: 'Your name',
  company: 'Company',
  role: 'Your role',
  website: 'Company website',
  phone: 'Mobile number',
  callConsent: 'Permission to call',
  consentContact: 'Permission to contact you',
};

const NUMBER_FIELDS = new Set(['peopleCount', 'hoursPerWeek']);
const BOOL_FIELDS = new Set(['callConsent', 'consentContact']);

/** The stored answers as form values: numbers as text, booleans as booleans, anything missing empty. */
export function toValues(answers: Record<string, unknown>): Values {
  const v: Values = {};
  for (const s of STEPS) {
    for (const f of s.fields) {
      const a = answers[f];
      v[f] = BOOL_FIELDS.has(f) ? a === true : a === null || a === undefined ? '' : String(a);
    }
  }
  return v;
}

/** One step's answers to send: trimmed text, numbers (blank is null), booleans. Unparseable numbers go as text so the server refuses them. */
export function sliceFor(step: IntakeStepKey, values: Values): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of STEPS.find((s) => s.key === step)!.fields) {
    const raw = values[f];
    if (BOOL_FIELDS.has(f)) { out[f] = raw === true; continue; }
    const text = String(raw ?? '').trim();
    if (NUMBER_FIELDS.has(f)) { out[f] = text === '' ? null : Number.isFinite(Number(text)) ? Number(text) : text; continue; }
    out[f] = text;
  }
  return out;
}

/** Where to resume: the first step not done, else the send panel (index STEPS.length). */
export function firstOpen(draft: IntakeDraft): number {
  const i = draft.steps.findIndex((s) => !s.done);
  return i === -1 ? STEPS.length : i;
}

/** "Check" message for a 400 that names fields. */
export function fixText(fields: string[]): string {
  const names = fields.map((f) => LABELS[f]).filter(Boolean);
  return names.length ? `Check these and try again: ${names.join(', ')}.` : 'Check your answers and try again.';
}
