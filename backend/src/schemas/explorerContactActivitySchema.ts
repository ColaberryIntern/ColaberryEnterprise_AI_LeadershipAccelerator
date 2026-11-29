import { z } from 'zod';

/**
 * Zod contract for POST /api/v1/explorer-growth/contact-activity.
 *
 * Data only - no I/O, no model imports, no database, and no clock. Same reasons as
 * `explorerGrowthSchema`: CI's jest config is an ignore-list, so a suite that reaches the model
 * layer without a `DATABASE_URL` goes red and gets excluded into invisibility. Keeping the clock
 * out matters too, because "is this timestamp in the future" is a question about `now`, and a
 * schema that answers it cannot be tested without freezing time. That check lives in the
 * service, which takes `now` as an argument.
 *
 * ── REJECT, DO NOT COERCE ───────────────────────────────────────────────────
 *
 * `z.coerce` appears nowhere here, for the reason the sibling schema already documents: it is a
 * repair mechanism wearing a parser's name. This payload comes from another system on a nightly
 * schedule, so a repaired value is a wrong value nobody will ever look at again. A malformed row
 * must be a 400 that Cora sees the same minute, not a silently mangled timestamp that suppresses
 * the wrong person for seven days.
 *
 * ── WHY `.strict()` ─────────────────────────────────────────────────────────
 *
 * An unknown key is a 400, not an ignored field. The failure this prevents is a rename: if Cora
 * ever sends `contact_id` or `last_call_at` instead of the names below, a permissive parse would
 * read every row as missing, match nothing, and answer 200 with `written: 0`. That looks exactly
 * like "Rose called nobody yesterday", which is a real and unremarkable answer, so nobody would
 * investigate. Strict turns a silent zero into a loud rejection.
 */

/** The upper bound on one push. See `contactActivityBodySchema` for why this number. */
export const CONTACT_ACTIVITY_MAX_ROWS = 2000;

/** The longest `ghl_contact_id` accepted. GoHighLevel's are 24 characters; this is slack, not a spec. */
export const GHL_CONTACT_ID_MAX_LENGTH = 128;

/**
 * What a call ended in.
 *
 * A fixed list rather than open text so the answer stays countable. Kes asked for this
 * shape on 2026-11-24 and added `enrolled` on 2026-11-25, because Rose tags people
 * `ent-out-enrolled` when they sign up and it is a case the team actually sees.
 *
 * It is deliberately NOT a database CHECK constraint. `enrolled` arrived a day after the
 * list was agreed, so more values are likely, and a CHECK would turn each new one into a
 * migration at the moment somebody is trying to record real work. The Zod enum is the
 * contract; the column stores the text.
 */
export const CALL_OUTCOMES = [
  'reached',
  'voicemail',
  'no_answer',
  'callback_requested',
  'not_interested',
  'wrong_number',
  'enrolled',
] as const;

/**
 * Who placed the call.
 *
 * The whole point of this field: today we cannot tell a human call from an automated one.
 * Kes's first list showed how many automated calls land on a learner before any person
 * speaks to them, and that is unanswerable without this label.
 */
export const CALLERS = ['rose', 'taiwo', 'cora_ai'] as const;

export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export type Caller = (typeof CALLERS)[number];

/**
 * One connected call.
 *
 * `last_connected_call_at` must carry an explicit offset (`Z` or `+hh:mm`). A bare
 * `2026-11-17T21:04:00` is rejected rather than assumed to be UTC, because the assumption is
 * invisible and wrong by up to six hours in Central: a timestamp read six hours early can fall
 * outside the seven-day suppression window and hand Rose back somebody she just spoke to.
 *
 * ── THE THREE CALL FIELDS ARE OPTIONAL, AND THAT IS THE POINT ───────────────
 *
 * `reached`, `call_outcome` and `caller` were agreed with Kes on 2026-11-24. All three are
 * optional so a row without them still parses and she can roll them out ONE AT A TIME
 * rather than having to ship all three in the same change as us.
 *
 * They had to land here BEFORE she starts sending them, because this schema is `.strict()`
 * at both the row and the body level: an unknown key is a 400 that rejects the WHOLE push,
 * not the one row. If she had simply started sending `call_outcome`, the nightly push would
 * have failed whole and written nothing, including the rows that were fine. That is also
 * why the deploy has to precede telling her.
 *
 * Declined, and not merely forgotten: `duration` and a free-written summary. Nothing on our
 * side would act on either today. Latest value only, no history. A history is a new table
 * rather than three more columns, and it should wait until we know we need the sequence.
 */
export const contactActivityRowSchema = z
  .object({
    ghl_contact_id: z
      .string()
      .trim()
      .min(1, 'ghl_contact_id must not be empty')
      .max(GHL_CONTACT_ID_MAX_LENGTH, `ghl_contact_id must be at most ${GHL_CONTACT_ID_MAX_LENGTH} characters`),
    last_connected_call_at: z
      .string()
      .datetime({ offset: true, message: 'last_connected_call_at must be an ISO 8601 timestamp with an explicit offset, for example 2026-11-17T21:04:00Z' }),
    /** Did a person actually speak to them. Optional: a row without it still parses. */
    reached: z.boolean().optional(),
    // `error` rather than Zod 3's `errorMap`: this repo is on Zod 4, where the second
    // argument takes `{ error }`. The message names every allowed value so Kes can fix a
    // rejected push from the response alone, without asking what the list is.
    call_outcome: z
      .enum(CALL_OUTCOMES, {
        error: () => `call_outcome must be one of: ${CALL_OUTCOMES.join(', ')}`,
      })
      .optional(),
    caller: z
      .enum(CALLERS, {
        error: () => `caller must be one of: ${CALLERS.join(', ')}`,
      })
      .optional(),
  })
  .strict();

/**
 * The whole request body.
 *
 * `source` is required and free-form so the ledger of who wrote a timestamp is not guesswork
 * later. It is not an enum: a second feed (a different caller, a backfill, a manual repair)
 * should be able to name itself without a deploy, and an enum here would turn that into a code
 * change at the exact moment somebody is trying to fix something.
 *
 * `rows` is capped at 2000. Kes's steady state is one row per connected call per day, which is
 * roughly 27 a day against the 378 he measured over 14 days; the agreed first push is the
 * trailing 14 days, so the real sizes are tens to hundreds. Two thousand leaves an order of
 * magnitude of headroom while keeping one statement's parameter payload small enough that a
 * runaway or looping caller is a 400 rather than a long transaction on the profiles table.
 */
export const contactActivityBodySchema = z
  .object({
    source: z.string().trim().min(1, 'source must not be empty').max(64, 'source must be at most 64 characters'),
    rows: z
      .array(contactActivityRowSchema)
      .min(1, 'rows must not be empty')
      .max(CONTACT_ACTIVITY_MAX_ROWS, `rows must contain at most ${CONTACT_ACTIVITY_MAX_ROWS} entries`),
  })
  .strict();

export type ContactActivityRowInput = z.infer<typeof contactActivityRowSchema>;
export type ContactActivityBody = z.infer<typeof contactActivityBodySchema>;
