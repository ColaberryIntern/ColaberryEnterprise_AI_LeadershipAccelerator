import { getCurrentOpenHouseEvent, OpenHouseEventInfo } from './openHouseEventService';

/**
 * The PINNED FACTS the Sales Hub Cory endpoint grounds every answer on.
 *
 * WHY THE OPEN HOUSE IS NOT A STRING ANYMORE. These facts used to hard-code "Open House Thursday
 * July 16, 2026; cohort kickoff Thursday July 23, 2026", and five months later sales reps were
 * still being handed those dates (board request dee9e4c7, Dec 2026). The Open House now comes
 * from the same live CCPP Eventbrite read that `/api/v1/open-house/event` serves, so the date
 * a rep quotes is the date the marketing site shows.
 *
 * WHY THERE IS NO COHORT DATE. The program enrolls year-round in monthly batches. The wording
 * below mirrors the live, DB-governed sales KB (`/api/v1/knowledge/sales`, cora_kb_entries):
 * the "How long is the program and what is the format?" and "How do I enroll?" entries. If the
 * KB changes, change this to match; the KB is the source of truth, this is the summary.
 *
 * FAILURE MODES. If CCPP is slow or down, the facts say the next date is not to hand rather
 * than guess one: Cory is told never to invent dates, and an absent date is safe where a stale
 * one is not. The CCPP read is bounded by OPEN_HOUSE_TIMEOUT_MS so a CCPP hang cannot hold a
 * rep's live call; the event service caches for five minutes, so the common case costs nothing.
 */

export const OPEN_HOUSE_TIMEOUT_MS = 3000;

const PROGRAM =
  'Forward Deployed AI Engineer Accelerator, powered by Anthropic + Claude Code. ' +
  'The membership IS the full project-based program: all four Architect Intensives, Anthropic Architect certification prep, a full-time internship experience, and guided GitHub portfolio projects. No separate course fees. ' +
  'Pricing: $149/mo billed annually (founding rate, locks for as long as the membership stays active) or $199/mo monthly (cancel anytime). ';

const ENROLLMENT_AND_SCHEDULE =
  'Enrollment is open year-round and there is no fixed cohort start date to wait for or miss. Each person joins the batch for the month they enroll in, and that batch is oriented together on the first Monday of the following month, 6:30 to 8:00 PM Central. ' +
  'After orientation the current batch meets Monday evenings, 6:30 to 8:00 PM Central, with an optional Thursday lab for hands-on help. Every session is recorded and posted in the portal within 24 hours. ';

const OUTCOME_AND_COSTS =
  'Outcome: a deployed AI system (the capstone, shown at the Expo), a GitHub portfolio, and preparation for the Anthropic Architect certification. Enroll at enterprise.colaberry.ai. ' +
  'STUDENT-PAID third-party costs that Colaberry does NOT cover (always disclose): an Anthropic subscription for Claude Code (about $20/mo) and LLM API usage on the student\'s own key (most projects under $10/mo), paid directly to the providers. ' +
  'Refund/cancellation terms are drafted and pending final approval.';

/** Pure: the one sentence about the next Open House, from the live event (or its absence). */
export function openHouseSentence(event: OpenHouseEventInfo | null): string {
  if (!event || !event.announced || !event.date_label) {
    return 'Open House: the next date is not announced yet. Do not give a date; point the prospect to the Open House page or Ali. ';
  }
  const when = event.time_label ? `${event.date_label}, ${event.time_label}` : event.date_label;
  const format = event.is_online ? 'live online' : 'live';
  const rsvp = event.rsvp_url ? ` Register: ${event.rsvp_url}.` : '';
  return `Next Open House: ${when}, ${format}, no cost and no card needed, a no-commitment look at the program before enrolling.${rsvp} `;
}

/** Pure: the full fact sheet for a given Open House state. */
export function buildPinnedFacts(event: OpenHouseEventInfo | null): string {
  return PROGRAM + ENROLLMENT_AND_SCHEDULE + openHouseSentence(event) + OUTCOME_AND_COSTS;
}

/** Reads the live Open House (bounded by a timeout) and builds the facts. Never throws. */
export async function getPinnedFacts(
  readEvent: () => Promise<OpenHouseEventInfo> = () => getCurrentOpenHouseEvent(),
  timeoutMs: number = OPEN_HOUSE_TIMEOUT_MS,
): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const event = await Promise.race([readEvent(), timeout]);
    if (event === null) {
      console.warn(JSON.stringify({ level: 'warn', service: 'sales-hub-cory', event: 'open_house_read_timeout', outcome: 'partial', error_class: 'TimeoutError', timeout_ms: timeoutMs }));
    }
    return buildPinnedFacts(event);
  } catch (err) {
    console.warn(JSON.stringify({
      level: 'warn', service: 'sales-hub-cory', event: 'open_house_read_failed', outcome: 'partial',
      error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
      message: err instanceof Error ? err.message : String(err),
    }));
    return buildPinnedFacts(null);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
