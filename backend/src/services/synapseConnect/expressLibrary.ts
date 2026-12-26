import { z } from 'zod';
import raw from './industryLibrary.json';

/**
 * The Synapse Express industry library (SC3.1): ten industries, three opportunities each, plus the general library used
 * when the visitor's industry is not recognized (kit 02_REQUIREMENTS.md: "the general business library is used and
 * nothing claims an industry"). Pure lookups only: no I/O, no model calls. The analyzer (SC3.3) and the keyword matcher
 * (SC3.2) both read opportunities from here, so the visitor's screen is the same whichever path answered.
 *
 * Source of truth: industryLibrary.json beside this file, a reviewed copy of the kit seed. Every number in it is an
 * illustrative default awaiting Ali's review at milestone M2 (question C2); NUMBERS_STATUS carries that flag so a
 * screen or email can never present them as measured results.
 *
 * The general library reuses the industry named by generalIndustryId (Professional services), as the kit's reference
 * page does, under its own id and name, so no new numbers are invented for it.
 *
 * Failure mode: the JSON is parsed against LIBRARY_SCHEMA once at module load. A malformed library throws at boot
 * (fail loud) rather than serving a half-valid blueprint. Unknown ids and keys return undefined; callers decide.
 */

const text = z.string().trim().min(1).max(200);
const keyword = z.string().trim().min(2).max(40);

export const OPPORTUNITY_SCHEMA = z.object({
  key: z.string().regex(/^[a-z]+\.[a-z_]+$/),
  title: text,
  keywords: z.array(keyword).min(1).max(12),
  blurb: text,
  unit: z.string().trim().min(1).max(40),
  perWeek: z.number().int().positive().max(10000),
  minutesEach: z.number().positive().max(1440),
  recovery: z.number().gt(0).lt(1),
  aiRoles: z.array(text).length(4),
  aiVerbs: z.array(text).length(4),
  incoming: text,
  outputs: z.array(text).length(4),
  humanGates: z.array(text).length(2),
}).strict();

export const INDUSTRY_SCHEMA = z.object({
  id: z.string().regex(/^[a-z]+$/),
  name: z.string().trim().min(1).max(60),
  icon: z.string().regex(/^ri-[a-z0-9-]+$/),
  keywords: z.array(keyword).min(1).max(20),
  sampleAnswer: z.string().trim().min(1).max(400),
  opportunities: z.array(OPPORTUNITY_SCHEMA).length(3),
}).strict();

/** The general library: the same shape as an industry, but it claims no industry, so it matches no keywords. */
export const GENERAL_SCHEMA = INDUSTRY_SCHEMA.extend({
  id: z.literal('general'),
  keywords: z.array(keyword).length(0),
}).strict();

export const LIBRARY_SCHEMA = z.object({
  version: z.number().int().positive(),
  review: z.object({ status: z.literal('illustrative_defaults'), decidedBy: text, note: z.string().min(1) }).strict(),
  source: z.string().min(1),
  generalIndustryId: z.string().min(1),
  note: z.string().min(1),
  defaultHourlyRate: z.number().positive().max(1000),
  workflowPattern: z.array(z.string().min(1)).length(8),
  industries: z.array(INDUSTRY_SCHEMA).length(10),
}).strict().superRefine((lib, ctx) => {
  const ids = lib.industries.map((i) => i.id);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'industry ids must be unique' });
  if (!ids.includes(lib.generalIndustryId)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'generalIndustryId must name an industry' });
  const keys = lib.industries.flatMap((i) => i.opportunities.map((o) => o.key));
  if (new Set(keys).size !== keys.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'opportunity keys must be unique' });
  lib.industries.forEach((i) => i.opportunities.forEach((o) => {
    if (!o.key.startsWith(`${i.id}.`)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${o.key} must start with ${i.id}.` });
  }));
});

export type Opportunity = z.infer<typeof OPPORTUNITY_SCHEMA>;
export type Industry = z.infer<typeof INDUSTRY_SCHEMA>;
export type IndustryLibrary = z.infer<typeof LIBRARY_SCHEMA>;
export type GeneralLibrary = z.infer<typeof GENERAL_SCHEMA>;
/** What a lookup by id can return: one of the ten industries, or the general library. */
export type LibraryEntry = Industry | GeneralLibrary;

export const GENERAL_ID = 'general';

/** Parse a library document; exported so tests can prove the schema rejects bad rows. Throws ZodError when invalid. */
export function parseLibrary(doc: unknown): IndustryLibrary {
  return LIBRARY_SCHEMA.parse(doc);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** Parsed once and deep-frozen: every lookup hands out read-only rows, so no caller can change another visitor's numbers. */
const LIBRARY: IndustryLibrary = deepFreeze(parseLibrary(raw));

export const NUMBERS_STATUS = LIBRARY.review.status;
export const DEFAULT_HOURLY_RATE = LIBRARY.defaultHourlyRate;

export function listIndustries(): readonly Industry[] {
  return LIBRARY.industries;
}

/**
 * The general business library: the configured industry's opportunities under id "general", claiming no industry.
 * Built once at load and checked against GENERAL_SCHEMA, so it fails loud at boot like the rest of the library.
 */
const GENERAL: GeneralLibrary = (() => {
  const base = LIBRARY.industries.find((i) => i.id === LIBRARY.generalIndustryId);
  if (!base) throw new Error(`generalIndustryId ${LIBRARY.generalIndustryId} names no industry`);
  return deepFreeze(GENERAL_SCHEMA.parse({ ...base, id: GENERAL_ID, name: 'General business', icon: 'ri-briefcase-4-line', keywords: [] }));
})();

export function generalLibrary(): GeneralLibrary {
  return GENERAL;
}

/** An industry by id; "general" returns the general library; anything else unknown returns undefined. */
export function industryById(id: string): LibraryEntry | undefined {
  if (id === GENERAL_ID) return generalLibrary();
  return LIBRARY.industries.find((i) => i.id === id);
}

/** An opportunity by its library key (for example "construction.faster_estimates"), or undefined. */
export function opportunityByKey(key: string): Opportunity | undefined {
  for (const industry of LIBRARY.industries) {
    const hit = industry.opportunities.find((o) => o.key === key);
    if (hit) return hit;
  }
  return undefined;
}

/** Every opportunity key, in library order (the analyzer's allowed list for opportunity_key). */
export function opportunityKeys(): string[] {
  return LIBRARY.industries.flatMap((i) => i.opportunities.map((o) => o.key));
}
