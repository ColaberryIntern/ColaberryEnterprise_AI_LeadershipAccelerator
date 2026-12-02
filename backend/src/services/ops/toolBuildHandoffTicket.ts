/**
 * toolBuildHandoffTicket — the Basecamp half of AF12.24's build handoff.
 *
 * ## WHY THIS IS NOT IN `services/agentDomain/` WITH THE REST OF IT
 *
 * Because that directory is forbidden from reaching an outbound client, and the rule is enforced
 * rather than documented. `agentDomainStoryIntegrity.test.ts` sweeps every `.ts` file in
 * `services/agentDomain/` for a module specifier naming a mail, calendar, Basecamp, voice or
 * generic HTTP client, and asserts the list of offenders is empty. `FORBIDDEN_SPECIFIER` in that
 * test is the exact list; it is deliberately NOT quoted here, because quoting it puts the names of
 * other subsystems into this file and a second guard then counts this file as one of theirs. That
 * is not hypothetical: the first version of this comment pasted the pattern, and the Voice Studio
 * inventory snapshot failed because the pasted text made a Basecamp helper look like a voice file.
 * The sweep also carries a positive control, a multi-line mail-client import, so it cannot go
 * blind without a test saying so.
 *
 * The first cut of the handoff put `../ops/basecampClient` in
 * `agentDomain/toolBuildHandoff.ts` and CI caught it: **2 suites failed out of 3,521**, naming the
 * two offending specifiers. The directory's promise is that a story generator cannot send anything,
 * and a handoff that opens a to-do is precisely the thing it promises not to do.
 *
 * So the split follows the boundary rather than fighting it. `toolBuildHandoff.ts` keeps the
 * decision logic and the pure prompt and ticket builders, which is where the behaviour worth
 * testing lives anyway, and takes its I/O as injected deps. This file is those deps, on the side
 * of the fence where Basecamp is allowed.
 */
import { dueOn, type HandoffDeps } from '../agentDomain/toolBuildHandoff';
import { bcGetAll, bcPost } from './basecampClient';
import { findTicket, openTicket } from './internRequestTickets';

const BUCKET = (): string => process.env.AGENT_TOOL_HANDOFF_BC_BUCKET || '7463955';
const TODOLIST = (): string => process.env.AGENT_TOOL_HANDOFF_BC_TODOLIST || '10406233777';
const ASSIGNEE = (): number => Number(process.env.AGENT_TOOL_HANDOFF_BC_ASSIGNEE || '17454835');

/** The two completed states, both searched. Order matters only for which url is returned first. */
export const SEARCHED_STATES = Object.freeze(['false', 'true'] as const);

interface BcTodo {
  description?: string;
  app_url?: string;
}

/**
 * The ticket already opened for this request, open OR completed.
 *
 * Completed is searched too because a ticked ticket still means the handoff happened, and opening
 * a second one would be the duplicate this search exists to prevent. There is no row to put a
 * unique constraint on, so this IS the constraint — CLAUDE.md's prescribed pattern for exactly
 * this case: *"Basecamp todo create: check existing todos in target list by content+assignee
 * before POST."*
 */
export async function findHandoffTicket(requestId: string): Promise<string | null> {
  if (!requestId) return null;
  for (const completed of SEARCHED_STATES) {
    const todos = await bcGetAll<BcTodo>(
      `/buckets/${BUCKET()}/todolists/${TODOLIST()}/todos.json?completed=${completed}`,
    );
    const hit = todos.find((t) => String(t.description ?? '').includes(requestId));
    if (hit?.app_url) return hit.app_url;
  }
  return null;
}

/** Opens the to-do. Every one carries an assignee and a due date, which this repo requires. */
export async function openHandoffTicket(
  input: { title: string; description: string },
  now: Date = new Date(),
): Promise<string> {
  const made = await bcPost<{ app_url?: string }>(
    `/buckets/${BUCKET()}/todolists/${TODOLIST()}/todos.json`,
    {
      content: input.title,
      description: input.description,
      assignee_ids: [ASSIGNEE()],
      due_on: dueOn(now),
    },
  );
  // Without an app_url there is nothing to show and nothing for the next search to find, so this
  // is a failure even though the POST succeeded. The caller turns it into a reported ticket error
  // and still returns the prompt.
  if (!made?.app_url) throw new Error('Basecamp did not return the new to-do.');
  return made.app_url;
}

/**
 * The Basecamp half of `HandoffDeps`, to be spread beside the request half.
 *
 * Since CC-20261201-4x3a (Ali, 2026-12-02: "post all the tickets to the internship group and assign to me and copy them on")
 * tickets go to the internship project's "Intern Requests" list, Tools group, assigned to Ali, with the requester following:
 * see internRequestTickets.ts. findHandoffTicket / openHandoffTicket above are the previous Ali Personal destination, kept
 * for the tickets already opened there; nothing new is filed there.
 */
export function ticketDeps(requesterEmail = ''): Pick<HandoffDeps, 'findTicket' | 'openTicket'> {
  return {
    findTicket: (requestId) => findTicket('tool', requestId),
    openTicket: async (input) => (await openTicket('tool', { ...input, requesterEmail })).url,
  };
}
