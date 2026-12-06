/**
 * The reviewed roster of unsubscribes created by the inbound-parser defect, and the rules that
 * decide whether a given row may be withdrawn.
 *
 * Pure. Imports nothing. The runner that writes to the database lives in
 * `scripts/reinstateMisfiredUnsubscribes.ts`; the judgement lives here so it can be tested, read,
 * and argued with on its own.
 *
 * ---------------------------------------------------------------------------------------------
 * HOW THIS LIST WAS BUILT, measured read-only in production 2026-12-06
 * ---------------------------------------------------------------------------------------------
 *
 * 89 `unsubscribe:inbox_reply` revocations exist across 47 leads. Splitting them by the surface
 * recorded in `unsubscribe_events.reason` separates two populations cleanly, and no lead appears
 * on both:
 *
 *   - `subject` path, 38 leads: the stored trigger is literally the word "unsubscribe", average 11
 *     characters. This is the native Apple/Gmail `List-Unsubscribe` mailto flow, whose reply
 *     subject IS the word. GENUINE. Deliberately absent from this roster.
 *
 *   - `body` path, 8 leads: the parser matched somewhere inside a whole email body, with no quote
 *     stripping and no staff exemption. SIX of these eight are the roster below.
 *
 * The two body-path leads NOT on this roster are excluded on the plain meaning of their own words,
 * and they are named here so the exclusion is visible rather than silent:
 *
 *   - lead 9241 wrote "Please remove me from this mailing list. Thank you". An explicit opt-out.
 *   - lead 3486 wrote "Thank you for considering me for your upcoming event but I am not
 *     interested." The MATCH was a defect (they never used an opt-out word), but the OUTCOME is
 *     what they asked for. Reinstating them would be the wrong correction.
 *
 * An earlier reading of this data put the split at "3 prospects and 3 staff" and said the
 * exclusions were leads carrying a trustworthy revocation from another source. Both were wrong.
 * `inbox_reply` is the ONLY revocation source for all eight body-path leads, so nobody is excluded
 * that way, and the real split is two prospects and four staff. The first reading also rested on a
 * 70-character truncation of each trigger; reading the full text flipped two verdicts.
 */

/** The channel every row on this roster was recorded against. */
export const MISFIRE_CHANNEL = 'email';

/** The `unsubscribe_events.source` every row on this roster carries. */
export const MISFIRE_SOURCE = 'inbox_reply';

/**
 * Only a row whose reason records the BODY surface may be withdrawn. The subject-path rows are
 * genuine mail-client unsubscribes and must never be touched by this process.
 */
export const MISFIRE_REASON_PREFIX = 'Inbox unsubscribe reply (body)';

export interface MisfiredUnsubscribe {
  leadId: number;
  /** `staff` only means the address is internal; it does not soften the correction. */
  who: 'prospect' | 'staff';
  /** What the person actually wrote, quoted from the stored trigger. The evidence for the verdict. */
  wrote: string;
  /** Why this is a defect and not an opt-out, in one line. */
  why: string;
  /**
   * The status to restore, recovered from the lead's last `status_change` row in `activities`
   * rather than guessed. `processOptOut` overwrites `leads.status`, so the previous value is not on
   * the lead row any more, but the activity log preserved it.
   */
  restoreStatus: 'new' | 'contacted';
}

/**
 * The six people wrongly suppressed. Ordered prospects first, because they are the ones a wrong
 * suppression actually costs something.
 */
export const MISFIRED_UNSUBSCRIBES: MisfiredUnsubscribe[] = [
  {
    leadId: 252,
    who: 'prospect',
    wrote: "hi ali, i tried doing an rsvp, but it wouldn't let me. i was getting an error message.",
    why: 'They were trying to REGISTER for an event. Suppressing them is the opposite of what they asked for.',
    restoreStatus: 'contacted',
  },
  {
    leadId: 4442,
    who: 'prospect',
    wrote: 'hi ali, currently do you have any openings in data analyst/business analyst',
    why: 'A job inquiry. Nothing in it declines contact.',
    restoreStatus: 'contacted',
  },
  {
    leadId: 2236,
    who: 'staff',
    wrote: 'ali, do you know who jairus is? best regards, ram katamaraja',
    why: 'Internal discussion of the Cory briefings. An internal sender can no longer trigger this at all.',
    restoreStatus: 'contacted',
  },
  {
    leadId: 3093,
    who: 'staff',
    wrote: 'sure ali, i will look into it.',
    why: 'An internal acknowledgement. No opt-out language of any kind.',
    restoreStatus: 'new',
  },
  {
    leadId: 8164,
    who: 'staff',
    wrote: 'external number check / severity level: medium',
    why: 'An automated internal alert email, not a person declining contact.',
    restoreStatus: 'new',
  },
  {
    leadId: 22910,
    who: 'staff',
    wrote: 'as a colaberry alumni, you a... (our own alumni campaign, quoted back)',
    why: 'Our own campaign body quoted in a reply. It fired TEN times in the same minute, which is the defect in plain sight.',
    restoreStatus: 'new',
  },
];

