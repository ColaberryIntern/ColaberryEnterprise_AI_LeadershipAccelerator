/**
 * EMITTED BY AF11.6 from the approved tool request for admissions_visitor_signals_reader, then
 * narrowed by hand (CC-20261202-r1ws). Tool request id: caa93019-39d3-4a4a-ab63-4ecdfa17eec4.
 *
 * Capability: admissions.page_event_admissions_enrichment
 * Domain: admissions (AdmissionsDomainAgent, the agent Kalkidan Bezabeh is building)
 *
 * The OpenAI tool schema, in the same shape as REESE_TOOLS. The emitted scaffold typed both
 * inputs as required strings named from the request's prose
 * (`one_visitor_anonymous_id_from_the_admiss`, `number_of_recent_events_maximum_20`); they are
 * narrowed here to `anon_id` and an optional integer `events`, which is what that prose means.
 * The truncated parameter name in the scaffold is itself the reason narrowing is a required step
 * rather than an optional tidy-up.
 *
 * `MAX_EVENTS` is 20 because the request says so ("number of recent events (maximum 20)"). It is
 * not a performance guess: `page_events` held 1,030,923 rows on 2026-12-04 with no index on
 * `visitor_id`, and one admissions visitor held 68,996 of them, so the cap is also what keeps a
 * single call from dragging a visitor's whole history into Node.
 *
 * This module has a type-only import, so at runtime it imports nothing: the registries that ask
 * "is this a real tool" can import it without pulling the models into their boot graph.
 */
import type OpenAI from 'openai';

export const TOOL_NAME = 'admissions_visitor_signals_reader';
export const DEFAULT_EVENTS = 20;
export const MAX_EVENTS = 20;
/** The width of `pseudonymousId` (utils/hmac): a 16 character hex slice of an HMAC-SHA256. */
export const ANON_ID_LENGTH = 16;

export const admissionsVisitorSignalsReaderSchema: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: TOOL_NAME,
    description:
      'What did this one visitor look at? Returns a single visitor\'s recent page events and their saved interest '
      + 'tags, plus the distinct pages they visited with view counts and first and last seen times. Read only: it '
      + 'writes nothing, sends nothing, and changes nothing a visitor sees. Anonymised by design, so it never returns '
      + 'an IP address, user agent, fingerprint, email, name, lead id or full page URL. Every page title it reports '
      + 'comes from that visitor\'s own events; it refuses to answer rather than report one that does not. A person '
      + 'keeps the judgment about what the visit means and whether to act on it.',
    parameters: {
      type: 'object',
      properties: {
        anon_id: {
          type: 'string',
          description:
            'The visitor\'s anonymous id, exactly as the admissions-signals reader returned it '
            + `(${ANON_ID_LENGTH} hex characters). The real visitor id is never accepted or returned.`,
        },
        events: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_EVENTS,
          description:
            `How many of the visitor's most recent page events to return, newest first `
            + `(default ${DEFAULT_EVENTS}, at most ${MAX_EVENTS}).`,
        },
      },
      required: ['anon_id'],
    },
  },
};
