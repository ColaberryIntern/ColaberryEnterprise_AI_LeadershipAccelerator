import portalApi from '../utils/portalApi';

/**
 * SYNAPSE School sign-in handoff (SE1.1, CC-20261205-sch1). The magic link lands on /portal/synapse/connect/:id with the
 * student signed in to the website; this asks for the one-time code that signs THIS student's VS Code in.
 */
export interface SynapseHandoff { code: string; vscodeUrl: string }

export async function approveSynapseHandoff(handoffId: string): Promise<SynapseHandoff> {
  const { data } = await portalApi.post<SynapseHandoff>(`/api/portal/synapse/handoff/${encodeURIComponent(handoffId)}`);
  return data;
}

/** One plain sentence per refusal (pure, tested). */
export function synapseConnectError(status: number | undefined): string {
  if (status === 410) return 'This sign-in link was already used or has expired. In VS Code, press Send me a link again.';
  if (status === 404) return 'This sign-in link is not valid. In VS Code, press Send me a link again.';
  if (status === 401) return 'Your portal sign-in ended. Open the newest email link again.';
  if (status === 403) return 'This sign-in can only be approved by the student it was sent to.';
  if (status === 429) return 'Too many tries. Wait a minute, then open the email link again.';
  return 'SYNAPSE could not be signed in just now. Try the email link again in a minute.';
}

/** The code shown for typing, grouped for reading aloud: ABCD 2345. */
export const groupCode = (code: string): string => `${code.slice(0, 4)} ${code.slice(4)}`;
