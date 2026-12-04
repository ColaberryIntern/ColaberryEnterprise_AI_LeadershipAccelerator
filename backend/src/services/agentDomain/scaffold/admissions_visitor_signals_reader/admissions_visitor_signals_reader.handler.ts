/**
 * admissions_visitor_signals_reader: the second tool built for an Agent Factory domain agent
 * (CC-20261202-r1ws, from the approved request caa93019-39d3-4a4a-ab63-4ecdfa17eec4, asked for by
 * Kalkidan Bezabeh and approved to build on 1 December 2026).
 *
 * WHAT IT IS FOR
 * Lets the admissions agent answer "what did this one visitor look at?". The tool does the
 * mechanical part: the visitor's saved interest tags, their recent page events, and the distinct
 * pages those events cover. A person keeps the judgment about what the visit means.
 *
 * IT READS, through `agentDomain/admissionsSignalsReader`, the anonymised slice that reader
 * already defines: `admissions_memory.interests` and `visitor_type`, and `page_events`
 * (`event_type`, `page_path`, `page_title`, `timestamp`). The read goes through that module
 * rather than touching the tables here ON PURPOSE: its header is the single written record of
 * which columns are excluded and why (ip_address, user_agent, fingerprint, lead_id, email, name,
 * page_url, event_data, questions_asked, conversation_summaries, personality_notes). Two modules
 * reading those tables would mean two places for that promise to drift apart, and the request
 * states the scope as "the same fields as the admissions-signals reader".
 *
 * IT DOES NOT WRITE. The request was approved as read-only; a read tool that starts writing is a
 * different grant.
 *
 * THE BAR IT WAS APPROVED AGAINST
 * "If an answer includes a page title not in the visitor's events, the tool stops until it is
 * fixed", and the capability's own criterion, zero fabricated page titles. That is not left to
 * care: `pagesFrom` derives every page strictly from the visitor's events, and
 * `untraceableTitles` re-checks the finished answer against those same events and REFUSES rather
 * than returning one that does not trace. A guard that can only fire on a coding mistake is the
 * point: it converts a silent wrong answer into a loud refusal.
 *
 * THE FOUR PAGE RULES, AND WHY THEY ARE NOT IMPLEMENTED HERE
 * The request mentions "applying the 4 page rules". No such rule set is defined anywhere in this
 * repository: the capability's `workflow` has four steps, but they describe the legacy
 * enrichment agent that CLASSIFIES pages into interest signals and WRITES a tag, which is the
 * opposite of this read-only tool. Rather than invent a classification and present it as
 * approved behaviour, this tool returns the pages as visited and the tags as already saved, and
 * classification stays with a person. The capability's own exception rule says the same thing:
 * "Unrecognised page slug: record as unclassified rather than guessing a programme."
 *
 * FAILURE MODES
 * - No admissions visitor has that anon id: `{ status: 'not_found' }`, never an empty answer
 *   dressed up as a real one. An unknown visitor and a visitor with no events are different
 *   facts and read differently.
 * - Visitor found with zero page events: a normal `ok` answer with `events: []` and a `note`
 *   saying so, because "I have no record of this person looking at anything" is a real answer.
 * - `anon_id` missing or malformed: refused before any database read, with what was expected.
 * - Database unreachable or the query throws: an error payload the model can read
 *   (`{ error, message }`), logged with its error class. Never throws to the caller, so the agent
 *   says it could not read rather than guessing. No retry: one read per call.
 * - Bad `events` (not an integer, out of range): clamped to 1..20, default 20, and the answer
 *   says so in `note`.
 * - Not handled here: whether the caller may run it. That is the grant (tools_granted) and the
 *   caller's own gate, exactly as for Reese, Dara and read_curriculum_health_snapshots.
 */
import { readAdmissionsVisitorByAnonId } from '../../admissionsSignalsReader';
import type { AdmissionsSignalEvent, AdmissionsSignalVisitor } from '../../admissionsSignalsReader';
import { withToolRecording } from '../../../agents/tools/toolInvocationRecorder';
import {
  ANON_ID_LENGTH,
  DEFAULT_EVENTS,
  MAX_EVENTS,
  TOOL_NAME,
} from './admissions_visitor_signals_reader.schema';

