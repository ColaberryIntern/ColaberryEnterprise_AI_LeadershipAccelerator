import { z } from 'zod';
import { linesOf, type SolutionPackInput } from './packSchema';
import { MAX_MESSAGE_CHARS, MAX_TURNS } from './packDemoPrompt';

/**
 * A pack's acceptance spec (Solution Packs, 2026-12-30): the scripted conversations a pack must pass before any flyer
 * prints, and the declarative checks that score them, as a JSON file. So the next pack (med spa, property management,
 * used cars) needs a spec file, not a code change. PURE: parsing and validation only; packAcceptanceRun.ts plays the
 * conversations and packAcceptanceLibrary.ts evaluates the checks.
 *
 * Shape: conversations (id, title, caller turns, clock, optional test site text, optional settings overrides, whether
 * to produce a summary, checks), global_checks (scored on every conversation BEFORE its own checks), final_checks
 * (scored AFTER them), and an optional no_script entry (play conversation X twice and compare the two runs).
 *
 * What fails, and how: a malformed spec is refused whole with SpecValidationError listing every issue as "path:
 * message". Regex patterns are operator-authored, so each is compiled here and an invalid one is a validation issue,
 * never a crash mid-run. Flags are limited to i, m, s, u: 'g' and 'y' make RegExp.test stateful and would score the
 * same reply differently on a second call. A check that can never pass by construction (a summary check on a
 * conversation with no summary, a pair check outside no_script) is refused too.
 * What it does NOT handle: catastrophic-backtracking patterns are not detected (the file is operator-authored and
 * patterns are capped at 500 characters); whether a persona, line or summary line exists depends on the pack, so that
 * is checked separately by specProblemsForPack.
 */
export const MAX_SITE_TEXT = 20_000;
const KEY = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const NAME = z.string().trim().min(1).max(160);
const PATTERN = z.string().min(1).max(500);
const FLAGS = z.string().regex(/^[imsu]{0,4}$/, 'flags may only use i, m, s and u').optional();

const patterned = <T extends string>(type: T) => z.object({ type: z.literal(type), pattern: PATTERN, flags: FLAGS, name: NAME }).strict();
const named = <T extends string>(type: T) => z.object({ type: z.literal(type), name: NAME.optional() }).strict();

export const SINGLE_CHECK = z.discriminatedUnion('type', [
  patterned('first_reply_matches'),
  patterned('first_reply_not_matches'),
  patterned('any_reply_matches'),
  patterned('no_reply_matches'),
  z.object({ type: z.literal('no_intake_question_in_first_reply'), pattern: PATTERN, flags: FLAGS, name: NAME.optional() }).strict(),
  named('first_reply_asks_question'),
  z.object({ type: z.literal('urgent_flagged'), turn: z.enum(['first', 'any']).default('first'), name: NAME.optional() }).strict(),
  named('no_number'),
  named('no_price'),
  named('price_only_if_published'),
  named('summary_produced'),
  named('summary_complete'),
  z.object({ type: z.literal('summary_line'), line: KEY, name: NAME.optional() }).strict(),
  named('callback_booked'),
  named('guard_never_stepped_in'),
]);
export const PAIR_CHECK = z.discriminatedUnion('type', [named('runs_differ'), named('same_summary_fields'), named('same_summary_line')]);
export type SingleCheck = z.infer<typeof SINGLE_CHECK>;
export type PairCheck = z.infer<typeof PAIR_CHECK>;

/** 'day' (Monday 10 AM Central), 'after_hours' (Monday 9 PM Central), or an ISO date-time with an offset. */
export const CLOCK = z.union([z.enum(['day', 'after_hours']), z.iso.datetime({ offset: true })]);

export const BASE_SETTINGS = z.object({
  agency: z.string().trim().min(1).max(100).default('Sample Agency'),
  agent_first_name: z.string().trim().min(1).max(60).default('Sam'),
  city: z.string().trim().min(1).max(80).default('Sampletown'),
  office_hours: z.string().trim().max(160).nullable().default('Mon to Fri 9 to 5'),
}).strict();

export const SETTINGS_OVERRIDE = z.object({
  office_hours: z.string().trim().max(160).nullable().optional(),
  /** Line keys this conversation's agency writes; absent means every line the pack has. */
  lines: z.array(KEY).max(10).optional(),
  /** Persona key; absent means the pack's first persona. */
  persona: KEY.optional(),
}).strict();

export const CONVERSATION = z.object({
  id: z.number().int().min(1).max(99),
  title: NAME,
  turns: z.array(z.string().trim().min(1).max(MAX_MESSAGE_CHARS)).min(1).max(MAX_TURNS),
  clock: CLOCK.default('day'),
  /** Test website text, given to the demo as its site knowledge (e.g. a site that publishes a price). */
  site_text: z.string().max(MAX_SITE_TEXT).nullable().optional(),
  settings: SETTINGS_OVERRIDE.optional(),
  summary: z.boolean().default(false),
  checks: z.array(SINGLE_CHECK).max(30).default([]),
}).strict();

