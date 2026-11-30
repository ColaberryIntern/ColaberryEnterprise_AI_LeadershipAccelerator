/**
 * toolBuildHandoff — AF12.24 piece 2. Carry an approved tool request into a Basecamp ticket that
 * holds the scaffold and the prompt to paste into Claude Code, so the one step that has to happen
 * in code starts from an instruction rather than from somebody remembering the approval.
 *
 * ## WHY THIS EXISTS, MEASURED
 *
 * `docs/AGENT_TOOL_REQUEST_HANDOFF.md` records the shape Ali approved:
 *
 *     REQUEST  ->  ALI APPROVES  ->  SCAFFOLD  ->  deploy  ->  GRANT
 *      (app)         (app)            (app)        (code)      (app)
 *
 * and the requirement that approval emit "a tracked item that stays open until the tool actually
 * appears as registered". Three of those five boxes were already built. The tracked item was not:
 * on 30 Nov 2026 the scaffold route had existed since AF11.6 with ZERO frontend callers, so an
 * approval produced nothing anybody could act on, and no tool had ever been built from one.
 *
 * ## WHAT IT IS NOT
 *
 * It is NOT a second approval spine. The handoff doc is explicit: *"There is already an approval
 * spine. Do not build a second one."* The decision has already been taken and recorded by
 * `approve_to_build` before this module runs; nothing here decides anything, and it refuses to
 * act on a request that has not been approved. It adds no table and no new concept, for the same
 * reason — the doc warns against a third concept beside change requests and capability tickets.
 *
 * It also does not write a file, register a tool or deploy anything, because
 * `registeredHandlerToolNames()` reads TypeScript constants: registration is compile-time and no
 * design that promises otherwise can be honest. See `toolScaffold.ts`.
 *
 * ## IDEMPOTENCY WITHOUT A TABLE
 *
 * A second ticket for one approval is the failure this has to make impossible, and it cannot be
 * prevented by a unique constraint because there is no row to constrain. So it uses the pattern
 * CLAUDE.md prescribes for exactly this: *"Basecamp todo create: check existing todos in target
 * list by content+assignee before POST."* The search is on the REQUEST ID, which the ticket
 * always carries in its own body, and it reads completed todos as well as open ones — a ticket
 * somebody has already ticked still means the handoff happened.
 *
 * This matters more than usual here, because `basecampClient` deliberately never retries a POST
 * after a timeout: *"a retry would make a second list, to-do or comment... it fails, and the
 * caller's own once-only logic decides what happens next."* This is that logic.
 *
 * ## WHAT WAS APPROVED IS WHAT GETS HANDED OFF
 *
 * Copied from `finderBuild.ts` §1: the caller must send the tool name it was shown. If the detail
 * row now names a different tool, the handoff is refused with the name it should have sent. Without
 * that check a request edited between the approval and the click would hand a builder a ticket for
 * a tool nobody approved.
 *
 * ## IF BASECAMP FAILS, THE WORK STILL SURVIVES
 *
 * Also from `finderBuild.ts`: a Basecamp failure is reported, never swallowed, and the prompt and
 * the three files come back anyway so the person can paste them. A handoff that is lost because a
 * third party was down would be the worst of both worlds.
 */
import { buildToolScaffold, type ScaffoldSource, type ToolScaffold } from './toolScaffold';

const BC_BUCKET = (): string => process.env.AGENT_TOOL_HANDOFF_BC_BUCKET || '7463955';
const BC_TODOLIST = (): string => process.env.AGENT_TOOL_HANDOFF_BC_TODOLIST || '10406233777';
const BC_ASSIGNEE = (): number => Number(process.env.AGENT_TOOL_HANDOFF_BC_ASSIGNEE || '17454835');
const APP_URL = (): string =>
  (process.env.FRONTEND_URL || 'https://enterprise.colaberry.ai').replace(/\/+$/, '');

/** Three days, the same window `finderBuild.ts` gives a build ticket. */
export const DUE_DAYS = 3;

/** What the request looks like to this module. A subset of `AgentDomainChangeRequest`. */
export interface HandoffRequest {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly title: string;
  readonly domain_key: string;
  readonly requested_by_identity: string | null;
}

export interface HandoffTicket {
  readonly url: string | null;
  /** Set only when Basecamp refused or timed out. The prompt is still returned. */
  readonly error: string | null;
}

export interface ToolBuildHandoff {
  readonly request_id: string;
  readonly tool_name: string;
  readonly capability_id: string;
  readonly domain_key: string;
  /** Paste this into Claude Code. There is no slash command for it; see `handoffPrompt`. */
  readonly prompt: string;
  readonly scaffold: ToolScaffold;
  readonly ticket: HandoffTicket;
}

