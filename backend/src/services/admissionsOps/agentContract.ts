/**
 * The agent's HTTP contract (AO9.2), as ONE list built from the very Zod schemas the routes validate with. It renders
 * the generated part of docs/admissions-ops/AGENT_INTEGRATION.md; a test renders it again and compares, so the guide
 * cannot drift from the code. Transport stays behind one interface (M0 Q7): plain HTTP plus one SSE stream.
 */
import { z } from 'zod';
import { ManifestResponse } from './agentManifest';
import { GuideEventSchema } from './guide/guideHooks';
import { DecideBody, DecideResult, IntentBody, IntentResult, LogOut, SessionOut } from '../../routes/admin/admissionsOpsAgentRoutes';
import { Enabled, ModeOut, ModeSaved, SetMode } from '../../routes/admin/admissionsOpsGuideRoutes';
import { WorkspaceOut } from '../../routes/admin/admissionsOpsWorkspaceRoutes';

export interface Endpoint { method: 'GET' | 'POST' | 'PUT'; path: string; purpose: string; who: string; request?: z.ZodType; response?: z.ZodType; stream?: z.ZodType }

export const CONTRACT: Endpoint[] = [
  { method: 'GET', path: '/agent/manifest', purpose: 'Every screen with its declared actions (level, kind, available, params) and suggestions.', who: 'anyone with the section', response: ManifestResponse },
  { method: 'POST', path: '/agent/intents', purpose: 'navigate, invoke or annotate. Idempotent by request_id. A read answers with result; a draft waits in Approvals (202).', who: 'person or agent', request: IntentBody, response: IntentResult },
  { method: 'GET', path: '/agent/session', purpose: 'Who the agent acts for, its mode and the levels it may run or only prepare.', who: 'person or agent', response: SessionOut },
  { method: 'GET', path: '/agent/log', purpose: 'The append-only audit log, newest first, with filters.', who: 'anyone with the section', response: LogOut },
  { method: 'GET', path: '/agent/stream', purpose: 'Server-Sent Events to the signed-in person open workspace. Send Last-Event-ID to resume. Open with a header-capable client (the Bearer token), never a token in the URL.', who: 'the signed-in person', stream: GuideEventSchema },
  { method: 'GET', path: '/agent/mode', purpose: 'The caller own mode, run number, whether the agent is on, and whether the caller may raise a mode.', who: 'anyone with the section', response: ModeOut },
  { method: 'PUT', path: '/agent/mode', purpose: 'Set a person mode. Guide is a permission (owner or admin); anyone may set Answer for themselves.', who: 'a person, never the agent', request: SetMode, response: ModeSaved },
  { method: 'POST', path: '/agent/stop', purpose: 'Stop: the caller drops to Answer; the next stream event says so.', who: 'a person, never the agent', response: ModeSaved },
  { method: 'PUT', path: '/agent/enabled', purpose: 'The global switch. Off refuses every agent intent with reason agent_turned_off, each refusal logged.', who: 'owner or admin', request: Enabled, response: Enabled },
  { method: 'GET', path: '/agent/workspace', purpose: 'The Ask AURA workspace: request library, last run trail, ten-step investigation, done today, levels.', who: 'the signed-in person', response: WorkspaceOut },
  { method: 'POST', path: '/approvals/:id/decide', purpose: 'Approve or hold an Approvals item. Level 5 only by leadership.', who: 'a person, never the agent', request: DecideBody, response: DecideResult },
];

const json = (schema: z.ZodType) => JSON.stringify(z.toJSONSchema(schema, { unrepresentable: 'any' }), null, 2);

export const BEGIN = '<!-- BEGIN GENERATED CONTRACT (backend/src/services/admissionsOps/agentContract.ts; do not edit by hand) -->';
export const END = '<!-- END GENERATED CONTRACT -->';

/** The generated block, markers included. Deterministic: same code, same text. */
export function renderContract(): string {
  const parts = [BEGIN, '', '## Endpoints (generated)', '', 'All paths are under `/api/admin/admissions-ops` and need the `admissions_ops` section.', '',
    '| Method and path | Who | Purpose |', '|---|---|---|',
    ...CONTRACT.map((e) => `| \`${e.method} ${e.path}\` | ${e.who} | ${e.purpose} |`), ''];
  for (const e of CONTRACT) {
    parts.push(`### \`${e.method} ${e.path}\``, '');
    if (e.request) parts.push('Request body:', '', '```json', json(e.request), '```', '');
    if (e.response) parts.push('Response:', '', '```json', json(e.response), '```', '');
    if (e.stream) parts.push('Each event (`data:` line):', '', '```json', json(e.stream), '```', '');
  }
  parts.push(END);
  return parts.join('\n');
}

/** Replace the generated block in a guide's text (or append one if it has none). */
export function withContract(doc: string): string {
  const text = doc.replace(/\r\n/g, '\n');
  const a = text.indexOf(BEGIN); const b = text.indexOf(END);
  return a === -1 || b === -1 ? `${text.trimEnd()}\n\n${renderContract()}\n` : `${text.slice(0, a)}${renderContract()}${text.slice(b + END.length)}`;
}
