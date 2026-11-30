/**
 * AB3.1: a stored custom tool as a voice tool (RegisteredTool) for one call.
 *
 *   - read_only tools are registered read-only and can pass the voice tool policy (if the version lists them);
 *   - approval_required tools are registered as NOT read-only, so the policy refuses them with
 *     requires_human_approval: a voice call has no human approval step, so a consequential tool never runs on
 *     a call (it is shown to the admin as needing approval).
 * The input is validated by the broker against the tool's own schema before run() is reached, so invalid input
 * never leaves the server. run() sends ONE signed request through safeEgress (owner allowlist, private networks
 * blocked, timeout, no redirects); any failure becomes a plain "could not look that up" for the model, and the
 * broker records the attempt. No retry.
 */
import type { RegisteredTool } from '../engines/toolBroker';
import { renderToolResult, validatorFor, type InputSchemaSubset } from './customToolDef';

export interface StoredCustomTool { id: string; name: string; description: string; input_schema: InputSchemaSubset; endpoint_url: string; timeout_ms: number; mode: 'read_only' | 'approval_required'; signing_secret: string }

export type SignedSender = (url: string, payload: unknown, secret: string, timeoutMs: number) => Promise<{ body: string }>;

export function customRegisteredTool(t: StoredCustomTool, send: SignedSender, context: { callId?: string } = {}): RegisteredTool {
  return {
    def: { name: t.name, description: t.description, input_schema: { ...t.input_schema, additionalProperties: false } },
    schema: validatorFor(t.input_schema),
    readOnly: t.mode === 'read_only',
    run: async (input) => {
      const r = await send(t.endpoint_url, { tool: t.name, input, ...(context.callId ? { call_id: context.callId } : {}) }, t.signing_secret, t.timeout_ms);
      return renderToolResult(t.name, r.body);
    },
  };
}