/** Leads deliberately left suppressed, with the reason, so the exclusion is reviewable. */
export const DELIBERATELY_LEFT_SUPPRESSED: { leadId: number; wrote: string; why: string }[] = [
  {
    leadId: 9241,
    wrote: 'Please remove me from this mailing list. Thank you',
    why: 'An explicit opt-out. Correctly suppressed.',
  },
  {
    leadId: 3486,
    wrote: 'Thank you for considering me for your upcoming event but I am not interested.',
    why: 'The match was a defect, but the outcome is what they asked for. Reinstating them would be wrong.',
  },
];

/**
 * Phrases that mean a person actually asked to be left alone. Used as a REFUSAL check, not a
 * detection one: if a row on the roster turns out to contain any of these, the roster is wrong and
 * the run must stop rather than reinstate somebody who opted out.
 *
 * Deliberately narrow. A bare "unsubscribe" is absent because our own campaign footer contains it,
 * and quoting our footer is exactly how several of these misfires happened.
 */
export const REAL_OPT_OUT_PHRASES: string[] = [
  'remove me',
  'unsubscribe me',
  'take me off',
  'stop emailing',
  'stop sending',
  'no more emails',
  'opt out',
  'opt-out',
  'not interested',
  'remove my email',
  'remove from this mailing list',
];

/** True when the text contains language that means the person asked not to be contacted. */
export function containsRealOptOut(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = String(text).toLowerCase();
  return REAL_OPT_OUT_PHRASES.some((p) => t.includes(p));
}

export type RowRejection =
  | 'not_on_roster'
  | 'wrong_source'
  | 'wrong_surface'
  | 'already_withdrawn'
  | 'contains_real_opt_out';

export interface CandidateRow {
  leadId: number;
  source: string | null;
  reason: string | null;
  withdrawnAt: Date | null;
}

/**
 * The gate every row must pass before it may be withdrawn. Returns null when the row may be
 * withdrawn, otherwise the first reason it may not.
 *
 * `contains_real_opt_out` is the one that matters. It reads the trigger text stored on the row
 * itself, so if a lead were ever added to the roster by mistake and that person had genuinely
 * opted out, the run refuses instead of reinstating them. It is checked against the quoted trigger
 * rather than the whole reason, because the reason string BEGINS "Inbox unsubscribe reply (body)"
 * and so contains the word "unsubscribe" by construction.
 */
export function rejectWithdrawal(row: CandidateRow): RowRejection | null {
  if (!MISFIRED_UNSUBSCRIBES.some((m) => m.leadId === row.leadId)) return 'not_on_roster';
  if (row.source !== MISFIRE_SOURCE) return 'wrong_source';
  if (!row.reason || !row.reason.startsWith(MISFIRE_REASON_PREFIX)) return 'wrong_surface';
  if (row.withdrawnAt) return 'already_withdrawn';
  if (containsRealOptOut(triggerText(row.reason))) return 'contains_real_opt_out';
  return null;
}

/**
 * The text the sender actually wrote, extracted from the stored reason.
 *
 * The reason is shaped `Inbox unsubscribe reply (body): "<first 100 chars of the body>"`. Only the
 * quoted part is the person's own words; the prefix is ours and contains the word "unsubscribe",
 * which is why matching the whole reason for opt-out language returns a false positive every time.
 */
export function triggerText(reason: string | null | undefined): string | null {
  if (!reason) return null;
  const m = reason.match(/"([\s\S]*)"/);
  return m ? m[1] : null;
}

/** The source string written on every consent row and withdrawal this correction creates. */
export const REINSTATEMENT_SOURCE = 'reinstate:inbox_reply_body_misfire';

/** The actor recorded on every withdrawal, so the correction is attributable. */
export const REINSTATEMENT_ACTOR = 'script:reinstateMisfiredUnsubscribes';
