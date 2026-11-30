/**
 * Read everything the journey card needs, for every Explorer lead we can write
 * to (T208).
 *
 * ALL OR NOTHING, PER LEAD. If any part of a lead's read fails, that lead is
 * skipped and nothing is written for it. Agreed with Kes on 2026-11-24: a stale
 * card is recoverable, a card silently rebuilt from half the data is not,
 * because Rose and Taiwo are told to read it before every call and cannot tell
 * a thin card from a quiet lead.
 *
 * WHAT THE SOURCES CAN AND CANNOT SAY, measured on production 2026-11-27 across
 * 1,278 Explorer profiles. These are the reasons this file reads what it reads:
 *
 *   interest   `affinities` is the topical interest by design but is populated
 *              on ZERO profiles, and `signal_summary` holds numeric tiers, not
 *              topics. So the only honest topical source is the lead's own
 *              `interest_area`, which is present on roughly 4 in 183. Most
 *              cards will therefore have no INTERESTED IN line, and that is
 *              correct rather than a gap to paper over.
 *   events     `sent` from `scheduled_emails`; `opened` / `clicked` from
 *              `interaction_outcomes`, which is live (opens recorded the same
 *              day this was written). `replied` is NOT read: zero rows for
 *              Explorer leads and none repo-wide since 2026-07-29.
 *   signals    reused from `explorerOutreachRanking.reasonsFor` via
 *              `getOutreach`, the only tested thing in the repo that writes
 *              caller-facing sentences about an Explorer. Not reimplemented.
 *   next step  `explorer_journey_decisions`, present for 153 of 1,278. Absent
 *              for the rest, so the section is usually omitted.
 *   caution    `leads.status` against `SUPPRESSED_LEAD_STATUSES`, the strictest
 *              list in the repo. NOT `contactability`, which is populated on
 *              zero profiles, and NOT `consent_contact`, which is false for
 *              1,074 of 1,278 because it gates branded EMAIL. Rendering that as
 *              a phone warning would tell two callers to skip 84% of the queue
 *              on a misreading.
 */
import { QueryTypes } from 'sequelize';
import type { ExplorerActionType } from '../../../types/explorerGrowth';
import { sequelize } from '../../../config/database';
import { SUPPRESSED_LEAD_STATUSES } from '../explorerContactabilityService';
import { getOutreach } from '../explorerCampusService';
import { JourneyEvent, JourneySummaryInput } from './journeySummaryTypes';

/** How far back a card looks. Older history is counted, not printed. */
export const EVENT_WINDOW_DAYS = 180;

/** A decision older than this is not a "next step" any more. */
export const DECISION_FRESH_DAYS = 30;

/** Enough to cover the whole Explorer pool in one pass. */
const POOL_LIMIT = 10000;

export interface JourneyTarget {
  leadId: number;
  /** Where to write. Null-checked by the query, so always present here. */
  ghlContactId: string;
  /** Decides which GHL sub-account, and therefore which key. */
  leadSource: string | null;
  input: JourneySummaryInput;
}

interface BaseRow {
  lead_id: number;
  enrollment_id: string | null;
  email_normalized: string | null;
  ghl_contact_id: string;
  lead_source: string | null;
  lead_status: string | null;
  interest_area: string | null;
}

interface EventRow {
  lead_id: number;
  at: Date;
  kind: JourneyEvent['kind'];
  subject: string | null;
}

interface DecisionRow {
  enrollment_id: string;
  selected_action: string | null;
  decision_date: Date;
  // NO `reason`. The Governor's audit string is not selected at all (see the
  // note on `JourneySummaryInput.nextStep`), so it cannot reach a card even by
  // accident. Not reading it is a stronger guarantee than reading it and
  // choosing not to print it.
}

/**
 * The target pool.
 *
 * ── THE `ORDER BY` IS A SAFETY PROPERTY, NOT A PRESENTATION CHOICE ──────────
 *
 * This query had no `ORDER BY` until 2026-11-30, so Postgres returned the rows in whatever
 * order it liked. That was invisible until the run's canary was examined: the canary verifies
 * the FIRST contact written and aborts the whole pass if the value did not persist, so WHICH
 * lead happened to come first decided whether a misconfigured sub-account aborted the run or
 * went unnoticed. On 2026-11-29 the pool held 73 leads routed to a sub-account with no journey
 * field; the run would have written about 905 cards or zero depending on the order of an
 * unordered query.
 *
 * The ordering is total, which is the part that matters. `p.lead_id` alone is not guaranteed
 * unique here: nothing in the schema forbids two profiles pointing at one lead, and an
 * incomplete order would leave Postgres free to break the tie differently between runs,
 * reintroducing exactly the non-determinism this removes. `p.enrollment_id` is the profile's
 * own key, so the pair is a total order.
 *
 * Cheap, too: the pool is about a thousand rows and the run spends four and a half minutes in
 * GoHighLevel API calls, so the sort is not measurable against it.
 */