export const AGENT_NAME = 'AdmissionsDomainAgent';

/** `pseudonymousId` emits a lowercase hex slice, so anything else cannot be one of ours. */
const ANON_ID_PATTERN = new RegExp(`^[0-9a-f]{${ANON_ID_LENGTH}}$`);

export interface AdmissionsVisitorSignalsArgs {
  anon_id?: unknown;
  events?: unknown;
}

export interface VisitorPage {
  page_path: string;
  page_title: string | null;
  views: number;
  first_seen: string | null;
  last_seen: string | null;
}

export interface AdmissionsVisitorSignalsResult {
  status: 'ok';
  checked_at: string;
  visitor: {
    anon_id: string;
    visitor_type: string;
    interests: string[];
    page_event_count: number;
    events_returned: number;
  };
  pages: VisitorPage[];
  events: AdmissionsSignalEvent[];
  note: string | null;
  judgment: string;
}

export type AdmissionsVisitorSignalsOutput =
  | AdmissionsVisitorSignalsResult
  | { status: 'not_found'; checked_at: string; note: string }
  | { error: string; message: string };

const JUDGMENT =
  'These are the pages this visitor opened and the tags already saved against them. What the '
  + 'visit means, whether this person is worth contacting, and what to say are a person\'s call.';

/** Pure. A usable event count and, when the asked one was not, why. */
export function resolveEvents(raw: unknown): { events: number; note: string | null } {
  if (raw === undefined || raw === null || raw === '') return { events: DEFAULT_EVENTS, note: null };
  const n = typeof raw === 'number'
    ? raw
    : typeof raw === 'string' && /^\s*-?\d+\s*$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n)) return { events: DEFAULT_EVENTS, note: `events must be a whole number; used ${DEFAULT_EVENTS}.` };
  if (n < 1) return { events: 1, note: 'events must be at least 1; used 1.' };
  if (n > MAX_EVENTS) return { events: MAX_EVENTS, note: `events is capped at ${MAX_EVENTS}; used ${MAX_EVENTS}.` };
  return { events: n, note: null };
}

/** Pure. The anon id if it is shaped like one of ours, else why it was refused. */
export function resolveAnonId(raw: unknown): { anonId: string } | { refusal: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { refusal: 'anon_id is required: pass the anonymous id exactly as the admissions-signals reader returned it.' };
  }
  const id = raw.trim().toLowerCase();
  if (!ANON_ID_PATTERN.test(id)) {
    return {
      refusal: `anon_id must be ${ANON_ID_LENGTH} hex characters, as the admissions-signals reader returns it. `
        + 'A visitor id, an email or a lead id is not accepted and would not resolve.',
    };
  }
  return { anonId: id };
}

/**
 * Pure. The distinct pages behind these events, most recently seen first.
 *
 * Every field is derived from the events themselves, which is what makes the answer traceable.
 * The title kept for a path is the most recent NON-NULL one: a page that was once recorded
 * without a title should not erase the title the same path carries elsewhere, and an older title
 * should not override a newer rename.
 */
export function pagesFrom(events: readonly AdmissionsSignalEvent[]): VisitorPage[] {
  const byPath = new Map<string, VisitorPage>();
  // Oldest first, so "last write wins" lands on the newest title and last_seen.
  const ordered = [...events].sort((a, b) => Date.parse(a.timestamp ?? '') - Date.parse(b.timestamp ?? ''));
  for (const e of ordered) {
    const path = e.page_path;
    const held = byPath.get(path);
    if (!held) {
      byPath.set(path, {
        page_path: path,
        page_title: e.page_title,
        views: 1,
        first_seen: e.timestamp,
        last_seen: e.timestamp,
      });
      continue;
    }
    held.views += 1;
    if (e.page_title !== null) held.page_title = e.page_title;
    if (e.timestamp !== null) held.last_seen = e.timestamp;
    if (held.first_seen === null) held.first_seen = e.timestamp;
  }
  return [...byPath.values()].sort((a, b) => Date.parse(b.last_seen ?? '') - Date.parse(a.last_seen ?? ''));
}