export type HandoffOutcome =
  | { kind: 'opened'; handoff: ToolBuildHandoff }
  | { kind: 'exists'; handoff: ToolBuildHandoff }
  | { kind: 'not_found' }
  | { kind: 'not_a_tool_request' }
  | { kind: 'not_approved'; status: string }
  | { kind: 'no_detail' }
  | { kind: 'tool_name_changed'; expected: string };

export interface HandoffDeps {
  loadRequest: (id: string) => Promise<HandoffRequest | null>;
  loadDetail: (id: string) => Promise<ScaffoldSource | null>;
  /** The ticket already opened for this request id, open or completed. Null when there is none. */
  findTicket: (requestId: string) => Promise<string | null>;
  openTicket: (input: { title: string; description: string }) => Promise<string>;
}

/* ------------------------------------------------------------------------------------ pure parts */

const esc = (s: string): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The prompt a Claude Code session is given.
 *
 * It is PROSE, not a slash command, and that is deliberate rather than unfinished: no skill for
 * building an approved tool exists in `.claude/skills/`, and printing `/build-tool` on a ticket
 * would be an instruction that fails the moment somebody tries it. Writing one is a separate
 * decision, because `.claude/skills/` belongs to the DRI.
 *
 * The last line is the definition of done from `docs/AGENT_TOOL_REQUEST_HANDOFF.md`, and it is
 * the load-bearing sentence on the whole ticket: *"a request is not satisfied because a row says
 * approved. It is satisfied when /api/admin/tools reports that tool usable: true for the agent
 * that asked for it."* Without it a builder closes this on merge and the agent still cannot act.
 */
export function handoffPrompt(
  request: HandoffRequest,
  source: ScaffoldSource,
  scaffold: ToolScaffold,
): string {
  const lines: string[] = [
    `Implement the approved tool \`${scaffold.tool_name}\` for capability ${source.capability_id} in domain ${source.domain_key}.`,
    '',
    'What it is for:',
    `  ${String(source.purpose ?? '').trim() || '(the request recorded no purpose)'}`,
    '',
    'The three files below are on this ticket with their exact paths and contents. Create them as',
    'given, then:',
  ];
  scaffold.remaining_steps.forEach((step, i) => lines.push(`  ${i + 1}. ${step}`));
  lines.push(
    '',
    `It ${source.writes ? 'WRITES, so read the declared side effects and reversibility before implementing it' : 'does NOT write, and keeping it that way is part of what was approved'}.`,
    '',
    'DONE IS NOT "approved" AND NOT "merged". Done is /api/admin/tools reporting usable: true for',
    'this agent, which needs the tool registered, the backend deployed, AND the grant recorded on',
    `${APP_URL()}/admin/tool-requests. Leave this ticket open until then.`,
    '',
    `Tool request id: ${request.id}`,
  );
  return lines.join('\n');
}

const fileBlock = (label: string, f: { path: string; contents: string }): string =>
  `<div><br><strong>${esc(label)}</strong> <code>${esc(f.path)}</code></div><pre>${esc(f.contents)}</pre>`;

/** The ticket body. Carries the request id in plain text, which is what `findTicket` searches. */
export function handoffTicketHtml(
  request: HandoffRequest,
  source: ScaffoldSource,
  scaffold: ToolScaffold,
  prompt: string,
): string {
  return [
    `<div><strong>Approved to build.</strong> ${esc(request.requested_by_identity || 'A builder')} asked for this tool and it was approved on <a href="${APP_URL()}/admin/tool-requests">the tool review console</a>.</div>`,
    `<div><br><strong>Tool:</strong> <code>${esc(scaffold.tool_name)}</code></div>`,
    `<div><strong>Capability:</strong> ${esc(source.capability_id)}</div>`,
    `<div><strong>Domain:</strong> ${esc(source.domain_key)}</div>`,
    `<div><br><strong>Paste this into Claude Code:</strong></div><pre>${esc(prompt)}</pre>`,
    '<div><br><strong>The scaffold, emitted from the approved request.</strong> It is deterministic, so re-emitting after an edit gives a readable diff rather than a second copy.</div>',
    fileBlock('Schema', scaffold.schema),
    fileBlock('Handler', scaffold.handler),
    fileBlock('Test', scaffold.test),
    '<div><br><strong>The emitted test FAILS until the handler is written, and that failure is the deliverable.</strong> Do not make it pass by asserting the throw: a green suite over an unimplemented tool is a false report that survives review.</div>',
    `<div><br>This ticket stays open until <code>/api/admin/tools</code> reports <code>usable: true</code>. Tool request id: ${esc(request.id)}</div>`,
  ].join('');
}

export function handoffTicketTitle(scaffold: ToolScaffold, source: ScaffoldSource): string {
  return `Build approved tool: ${scaffold.tool_name} (${source.domain_key})`.slice(0, 250);
}