const BASE_SQL = `
  SELECT p.lead_id,
         p.enrollment_id,
         p.email_normalized,
         l.ghl_contact_id,
         l.source      AS lead_source,
         l.status      AS lead_status,
         l.interest_area
    FROM explorer_journey_profiles p
    JOIN leads l ON l.id = p.lead_id
   WHERE p.lead_id IS NOT NULL
     AND l.ghl_contact_id IS NOT NULL
     AND l.ghl_contact_id <> ''
   ORDER BY p.lead_id, p.enrollment_id
`;

/**
 * Sends and engagement in one pass, newest first.
 *
 * The two halves are deliberately separate rows rather than a join that would
 * collapse them: "we emailed on the 20th" and "they opened it on the 25th" are
 * two things a caller wants to see, not one.
 */
const EVENTS_SQL = `
  SELECT s.lead_id,
         s.sent_at AS at,
         'sent'::text AS kind,
         s.subject
    FROM scheduled_emails s
   WHERE s.sent_at IS NOT NULL
     AND s.channel = 'email'
     AND s.sent_at > now() - (:windowDays * interval '1 day')
     AND s.lead_id IS NOT NULL
  UNION ALL
  SELECT io.lead_id,
         io.created_at AS at,
         io.outcome::text AS kind,
         se.subject
    FROM interaction_outcomes io
    LEFT JOIN scheduled_emails se ON se.id = io.scheduled_email_id
   WHERE io.outcome IN ('opened', 'clicked')
     AND io.created_at > now() - (:windowDays * interval '1 day')
     AND io.lead_id IS NOT NULL
   ORDER BY at DESC
`;

const DECISIONS_SQL = `
  SELECT DISTINCT ON (d.enrollment_id)
         d.enrollment_id, d.selected_action, d.decision_date
    FROM explorer_journey_decisions d
   WHERE d.decision_date > (now() - (:freshDays * interval '1 day'))::date
   ORDER BY d.enrollment_id, d.decision_date DESC
`;

function groupBy<T, K>(rows: T[], key: (r: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = out.get(k);
    if (list) list.push(r);
    else out.set(k, [r]);
  }
  return out;
}

/**
 * Plain words for every action the Governor can choose, or `null` where the
 * decision was NOT to act and so is not a next step at all.
 *
 * ── WHY THIS IS EXHAUSTIVE BY TYPE ──────────────────────────────────────────
 *
 * `Record<ExplorerActionType, ...>` means a new action added to the union is a
 * COMPILE error here rather than an uppercase code on a caller's screen. The
 * previous map covered 3 codes of the 13 that exist, and one of the 3 (`HOLD`)
 * is not in the union at all, so it was written against a guessed vocabulary:
 * 11 of 13 real codes fell through to `?? action` and would have been rendered
 * raw. Production holds `SEND_EMAIL`, `RECOMMEND_LESSON` and `WAIT`, and `WAIT`
 * was one of the 11.
 *
 * `WAIT` and `SUPPRESS_CONTACT` map to `null` because they are decisions to do
 * nothing. Printing "WAIT" under a heading that says NEXT STEP tells a caller
 * to act on a lead the system decided to leave alone, and 11 of the 153 newest
 * decisions in production are a `WAIT` whose reason is "hard stop: converted".
 */
const ACTION_LABELS: Record<ExplorerActionType, string | null> = {
  SEND_EMAIL: 'Send the next email',
  SEND_SMS: 'Send a text',
  SCHEDULE_VOICE: 'Schedule a call',
  SHOW_IN_APP_NUDGE: 'Nudge them in the portal',
  RECOMMEND_LESSON: 'Recommend a lesson',
  INVITE_TO_EVENT: 'Invite them to an event',
  SEND_ALI_OUTREACH: 'Personal outreach from Ali',
  ENTER_SUBCAMPAIGN: 'Start a follow-up sequence',
  EXIT_SUBCAMPAIGN: 'Stop the current sequence',
  CREATE_HUMAN_TASK: 'A person needs to follow up',
  RECOVER_FRICTION: 'Help them past something they got stuck on',
  WAIT: null,
  SUPPRESS_CONTACT: null,
};

