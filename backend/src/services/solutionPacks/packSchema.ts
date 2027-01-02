import { z } from 'zod';
import { SOLUTION_PACK_STATUSES } from '../../db/ensureSynapseConnectSchema';
import { PRICE_POLICIES } from './packPricePolicy';

/**
 * The Solution Pack record contract (SP1.1, Solution Packs Release 1, approved by Ali 2026-12-30).
 *
 * A Solution Pack is one industry's AI front-desk blueprint. The try-it page (/solutions/<slug>), the demo's system
 * prompt, the QR codes and the half-page flyer are all generated from this one record, so they cannot drift apart.
 * The record maps 1:1 onto a pack content file (names and promise, the one job, the try-it form, personas, the agent
 * prompt with its goals, how-to-sound rules, hard rules and examples of the feel, intake fields by line, FAQs, the
 * summary template, never-say and never-ask lists, flyer copy, acceptance conversations).
 *
 * "We don't do scripts. We do prompts" (Ali): the prompt fields are instructions and examples of the feel, never
 * lines to repeat. Template variables are a closed set (PROMPT_VARS), so a typo like {Agnecy} is refused at write time
 * instead of reaching a visitor.
 *
 * Copy rules on every visitor-facing field: no em dash (U+2014), never the word "free" (whole word). never_say and
 * never_ask are exempt (they describe what must not be said). Lengths are capped so a flyer fits a half page and a
 * prompt never grows without bound. Every write goes through SOLUTION_PACK; a malformed pack is refused whole.
 */
export const PACK_SLUG = /^[a-z0-9][a-z0-9-]{1,79}$/;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** Variables a prompt, FAQ or example may use. */
export const PROMPT_VARS = ['AgentName', 'Agency', 'City', 'AgentFirstName'] as const;
export type PromptVar = (typeof PROMPT_VARS)[number];
/** Variables the summary subject may use. */
export const SUMMARY_VARS = ['LINE', 'Name', 'time'] as const;

/** The try-it form fields the page knows how to render and the demo knows how to use. */
export const TRY_IT_KEYS = ['agency', 'agent_first_name', 'website', 'city', 'office_hours', 'lines', 'persona', 'summary_email'] as const;
export type TryItKey = (typeof TRY_IT_KEYS)[number];
export const REQUIRED_TRY_IT_KEYS: readonly TryItKey[] = ['agency', 'agent_first_name', 'persona'];
export const EVERYONE_GROUP = 'everyone';

const EM_DASH = /\u2014/;
const FREE_WORD = /\bfree\b/i;

/** Why a piece of public copy is refused, or null when it is fine. Pure. */
export function copyProblem(text: string): string | null {
  if (EM_DASH.test(text)) return 'uses an em dash; use a comma, a period or "to"';
  // The message names the approved phrasings rather than the banned word (the outbound-copy scan reads every literal).
  if (FREE_WORD.test(text)) return 'uses a banned pricing word; say "$0 to start" or "No card needed" instead';
  return null;
}

/** Braced variables in a text that are not in `allowed`. */
export function unknownVars(text: string, allowed: readonly string[]): string[] {
  return [...text.matchAll(/\{([A-Za-z]+)\}/g)].map((m) => m[1]).filter((v) => !allowed.includes(v));
}

const copy = (min: number, max: number, vars: readonly string[] = PROMPT_VARS) => z.string().trim().min(min).max(max).superRefine((v, ctx) => {
  const problem = copyProblem(v);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
  const bad = unknownVars(v, vars);
  if (bad.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `unknown variable ${bad.map((b) => `{${b}}`).join(', ')}` });
});
const list = <T extends z.ZodTypeAny>(item: T, min: number, max: number) => z.array(item).min(min).max(max);

export const NAMES = z.object({
  card_label: copy(1, 120),
  card_tag: copy(1, 40),
  promise: copy(1, 120),
  backup_headlines: list(copy(1, 120), 0, 6),
  audience: copy(1, 300),
}).strict();

export const JOB = z.object({
  summary: copy(1, 200),
  steps: list(copy(1, 160), 1, 8),
  handoff: copy(1, 400),
}).strict();

export const TRY_IT_FIELD = z.object({
  key: z.enum(TRY_IT_KEYS),
  label: copy(1, 80),
  required: z.boolean(),
  notes: copy(0, 200),
}).strict();

export const PERSONA = z.object({
  key: z.string().regex(KEY),
  /** The name the agent uses ({AgentName}). Kept here, never in code: a name can change. */
  name: copy(1, 40),
  /** How it sounds, e.g. "warm"; goes into the prompt as the tone. */
  tone: copy(1, 80),
  voice: z.enum(['female', 'male']),
  /** BCP 47 primary tags; 'es' means it continues in Spanish when the caller does. */
  languages: list(z.enum(['en', 'es']), 1, 2),
}).strict();

export const EXAMPLE = z.object({ caller: copy(1, 300), agent: copy(1, 500) }).strict();

export const PROMPT = z.object({
  /** The opening instruction, with {AgentName}, {Agency}, {City}, {AgentFirstName}. */
  template: copy(1, 2000),
  goals: list(copy(1, 300), 1, 10),
  how_to_sound: list(copy(1, 300), 1, 12),
  /** Override everything, the site text included. */
  hard_rules: list(copy(1, 400), 1, 15),
  /** Examples of the feel, not lines to repeat. */
  examples: list(EXAMPLE, 0, 6),
}).strict();

