/**
 * design_token_drift_scan: the read-only design-token drift audit (CC-20261218-cd73).
 *
 * WHAT IT IS FOR
 * Mihret Netsereab's approved tool request a3d013b3 (Ali, 2026-12-17). Task 2, design-system
 * adherence, which Aleem and Mihret agreed on 2026-12-03: colour and spacing only. Mihret did the
 * whole audit by hand on 2026-12-12 (about 6 h 47 min over seven sessions, 3,874 colour and 3,342
 * spacing occurrences across 1,423 files). The counting has to be repeated on every new commit; this
 * tool does the counting and leaves the judgment where it was.
 *
 * ONE TOOL, FOUR OPERATIONS (Mihret's design, accepted by Ali 2026-12-15, change request 2d5957c4)
 *   repo_read            engine/repoRead.ts          the files at one commit, read-only
 *   css_token_parser     engine/cssTokenParser.ts    each token's final value; R0 7.1 stop checks
 *   typescript_ast_scan  engine/literalScan.ts       every colour and spacing literal, file and line
 *   report_renderer      engine/reportRenderer.ts    the four-part report, gaps first
 * The signed rules are rules/signedRules.ts; the recorded decisions are the approved exception list
 * (engine/decisions.ts, rules/l1-48fb4906.decisions.json).
 *
 * IT DOES NOT WRITE. It never changes code, applies or commits a fix, opens or merges a pull request,
 * deploys, reads production data or secrets, or sends messages. Keep it that way: a read tool that
 * starts writing is a different grant. WHO APPROVES A RUN: Ali or Kes sign off each run (the review on
 * the run row, domainToolRunService). Aleem approves proposed fixes. The grant does NOT authorise
 * sandbox runs: Maru is at R0, and R3 runs need a separate decision.
 *
 * FAILURE MODES (each returns a payload the model can read; the handler never throws)
 * - Bad input (not a 40-character commit, an unknown scope form, an unknown exception list):
 *   `invalid_input`, nothing is read.
 * - The repository cannot be fetched, or the commit is not on it: `repo_unreadable` with the class
 *   (UpstreamUnavailable, CommitNotFound, CommitMismatch). No retry; ask again.
 * - The contract or scope is not the signed one (R0 7.1): `status: stopped`, with every check. Never
 *   "clean", never a partial count.
 * - An in-scope file cannot be read: listed under not_scanned, and the run is `incomplete`.
 * - Anything else (a defect): `Tool execution failed`, logged with its error class.
 * IF IT IS WRONG: nothing in the product has changed; the report is thrown out, the run is marked
 * failed in its review, and Mihret audits by hand until the fault is fixed and tested.
 */
import { env } from '../../../../config/env';
import { withToolRecording } from '../../../agents/tools/toolInvocationRecorder';
import { ARG_COMMIT, ARG_EXCEPTIONS, ARG_SCOPE, KNOWN_EXCEPTION_LISTS, TOOL_NAME } from './design_token_drift_scan.schema';
import { COMMIT_PATTERN, RepoReadError, withFetchedCommit, type SourceTree } from './engine/repoRead';
import { DecisionIndex, KNOWN_LEDGERS } from './engine/decisions';
import { runAudit, type Scope } from './engine/runAudit';
import { renderReport } from './engine/reportRenderer';

export const AGENT_NAME = 'ProductExperienceDomainAgent';

export interface DesignTokenDriftScanArgs {
  readonly [ARG_COMMIT]?: unknown;
  readonly [ARG_SCOPE]?: unknown;
  readonly [ARG_EXCEPTIONS]?: unknown;
}

export interface ResolvedArgs { readonly commit: string; readonly scope: Scope; readonly exceptionList: string }

/** How a scan reads its commit. Production fetches it; tests and the acceptance script pass a folder. */
export type SourceProvider = <T>(commit: string, use: (tree: SourceTree) => T | Promise<T>) => Promise<T>;
const fetchFromPlatformRepo: SourceProvider = (commit, use) => withFetchedCommit(env.designTokenDriftRepoUrl, commit, use);

const SCOPE_PATH = /^frontend\/src\/[\w./@-]+\.(tsx?|css)$/;

/** Pure. The three inputs, or why they cannot be used. Nothing is read for bad input. */
export function resolveArgs(args: DesignTokenDriftScanArgs): ResolvedArgs | { error: string } {
  const commit = typeof args?.[ARG_COMMIT] === 'string' ? (args[ARG_COMMIT] as string).trim().toLowerCase() : '';
  if (!COMMIT_PATTERN.test(commit)) return { error: `${ARG_COMMIT} must be one full 40-character commit id.` };
  const rawScope = typeof args?.[ARG_SCOPE] === 'string' ? (args[ARG_SCOPE] as string).trim() : '';
  let scope: Scope;
  if (/^(whole|whole signed scope|the whole signed scope)$/i.test(rawScope)) scope = { kind: 'whole' };
  else {
    const m = rawScope.match(/^(page|component):(.+)$/i);
    if (!m || !SCOPE_PATH.test(m[2].trim()) || m[2].includes('..')) {
      return { error: `${ARG_SCOPE} must be "whole", "page:<frontend/src/... file>" or "component:<frontend/src/... file>".` };
    }
    scope = { kind: m[1].toLowerCase() as 'page' | 'component', path: m[2].trim() };
  }
  const exceptionList = typeof args?.[ARG_EXCEPTIONS] === 'string' ? (args[ARG_EXCEPTIONS] as string).trim() : '';
  if (!KNOWN_EXCEPTION_LISTS.includes(exceptionList) || !KNOWN_LEDGERS[exceptionList]) {
    return { error: `${ARG_EXCEPTIONS} must be one of: ${KNOWN_EXCEPTION_LISTS.join(', ')}.` };
  }
  return { commit, scope, exceptionList };
}

const logFailure = (errorClass: string, context: Record<string, unknown>): void => {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'domain_tool_failed', outcome: 'failure',
    error_class: errorClass, context: { agent: AGENT_NAME, tool: TOOL_NAME, ...context },
  }));
};

async function run(args: DesignTokenDriftScanArgs, now: () => Date, source: SourceProvider): Promise<string> {
  const resolved = resolveArgs(args);
  if ('error' in resolved) return JSON.stringify({ error: 'invalid_input', message: resolved.error });
  const decisions = new DecisionIndex(KNOWN_LEDGERS[resolved.exceptionList]);
  try {
    const report = await source(resolved.commit, (tree) => renderReport(runAudit(tree, resolved.scope, decisions), now()));
    return JSON.stringify(report);
  } catch (e: unknown) {
    if (e instanceof RepoReadError) {
      logFailure(e.errorClass, { commit: resolved.commit });
      return JSON.stringify({ error: 'repo_unreadable', error_class: e.errorClass, message: e.message });
    }
    logFailure(e instanceof Error ? e.name || e.constructor.name : 'UnknownError', { commit: resolved.commit });
    return JSON.stringify({ error: 'Tool execution failed', message: 'The scan could not be completed; nothing was changed.' });
  }
}

/** Run the tool. Returns JSON; never throws. Recorded against the agent like every other tool call. */
export async function designTokenDriftScan(
  args: DesignTokenDriftScanArgs = {}, now: () => Date = () => new Date(), source: SourceProvider = fetchFromPlatformRepo,
): Promise<string> {
  return withToolRecording({ agentName: AGENT_NAME, toolName: TOOL_NAME, surface: 'agent_domain_tool' }, () => run(args, now, source));
}
