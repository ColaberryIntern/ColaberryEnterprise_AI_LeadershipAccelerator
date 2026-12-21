/**
 * read_run_failure: what was recorded around this one failure? (CC-20261221-wbaz)
 *
 * WHAT IT IS FOR
 * Ellis task 3, "why did this run fail?", agreed with Kes on 8 Dec; plan approved by Ali on 2026-12-21.
 * Quincy reads failures one at a time on the Failures tab and labels the cause by hand. This tool does
 * the mechanical part of that reading, the failure and what surrounds it, and stops there: it names no
 * cause. A wrong cause is then Ellis's reasoning, visible and checkable, never the tool's invention.
 *
 * IT READS (inside a READ ONLY transaction with a 5 s statement timeout, readOnlyReads.ts)
 *   agent_run       ai_agent_activity_logs (+ ai_agents for the name): the row, the agent's last success
 *                   before and next row after, retries of it, failed rows in a row and in the week before
 *   dead_letter     dead_letter_jobs: the row and the same job's dead letters in the week before; the
 *                   job's activity log too when exactly one registry row carries its name
 *   campaign_error  campaign_errors (+ campaigns for the name): the row and the same component's errors
 *                   in the week before
 *
 * IT DOES NOT WRITE. The transaction is READ ONLY. Nothing is resolved, retried, labelled or exported.
 *
 * THE BAR IT WILL BE CHECKED AGAINST
 * Quincy's hand-labelled set of about 20 past failures, causes written before Ellis runs (asked by Kes
 * on 8 Dec). The tool is right when every fact it returns matches the stored rows; Ellis is right when
 * its cause matches the label.
 *
 * FAILURE MODES
 * - Bad source or id: `invalid_input`, nothing read.
 * - No row with that id: `not_found`. An activity row that did not fail: `not_a_failure`, with its result.
 * - Database unreachable, a statement over 5 s, or any query error: an error payload the model can read,
 *   logged with its error class. Never throws. No retry: the caller can ask again.
 */
import { withToolRecording } from '../../../agents/tools/toolInvocationRecorder';
import { FAILURE_SOURCES, type FailureItem, type FailureSource } from '../../../platformOperations/failuresTypes';
import { inReadOnlyTransaction } from '../../readOnlyReads';
import {
  readAgentRunFailure, readCampaignErrorFailure, readDeadLetterFailure, type FailureContext, type FailureReading,
} from './readFailureContext';
import { TOOL_NAME, UUID_PATTERN } from './read_run_failure.schema';

export const AGENT_NAME = 'PlatformDomainAgent';

export interface ReadRunFailureArgs { source?: unknown; failure_id?: unknown }

export type ReadRunFailureOutput =
  | {
    status: 'ok'; checked_at: string; source: FailureSource; failure_id: string;
    failure: FailureItem; context: FailureContext; read_rows: Record<string, string[]>; note: string | null; judgment: string;
  }
  | { status: 'not_found'; checked_at: string; source: FailureSource; failure_id: string; note: string }
  | { status: 'not_a_failure'; checked_at: string; source: FailureSource; failure_id: string; result: string | null; note: string }
  | { error: string; message: string };

const JUDGMENT = 'These are the stored facts around the failure. Why it failed is Ellis\'s judgment, and a person checks it '
  + 'against the hand-written cause.';

/** Pure. The source and id to read, or why they cannot be used. Nothing is read for bad input. */
export function resolveFailureArgs(args: ReadRunFailureArgs | undefined): { source: FailureSource; id: string } | { error: string } {
  const source = typeof args?.source === 'string' ? args.source.trim() : '';
  if (!(FAILURE_SOURCES as readonly string[]).includes(source)) return { error: `source must be one of ${FAILURE_SOURCES.join(', ')}, as the Failures tab shows it.` };
  const id = typeof args?.failure_id === 'string' ? args.failure_id.trim().toLowerCase() : '';
  if (!UUID_PATTERN.test(id)) return { error: 'failure_id must be the failure\'s id from the Failures tab (a UUID).' };
  return { source: source as FailureSource, id };
}

/** Pure. The answer from what was read. */
export function buildFailureAnswer(source: FailureSource, id: string, reading: FailureReading, now: Date): ReadRunFailureOutput {
  const checkedAt = now.toISOString();
  if (!reading.found && reading.reason === 'not_found') {
    return { status: 'not_found', checked_at: checkedAt, source, failure_id: id, note: `No ${source} row has the id ${id}. Check the source matches the Failures tab.` };
  }
  if (!reading.found) {
    return { status: 'not_a_failure', checked_at: checkedAt, source, failure_id: id, result: reading.result,
      note: `That activity row's result is ${reading.result ?? 'empty'}, not failed, so it is not a failure.` };
  }
  return {
    status: 'ok', checked_at: checkedAt, source, failure_id: id, failure: reading.failure, context: reading.context,
    read_rows: reading.read_rows, note: reading.notes.length ? reading.notes.join(' ') : null, judgment: JUDGMENT,
  };
}

const READERS: Record<FailureSource, typeof readAgentRunFailure> = {
  agent_run: readAgentRunFailure,
  dead_letter: readDeadLetterFailure,
  campaign_error: readCampaignErrorFailure,
};

async function run(args: ReadRunFailureArgs, now: () => Date): Promise<string> {
  const resolved = resolveFailureArgs(args);
  if ('error' in resolved) return JSON.stringify({ error: 'invalid_input', message: resolved.error });
  try {
    const reading = await inReadOnlyTransaction((t) => READERS[resolved.source](t, resolved.id));
    return JSON.stringify(buildFailureAnswer(resolved.source, resolved.id, reading, now()));
  } catch (e: unknown) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'domain_tool_failed', outcome: 'failure',
      error_class: e instanceof Error ? e.constructor.name : 'UnknownError', context: { agent: AGENT_NAME, tool: TOOL_NAME, source: resolved.source },
    }));
    return JSON.stringify({ error: 'Tool execution failed', message: 'The failure could not be read right now.' });
  }
}

/** Run the tool. Returns JSON; never throws. Recorded against the agent like every other tool call. */
export async function readRunFailure(args: ReadRunFailureArgs = {}, now: () => Date = () => new Date()): Promise<string> {
  return withToolRecording({ agentName: AGENT_NAME, toolName: TOOL_NAME, surface: 'agent_domain_tool' }, () => run(args, now));
}
