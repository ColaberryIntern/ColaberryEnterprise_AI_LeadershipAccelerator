/**
 * planFormFactor — what KIND of digital asset a build plan produces.
 *
 * ## The gap this closes
 *
 * A build plan has always described the WORK — requirements, releases, stories, agents — and the
 * Command Center renders the management view of that work. Neither says what the thing being
 * built actually IS. Before this field the entire product-form vocabulary of a plan was
 * `StoryWorkspace`: a free-text page name and a verb, carried by 562 of 1,875 published stories
 * and absent on the other 1,313. Nothing anywhere recorded whether the deliverable was a web
 * application, something on a phone, a browser extension or a bot, so a client could read a whole
 * plan and still not know what they would be opening.
 *
 * This module is in its own file rather than in `planContract.ts` because that file was at 453
 * lines against this repository's 500-line hard ceiling, and the rule is that the next change to
 * a file near the ceiling splits before it adds.
 *
 * ## Why the model emits this, rather than the server
 *
 * It follows `StoryWorkspace`, which was moved to model-emitted on 2026-10-10 for a reason that
 * applies here unchanged: this is a CLASSIFICATION OF THE PLAN'S OWN CONTENT, not a pointer to a
 * row that exists. A model asked for a `content_sha256` invents a plausible hex string; a model
 * asked whether the brief describes field staff on phones or analysts at desks is reading the
 * brief it was given. Nothing is fabricated by answering.
 *
 * ## `undecided` is a FIRST-CLASS answer, not a missing value
 *
 * Copied deliberately from `StoryWorkspace.kind: 'headless'`, whose doc comment records why: if
 * the honest answer is not expressible the model either invents one or omits the field, and
 * omission is what made the previous attempt unmeasurable. A brief that genuinely does not say
 * must be able to say so.
 *
 * OpenAI strict structured output requires every property to appear in `required`, so the model
 * must emit this key on every plan. `undecided` is what makes that requirement honest.
 *
 * ## Absent means "not established", never "undecided"
 *
 * Every plan generated before this field exists has no `form_factor` at all. Readers must
 * distinguish three states and never collapse them:
 *
 *   - **absent**      — the plan predates the field. We never asked.
 *   - **`undecided`** — we asked and the answer was not yet knowable.
 *   - a named kind    — a decision was recorded.
 *
 * `formFactorLabel` returns a distinct string for each, and `isFormFactorDecided` is false for
 * both of the first two. This is the same rule `StoryReferences` states for itself, and the same
 * one the autonomy metrics work landed on 2026-12-09: a null is not a zero.
 *
 * ## Not to be confused with `Surface` on the Factory side
 *
 * `factoryContract.ts` has a `Surface` with `kind: 'console' | 'external'`. That answers a
 * different question — whether a screen is one we build or somewhere we do not control — and
 * lives on the gov/Factory contract, which has no stories. The two are unrelated and neither
 * replaces the other.
 */

/**
 * The closed vocabulary. Deliberately small: these are the answers that change what gets built,
 * not every label a product person might use.
 *
 * `headless_service` keeps parity with `StoryWorkspace.kind: 'headless'` so a plan whose every
 * story is background work can say so at the top too, rather than claiming a user interface it
 * does not have.
 */
export const FORM_FACTORS = [
  'web_app',
  'portal',
  'mobile_app',
  'browser_extension',
  'chat_bot',
  'embedded_widget',
  'headless_service',
  'undecided',
] as const;

export type FormFactorKind = typeof FORM_FACTORS[number];

/** Human-readable names. The Command Center and any client-facing surface must use these. */
export const FORM_FACTOR_LABELS: Record<FormFactorKind, string> = {
  web_app: 'Web application',
  portal: 'Portal in their existing site',
  mobile_app: 'Mobile app',
  browser_extension: 'Browser extension',
  chat_bot: 'Chat bot',
  embedded_widget: 'Embedded widget',
  headless_service: 'Headless service, no screens',
  undecided: 'Not decided yet',
};

/** What a reader should be shown when a plan carries no `form_factor` at all. */
export const FORM_FACTOR_NOT_ESTABLISHED = 'Not established';

