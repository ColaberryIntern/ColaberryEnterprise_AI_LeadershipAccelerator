/**
 * AB3.1: the custom tools a call starts with. Loads the agent's ACTIVE custom tools and wires each to the
 * signed, allowlisted sender. With VOICE_WEBHOOK_ALLOWED_HOSTS unset, every send fails NotAllowed, so a
 * custom tool cannot reach anything until the owner lists a host.
 */
import type { RegisteredTool } from '../engines/toolBroker';
import { customRegisteredTool, type SignedSender } from './customToolRuntime';

export interface CustomToolsForCall { tools: RegisteredTool[]; names: string[] }

export function productionSender(): SignedSender {
  /* eslint-disable @typescript-eslint/no-var-requires -- lazy: config and transport load on first send */
  return async (url, payload, secret, timeoutMs) => {
    const E = require('../webhooks/safeEgress') as typeof import('../webhooks/safeEgress');
    const H = require('../webhooks/httpsTransport') as typeof import('../webhooks/httpsTransport');
    const c = (require('../voiceConfig') as typeof import('../voiceConfig')).loadVoiceConfig();
    return E.sendSigned(url, payload, secret, { allow: E.allowedHosts(c.VOICE_WEBHOOK_ALLOWED_HOSTS), transport: H.httpsTransport, resolve: H.resolveAll, now: Date.now, timeoutMs });
  };
}

/** The custom tools of the agent that owns this version (its exact profile). */
export async function productionCustomTools(versionId: string): Promise<CustomToolsForCall> {
  const { customToolStore } = await import('./customToolStore');
  const rows = await customToolStore.forVersion(versionId);
  const send = productionSender();
  return { tools: rows.map((r) => customRegisteredTool(r, send)), names: rows.map((r) => r.name) };
}