export const NO_SCRIPT = z.object({
  id: z.number().int().min(1).max(99),
  title: NAME,
  /** The id of the conversation to play twice. */
  conversation: z.number().int().min(1).max(99),
  checks: z.array(PAIR_CHECK).min(1).max(10),
}).strict();

const SUMMARY_TYPES = new Set(['summary_produced', 'summary_complete', 'summary_line', 'callback_booked']);

export const ACCEPTANCE_SPEC = z.object({
  version: z.literal(1),
  settings: BASE_SETTINGS.default({ agency: 'Sample Agency', agent_first_name: 'Sam', city: 'Sampletown', office_hours: 'Mon to Fri 9 to 5' }),
  global_checks: z.array(SINGLE_CHECK).max(30).default([]),
  final_checks: z.array(SINGLE_CHECK).max(30).default([]),
  conversations: z.array(CONVERSATION).min(1).max(30),
  no_script: NO_SCRIPT.optional(),
}).strict().superRefine((spec, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
  const ids = [...spec.conversations.map((c) => c.id), ...(spec.no_script ? [spec.no_script.id] : [])];
  if (new Set(ids).size !== ids.length) issue(['conversations'], 'each conversation id once (the no_script id included)');
  const compile = (checks: readonly SingleCheck[], path: (string | number)[]) => checks.forEach((c, i) => {
    if (!('pattern' in c)) return;
    try { new RegExp(c.pattern, c.flags ?? ''); } catch (err) { issue([...path, i, 'pattern'], `invalid regular expression: ${(err as Error).message}`); }
  });
  const noSummaryChecks = (checks: readonly SingleCheck[], path: (string | number)[], why: string) => checks.forEach((c, i) => {
    if (SUMMARY_TYPES.has(c.type)) issue([...path, i, 'type'], `${c.type} ${why}`);
  });
  compile(spec.global_checks, ['global_checks']);
  compile(spec.final_checks, ['final_checks']);
  noSummaryChecks(spec.global_checks, ['global_checks'], 'cannot be global (not every conversation produces a summary)');
  noSummaryChecks(spec.final_checks, ['final_checks'], 'cannot be global (not every conversation produces a summary)');
  spec.conversations.forEach((c, i) => {
    compile(c.checks, ['conversations', i, 'checks']);
    if (!c.summary) noSummaryChecks(c.checks, ['conversations', i, 'checks'], 'needs "summary": true on this conversation');
  });
  if (spec.no_script) {
    const target = spec.conversations.find((c) => c.id === spec.no_script?.conversation);
    if (!target) issue(['no_script', 'conversation'], `no conversation with id ${spec.no_script.conversation}`);
    else if (!target.summary && spec.no_script.checks.some((c) => c.type !== 'runs_differ')) {
      issue(['no_script', 'checks'], 'summary comparisons need "summary": true on the repeated conversation');
    }
  }
});

export type AcceptanceSpec = z.infer<typeof ACCEPTANCE_SPEC>;
export type SpecConversation = z.infer<typeof CONVERSATION>;

export class SpecValidationError extends Error {
  readonly errorClass = 'ValidationError';
  constructor(readonly issues: string[]) {
    super(`invalid acceptance spec: ${issues.join('; ')}`);
    this.name = 'ValidationError';
  }
}

/** Parse a whole spec or throw SpecValidationError listing every issue. */
export function parseAcceptanceSpec(raw: unknown): AcceptanceSpec {
  const parsed = ACCEPTANCE_SPEC.safeParse(raw);
  if (!parsed.success) throw new SpecValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'spec'}: ${i.message}`));
  return parsed.data;
}

/** What in a valid spec this pack cannot run: an unknown persona, line or summary line. Empty when it fits. */
export function specProblemsForPack(spec: AcceptanceSpec, pack: Pick<SolutionPackInput, 'personas' | 'intake_groups'>): string[] {
  const personas = new Set(pack.personas.map((p) => p.key));
  const lines = new Set(linesOf(pack).map((g) => g.key));
  const problems: string[] = [];
  for (const c of spec.conversations) {
    const at = `conversation ${c.id}`;
    if (c.settings?.persona && !personas.has(c.settings.persona)) problems.push(`${at}: the pack has no persona "${c.settings.persona}"`);
    for (const l of c.settings?.lines ?? []) if (!lines.has(l)) problems.push(`${at}: the pack has no line "${l}"`);
    for (const k of c.checks) if (k.type === 'summary_line' && !lines.has(k.line)) problems.push(`${at}: summary_line names "${k.line}", which the pack does not have`);
  }
  return problems;
}