export interface PlanFormFactor {
  /** The PRIMARY surface. One answer: the one a client pictures when they imagine using this. */
  kind: FormFactorKind;
  /**
   * Additional surfaces, when the product genuinely has more than one.
   *
   * Real deliverables often do — office staff in a browser plus a capture view on a phone is the
   * common shape — and a contract that could not express that would push an honest two-surface
   * answer into a dishonest one-surface one. `[]` is the common case and is emitted, not omitted.
   */
  also: FormFactorKind[];
  /** One line of nuance, or null. Never a substitute for choosing a `kind`. */
  note: string | null;
}

/**
 * The schema fragment, kept here beside the type so the two cannot drift, and spread into
 * `BUILD_PLAN_JSON_SCHEMA` by `planContract.ts`. The round-trip test in
 * `__tests__/planContract.test.ts` fails if they disagree.
 */
export const FORM_FACTOR_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'also', 'note'],
  properties: {
    kind: {
      type: 'string',
      enum: [...FORM_FACTORS],
      description:
        'What the client will actually open. Choose from the brief, not from habit: '
        + "'web_app' a standalone browser application; 'portal' signed-in pages inside their "
        + "existing site; 'mobile_app' installed on a phone; 'browser_extension' riding on top "
        + "of a site they already use; 'chat_bot' a conversational surface in Slack, Teams or "
        + "WhatsApp; 'embedded_widget' a component inside someone else's product; "
        + "'headless_service' no screens at all, an API or a job. Emit 'undecided' when the "
        + 'brief genuinely does not say. Guessing here is worse than saying undecided, because '
        + 'every screen in the plan is read against this answer.',
    },
    also: {
      type: 'array',
      items: { type: 'string', enum: [...FORM_FACTORS] },
      description:
        'Additional surfaces when the product truly has more than one, e.g. a web_app for the '
        + 'office with a mobile_app for staff in the field. Emit [] when there is only one, and '
        + 'never repeat the primary kind here.',
    },
    note: {
      type: ['string', 'null'],
      description:
        'One short line of nuance ("capture happens on the phone, everything else in the '
        + 'browser"), or null. Never use this to avoid choosing a kind.',
    },
  },
} as const;

/** True only when a real decision was recorded. Absent and `undecided` are both false. */
export function isFormFactorDecided(ff: PlanFormFactor | null | undefined): boolean {
  return ff != null && ff.kind !== 'undecided';
}

/**
 * What to show a reader, keeping the three states distinct.
 *
 * Uses `== null` rather than a falsy check on purpose: the three states are absent, undecided and
 * decided, and a falsy test would merge the first two.
 */
export function formFactorLabel(ff: PlanFormFactor | null | undefined): string {
  if (ff == null) return FORM_FACTOR_NOT_ESTABLISHED;
  const primary = FORM_FACTOR_LABELS[ff.kind] ?? FORM_FACTOR_NOT_ESTABLISHED;
  const extra = (ff.also ?? []).filter((k) => k !== ff.kind && k !== 'undecided');
  if (extra.length === 0) return primary;
  return `${primary}, plus ${extra.map((k) => FORM_FACTOR_LABELS[k] ?? k).join(' and ')}`;
}

/** Type guard for values arriving from JSON, where the enum is not enforced by the compiler. */
export function isFormFactorKind(value: unknown): value is FormFactorKind {
  return typeof value === 'string' && (FORM_FACTORS as readonly string[]).includes(value);
}

/**
 * Normalize a value parsed from stored JSON.
 *
 * Returns null rather than a default for anything malformed, because a default here would be a
 * fabricated product decision — precisely the failure this field exists to prevent. A plan with a
 * broken `form_factor` reads as "not established", which is true, instead of silently becoming a
 * web application nobody chose.
 */
export function parseFormFactor(value: unknown): PlanFormFactor | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!isFormFactorKind(raw.kind)) return null;
  const also = Array.isArray(raw.also) ? raw.also.filter(isFormFactorKind) : [];
  const note = typeof raw.note === 'string' && raw.note.trim() !== '' ? raw.note : null;
  return { kind: raw.kind, also, note };
}