export function dueOn(now: Date): string {
  return new Date(now.getTime() + DUE_DAYS * 86400_000).toISOString().slice(0, 10);
}

/* --------------------------------------------------------------------------------- the operation */

export async function prepareToolBuildHandoff(
  input: { requestId: string; toolName: string },
  deps: HandoffDeps,
): Promise<HandoffOutcome> {
  const request = await deps.loadRequest(input.requestId);
  if (!request) return { kind: 'not_found' };
  if (String(request.kind ?? 'change') !== 'tool') return { kind: 'not_a_tool_request' };
  if (String(request.status) !== 'approved') return { kind: 'not_approved', status: String(request.status) };

  const source = await deps.loadDetail(input.requestId);
  if (!source) return { kind: 'no_detail' };

  // What was approved is what gets handed off. A request edited after the approval is refused
  // rather than silently handed off under its new name.
  if (String(source.tool_name).trim() !== String(input.toolName).trim()) {
    return { kind: 'tool_name_changed', expected: String(source.tool_name) };
  }

  const scaffold = buildToolScaffold(source);
  const prompt = handoffPrompt(request, source, scaffold);
  const base = {
    request_id: request.id,
    tool_name: scaffold.tool_name,
    capability_id: source.capability_id,
    domain_key: source.domain_key,
    prompt,
    scaffold,
  };

  // Once-only, before the POST, because a POST is never retried after a timeout.
  const already = await deps.findTicket(request.id);
  if (already) {
    return { kind: 'exists', handoff: { ...base, ticket: { url: already, error: null } } };
  }

  let url: string | null = null;
  let error: string | null = null;
  try {
    url = await deps.openTicket({
      title: handoffTicketTitle(scaffold, source),
      description: handoffTicketHtml(request, source, scaffold, prompt),
    });
  } catch (err: unknown) {
    // Reported, never swallowed. The prompt and the files still come back so the approval is not
    // lost because a third party was down.
    error = String((err as Error)?.message ?? err).slice(0, 200);
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'backend',
      event: 'tool_build_handoff_ticket_failed',
      outcome: 'partial',
      error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
      context: { request_id: request.id, tool_name: scaffold.tool_name, message: error },
    }));
  }

  return { kind: 'opened', handoff: { ...base, ticket: { url, error } } };
}

/* ------------------------------------------------------------------------------------ default I/O */

export function defaultHandoffDeps(): HandoffDeps {
  return {
    loadRequest: async (id) => {
      const { default: AgentDomainChangeRequest } = await import('../../models/AgentDomainChangeRequest');
      const r = await AgentDomainChangeRequest.findByPk(id);
      if (!r) return null;
      return {
        id: String(r.id),
        kind: String(r.kind ?? 'change'),
        status: String(r.status),
        title: String(r.title ?? ''),
        domain_key: String(r.domain_key ?? ''),
        requested_by_identity: r.requested_by_identity ? String(r.requested_by_identity) : null,
      };
    },
    loadDetail: async (id) => {
      const { default: AgentDomainToolRequestDetail } = await import('../../models/AgentDomainToolRequestDetail');
      const d = await AgentDomainToolRequestDetail.findByPk(id);
      if (!d) return null;
      return {
        tool_name: String(d.tool_name),
        purpose: String(d.purpose ?? ''),
        reads: Array.isArray(d.reads) ? d.reads.map(String) : [],
        produces: Array.isArray(d.produces) ? d.produces.map(String) : [],
        inputs: Array.isArray(d.inputs) ? d.inputs.map(String) : [],
        writes: Boolean(d.writes),
        capability_id: String(d.capability_id),
        domain_key: String(d.domain_key),
      };
    },
    findTicket: async (requestId) => {
      const { bcGetAll } = await import('../ops/basecampClient');
      // Completed as well as open: a ticked ticket still means the handoff already happened, and
      // opening a second one would be the duplicate this check exists to prevent.
      for (const completed of ['false', 'true']) {
        const todos = await bcGetAll<{ description?: string; app_url?: string }>(
          `/buckets/${BC_BUCKET()}/todolists/${BC_TODOLIST()}/todos.json?completed=${completed}`,
        );
        const hit = todos.find((t) => String(t.description ?? '').includes(requestId));
        if (hit?.app_url) return hit.app_url;
      }
      return null;
    },
    openTicket: async ({ title, description }) => {
      const { bcPost } = await import('../ops/basecampClient');
      const made = await bcPost<{ app_url?: string }>(
        `/buckets/${BC_BUCKET()}/todolists/${BC_TODOLIST()}/todos.json`,
        { content: title, description, assignee_ids: [BC_ASSIGNEE()], due_on: dueOn(new Date()) },
      );
      if (!made?.app_url) throw new Error('Basecamp did not return the new to-do.');
      return made.app_url;
    },
  };
}
