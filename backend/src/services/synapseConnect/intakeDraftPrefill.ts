import { intakeFormSchema } from '../enterpriseIntake/enterpriseIntakeService';
import { EXPRESS_RESULT } from './expressContract';
import { opportunityByKey } from './expressLibrary';
import { RETURN_INPUTS } from './returnModel';

/**
 * SC9.1 (R5_DESIGN_NOTE.md D4): what a card visit already told us, as a draft intake's answers, and what is still missing.
 * Pure. Answers use intakeFormSchema's own field names, so the schema stays the one source of truth: completeness is
 * exactly `intakeFormSchema.safeParse(answers)`'s issues.
 *
 * Mapped: name, email (lowercased), company; process from the visitor's own words, else the opportunity they opened,
 * else their own problem; hoursPerWeek from the four numbers (times a week x minutes each / 60); peopleCount when the
 * said size holds a number. Not mapped, because intakeFormSchema has no field for them: industry, place, hourly rate
 * and recovery. They stay on the card visit (the draft keeps source_session_id).
 * Never prefilled: phone and consent. The person gives those themselves on the intake screen (SC9.2).
 */
export interface CardSnapshot {
  answer_text: string | null;
  profile: unknown;
  selected_key: string | null;
  inputs: unknown;
}
export interface DraftPerson { fullName: string; email: string; company: string }

const MAX_PROCESS = 5000;
const MAX_PEOPLE = 100000;

/** The first whole number in a said size ("40 people", "about 1,200 staff"), when it is a plausible headcount. */
export function peopleFromSize(size: string | null | undefined): number | null {
  const m = /(\d[\d,]*)/.exec(size || '');
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isInteger(n) && n >= 1 && n <= MAX_PEOPLE ? n : null;
}

export function draftPrefill(card: CardSnapshot | null, person: DraftPerson): Record<string, unknown> {
  const answers: Record<string, unknown> = {
    fullName: person.fullName.trim(),
    email: person.email.trim().toLowerCase(),
    company: person.company.trim(),
  };
  if (!card) return answers;
  const profile = EXPRESS_RESULT.safeParse(card.profile);
  const opened = card.selected_key ? opportunityByKey(card.selected_key) : undefined;
  const process = (card.answer_text || '').trim() || opened?.title || (profile.success ? profile.data.custom_problem : null) || '';
  if (process) answers.process = process.slice(0, MAX_PROCESS);
  const inputs = RETURN_INPUTS.safeParse(card.inputs);
  if (inputs.success) answers.hoursPerWeek = Math.round((inputs.data.perWeek * inputs.data.minutesEach) / 60 * 10) / 10;
  const people = profile.success ? peopleFromSize(profile.data.size) : null;
  if (people !== null) answers.peopleCount = people;
  return answers;
}

/** The intake fields still missing, in the schema's order: exactly the schema's own issues, by top-level field. */
export function missingFields(answers: Record<string, unknown>): string[] {
  const res = intakeFormSchema.safeParse(answers);
  if (res.success) return [];
  const bad = new Set(res.error.issues.map((i) => String(i.path[0])));
  return Object.keys(intakeFormSchema.shape).filter((k) => bad.has(k));
}