/**
 * Plain words for an action code, or `null` when nothing should be printed.
 *
 * A null `selected_action` returns null because the model's own contract says
 * "Null means WAIT, still a recorded decision, not an absence of one". This
 * used to return "Follow up" for exactly that case, which inverted the
 * decision: the system had chosen to leave the lead alone and the card told a
 * caller to chase them.
 *
 * An unrecognised code also returns null rather than being printed raw. A code
 * outside the union means the stored vocabulary has drifted from the type, so
 * it is logged once per occurrence and omitted: an uppercase identifier in
 * front of someone on the phone is worse than a missing section.
 */
export function actionLabel(action: string | null): string | null {
  if (!action) return null;
  if (Object.prototype.hasOwnProperty.call(ACTION_LABELS, action)) {
    return ACTION_LABELS[action as ExplorerActionType];
  }
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'explorer-journey-summary',
    event: 'unknown_action_code',
    outcome: 'partial',
    error_class: 'ContractViolation',
    // The code only. It is a vocabulary token, never lead data.
    context: { selected_action: action },
  }));
  return null;
}

/**
 * Build the inputs for every writable Explorer lead.
 *
 * Throws only if a whole source fails, which means the run should abort rather
 * than write a pass of thin cards. A failure for ONE lead is impossible here by
 * construction: every per-lead value is derived from rows already in memory.
 */
export async function loadJourneyTargets(
  now: Date = new Date(),
): Promise<JourneyTarget[]> {
  const base = await sequelize.query<BaseRow>(BASE_SQL, { type: QueryTypes.SELECT });
  if (base.length === 0) return [];

  const events = await sequelize.query<EventRow>(EVENTS_SQL, {
    type: QueryTypes.SELECT,
    replacements: { windowDays: EVENT_WINDOW_DAYS },
  });

  const decisions = await sequelize.query<DecisionRow>(DECISIONS_SQL, {
    type: QueryTypes.SELECT,
    replacements: { freshDays: DECISION_FRESH_DAYS },
  });

  // Reuse the tested caller-facing sentences rather than writing a second voice
  // for the same facts. 'engaged' is the widest view: it excludes only CONVERTED.
  const outreach = await getOutreach('engaged', POOL_LIMIT, { now: now.getTime() });

  const eventsByLead = groupBy(events, (e) => e.lead_id);
  const decisionByEnrollment = new Map(decisions.map((d) => [d.enrollment_id, d]));
  const reasonsByEmail = new Map(
    outreach.rows
      .filter((r) => r.email)
      .map((r) => [r.email.toLowerCase(), r.reasons]),
  );

  return base.map((row) => {
    const decision = row.enrollment_id
      ? decisionByEnrollment.get(row.enrollment_id) ?? null
      : null;

    const suppressed = row.lead_status
      && SUPPRESSED_LEAD_STATUSES.includes(row.lead_status);

    // A decision whose action is a decision NOT to act carries no next step, so
    // the composer omits the section rather than printing a heading over a
    // verdict. Resolved here, and not in the composer, because the composer is
    // pure and must not know the Governor's vocabulary.
    const stepAction = decision ? actionLabel(decision.selected_action) : null;

    const input: JourneySummaryInput = {
      generatedAt: now,
      interest: row.interest_area?.trim() || null,
      signals: (row.email_normalized
        ? reasonsByEmail.get(row.email_normalized.toLowerCase())
        : undefined) ?? [],
      events: (eventsByLead.get(row.lead_id) ?? []).map((e) => ({
        at: new Date(e.at),
        kind: e.kind,
        subject: e.subject,
      })),
      nextStep: decision && stepAction
        ? { action: stepAction, decidedOn: new Date(decision.decision_date) }
        : null,
      caution: suppressed ? { leadStatus: row.lead_status as string } : null,
    };

    return {
      leadId: row.lead_id,
      ghlContactId: row.ghl_contact_id,
      leadSource: row.lead_source,
      input,
    };
  });
}