/**
 * Pure. Page titles in the answer that do NOT appear in the visitor's own events.
 *
 * The approved request: "If an answer includes a page title not in the visitor's events, the tool
 * stops until it is fixed." Empty is the only acceptable result; anything else is a bug in
 * `pagesFrom`, and the caller refuses rather than reporting a title it cannot trace.
 */
export function untraceableTitles(
  pages: readonly VisitorPage[],
  events: readonly AdmissionsSignalEvent[],
): string[] {
  const seen = new Set(events.map((e) => `${e.page_path}\u0000${e.page_title ?? ''}`));
  return pages
    .filter((p) => p.page_title !== null && !seen.has(`${p.page_path}\u0000${p.page_title}`))
    .map((p) => `${p.page_path} => ${p.page_title}`);
}

/** Pure. The answer for one resolved visitor, or a refusal when a title cannot be traced. */
export function summarizeVisitor(
  visitor: AdmissionsSignalVisitor,
  now: Date,
  note: string | null = null,
): AdmissionsVisitorSignalsOutput {
  const events = [...visitor.page_events];
  const pages = pagesFrom(events);

  const untraceable = untraceableTitles(pages, events);
  if (untraceable.length) {
    return {
      error: 'page_title_not_traceable',
      message:
        'Stopped: the answer contained a page title that is not in this visitor\'s events '
        + `(${untraceable.slice(0, 3).join('; ')}). Nothing is reported until that is fixed.`,
    };
  }

  const notes = [note];
  if (!events.length) {
    notes.push('This visitor has an admissions record but no page events, so there is nothing they are recorded as having looked at.');
  } else if (visitor.page_event_count > events.length) {
    notes.push(`Showing the ${events.length} most recent of ${visitor.page_event_count} page events.`);
  }
  if (!visitor.interests.length) notes.push('No interest tags have been saved for this visitor yet.');

  return {
    status: 'ok',
    checked_at: now.toISOString(),
    visitor: {
      anon_id: visitor.anon_id,
      visitor_type: visitor.visitor_type,
      interests: [...visitor.interests],
      page_event_count: visitor.page_event_count,
      events_returned: events.length,
    },
    pages,
    events,
    note: notes.filter(Boolean).join(' ') || null,
    judgment: JUDGMENT,
  };
}

async function run(args: AdmissionsVisitorSignalsArgs, now: () => Date): Promise<string> {
  const id = resolveAnonId(args?.anon_id);
  if ('refusal' in id) {
    return JSON.stringify({ error: 'bad_request', message: id.refusal });
  }
  const { events, note } = resolveEvents(args?.events);
  try {
    const visitor = await readAdmissionsVisitorByAnonId(id.anonId, events);
    if (!visitor) {
      return JSON.stringify({
        status: 'not_found',
        checked_at: now().toISOString(),
        note: 'No admissions visitor has that anonymous id. Ids come from the admissions-signals reader and are '
          + 'only minted for visitors admissions holds a record for.',
      });
    }
    return JSON.stringify(summarizeVisitor(visitor, now(), note));
  } catch (e: unknown) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      service: 'backend',
      event: 'domain_tool_failed',
      outcome: 'failure',
      error_class: e instanceof Error ? e.constructor.name : 'UnknownError',
      // The anon id is deliberately NOT logged: it is the one identifier this surface mints, and
      // a log line is a second place it would exist.
      context: { agent: AGENT_NAME, tool: TOOL_NAME },
    }));
    return JSON.stringify({
      error: 'Tool execution failed',
      message: 'This visitor\'s signals could not be read right now.',
    });
  }
}

/** Run the tool. Returns JSON; never throws. Recorded against the agent like every other tool call. */
export async function admissionsVisitorSignalsReader(
  args: AdmissionsVisitorSignalsArgs = {},
  now: () => Date = () => new Date(),
): Promise<string> {
  return withToolRecording(
    { agentName: AGENT_NAME, toolName: TOOL_NAME, surface: 'agent_domain_tool' },
    () => run(args, now),
  );
}