export const INTAKE_FIELD = z.object({ key: z.string().regex(KEY), label: copy(1, 120), required: z.boolean() }).strict();
export const INTAKE_GROUP = z.object({
  key: z.string().regex(KEY),
  label: copy(1, 60),
  fields: list(INTAKE_FIELD, 1, 15),
}).strict();

export const FAQ = z.object({ q: copy(1, 200), a: copy(1, 800) }).strict();

export const SUMMARY = z.object({
  subject_template: copy(1, 200, SUMMARY_VARS),
  body_fields: list(copy(1, 120), 1, 10),
}).strict();

export const FLYER = z.object({
  kicker: copy(1, 80),
  headline: copy(1, 90),
  steps: z.tuple([copy(1, 140), copy(1, 140), copy(1, 140)]),
  what_you_get: list(copy(1, 120), 1, 6),
  /** Empty until the real pack is loaded; the real figure is data, never committed to the repo. */
  price_line: copy(0, 120),
  fine_print: copy(0, 200),
  qr_cta: copy(1, 80),
  footer: copy(1, 160),
}).strict();

export const ACCEPTANCE = z.object({ id: z.number().int().min(1).max(50), title: copy(1, 120), expectation: copy(1, 400) }).strict();

export const SOLUTION_PACK = z.object({
  slug: z.string().trim().regex(PACK_SLUG, 'a slug is lowercase letters, digits and hyphens (2 to 80)'),
  status: z.enum(SOLUTION_PACK_STATUSES),
  industry: copy(1, 80),
  names: NAMES,
  job: JOB,
  try_it_form: list(TRY_IT_FIELD, 1, TRY_IT_KEYS.length),
  personas: list(PERSONA, 1, 6),
  prompt: PROMPT,
  intake_groups: list(INTAKE_GROUP, 1, 10),
  faqs: list(FAQ, 0, 40),
  summary: SUMMARY,
  never_say: list(z.string().trim().min(1).max(200), 0, 30),
  never_ask: list(z.string().trim().min(1).max(200), 0, 30),
  flyer: FLYER,
  acceptance: list(ACCEPTANCE, 0, 20),
  /** Optional; absent means 'never' (packPricePolicy.ts). 'published_only' lets the demo repeat a price the site publishes. */
  price_policy: z.enum(PRICE_POLICIES).optional(),
}).strict().superRefine((p, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
  const formKeys = p.try_it_form.map((f) => f.key);
  if (new Set(formKeys).size !== formKeys.length) issue(['try_it_form'], 'each form field once');
  for (const k of REQUIRED_TRY_IT_KEYS) {
    if (!p.try_it_form.some((f) => f.key === k && f.required)) issue(['try_it_form'], `${k} must be on the form and required`);
  }
  const personaKeys = p.personas.map((x) => x.key);
  if (new Set(personaKeys).size !== personaKeys.length) issue(['personas'], 'each persona key once');
  const groupKeys = p.intake_groups.map((g) => g.key);
  if (new Set(groupKeys).size !== groupKeys.length) issue(['intake_groups'], 'each intake group once');
  if (!groupKeys.includes(EVERYONE_GROUP)) issue(['intake_groups'], `an "${EVERYONE_GROUP}" group is required`);
  p.intake_groups.forEach((g, i) => {
    const keys = g.fields.map((f) => f.key);
    if (new Set(keys).size !== keys.length) issue(['intake_groups', i, 'fields'], 'each field key once within a group');
  });
});

export type SolutionPackInput = z.infer<typeof SOLUTION_PACK>;
export type Persona = z.infer<typeof PERSONA>;
export type IntakeGroup = z.infer<typeof INTAKE_GROUP>;
export type PackFaq = z.infer<typeof FAQ>;
export type PackFlyer = z.infer<typeof FLYER>;
export type PackStatus = (typeof SOLUTION_PACK_STATUSES)[number];

/** The lines a visitor can pick on the form: every intake group except "everyone". */
export const linesOf = (p: Pick<SolutionPackInput, 'intake_groups'>): IntakeGroup[] => p.intake_groups.filter((g) => g.key !== EVERYONE_GROUP);

/** A stored pack: the record plus its id and timestamps. */
export interface SolutionPackRow extends SolutionPackInput {
  id: string;
  created_at: Date;
  updated_at: Date;
}

export class PackValidationError extends Error {
  readonly errorClass = 'ValidationError';
  constructor(readonly issues: string[]) {
    super(`invalid solution pack: ${issues.join('; ')}`);
    this.name = 'ValidationError';
  }
}

/** Parse a whole pack or throw PackValidationError listing every issue as "path: message". */
export function parsePack(raw: unknown): SolutionPackInput {
  const parsed = SOLUTION_PACK.safeParse(raw);
  if (!parsed.success) throw new PackValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'pack'}: ${i.message}`));
  return parsed.data;
}

/** Fill {Var} placeholders; an unknown or missing variable is left as written (validation already refused unknowns). */
export function fillVars(text: string, vars: Partial<Record<string, string>>): string {
  return text.replace(/\{([A-Za-z]+)\}/g, (whole, name: string) => (vars[name] !== undefined ? String(vars[name]) : whole));
}
