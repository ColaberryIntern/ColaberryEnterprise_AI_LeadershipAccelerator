import api from '../utils/api';

/**
 * AF12.24 piece 2 — the client for the build handoff.
 *
 * Its own file for the reason `capabilityConfirmationApi.ts` records: `agentDomainApi.ts` is 784
 * lines, past this repo's 500-line hard ceiling, so new code starts outside it rather than
 * growing it further.
 *
 * ## What this unblocks
 *
 * `toolScaffoldRoutes.ts` has emitted a scaffold for an approved request since AF11.6 and had
 * **zero callers in any screen**, the same built-but-unreachable shape as the confirmation
 * endpoint. So an approval produced nothing a builder could act on, and no tool had ever been
 * built from one. This is the caller.
 */

/** One emitted file, with the path a human should put it at. Mirrors `EmittedFile`. */
export interface HandoffFile {
  path: string;
  contents: string;
}

export interface HandoffScaffold {
  tool_name: string;
  schema: HandoffFile;
  handler: HandoffFile;
  test: HandoffFile;
  remaining_steps: string[];
}

export interface ToolBuildHandoff {
  request_id: string;
  tool_name: string;
  capability_id: string;
  domain_key: string;
  /** Paste into Claude Code. Prose rather than a slash command: no such skill exists. */
  prompt: string;
  scaffold: HandoffScaffold;
  /** `url` is null and `error` set when Basecamp refused. The prompt still arrives. */
  ticket: { url: string | null; error: string | null };
}

export interface HandoffResult {
  handoff: ToolBuildHandoff;
  /** True when a ticket for this request already existed, so nothing new was opened. */
  alreadyOpen: boolean;
}

/**
 * Open the build ticket, or return the one already open.
 *
 * `toolName` is the name the screen was SHOWING. The server refuses the handoff when the request
 * has since been edited to name a different tool, so what was approved is what gets handed off.
 * Sending it from here rather than letting the server read its own row is the point of the check.
 */
export async function openBuildHandoff(
  requestId: string,
  toolName: string,
): Promise<HandoffResult> {
  const { data, status } = await api.post<{ handoff: ToolBuildHandoff; already_open?: boolean }>(
    `/api/admin/agent-domain-tool-requests/${encodeURIComponent(requestId)}/build-handoff`,
    { tool_name: toolName },
  );
  // 200 means it already existed; 201 means this call created it. The server also sends the flag,
  // and the flag wins when present so a proxy rewriting the status cannot change the sentence the
  // screen shows.
  return { handoff: data.handoff, alreadyOpen: data.already_open ?? status === 200 };
}
