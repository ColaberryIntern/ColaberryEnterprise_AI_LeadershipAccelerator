import api from '../utils/api';

/**
 * AF12.24 — the client for the capability confirmation endpoint.
 *
 * ## Why this is its own file
 *
 * `agentDomainApi.ts` is 784 lines, well past this repo's 500-line hard ceiling, and CLAUDE.md's
 * Modular Composition Rule says the next change to such a file splits it before adding code.
 * Two functions do not justify splitting 784 lines today, so they start outside it instead.
 *
 * ## What this unblocks, and the measurement behind it
 *
 * The route, controller, service, contract, model and table have all existed since AF11.0.
 * Measured in production on 29 November 2026: `agent_domain_capability_confirmations` held
 * **0 rows**, `agent_domain_tool_grants` held **0 rows** against 5 submitted tool requests, and
 * the string `agent-domain-capability-confirmations` appeared in **0 files** of the bundle nginx
 * serves while its sibling tool-request endpoint appeared in 15. Every grant was refused with
 * `capability_not_confirmed` because the one step that fills the table had no caller in any
 * screen. These two functions are that caller.
 */

/** The five evidence fields the contract judges. Each one optional on the wire, on purpose. */
export interface ConfirmationEvidence {
  kind: string;
  source: string;
  observed_at: string;
  evaluated_by: string;
  summary: string;
}

/** A recorded confirmation, exactly as `loadConfirmation` returns it. No `confirmed_at`: the API does not expose one, so neither does this. */
export interface ConfirmedCapability {
  capability_id: string;
  confirmed_by_identity: string;
  evidence: ConfirmationEvidence;
}

const BASE = '/api/admin/agent-domain-capability-confirmations';

/**
 * One capability's confirmation, or `null` when none is recorded.
 *
 * **The 404 is translated here and nowhere else.** The controller answers 404 rather than a 200
 * carrying a null, deliberately, so that a caller cannot read "not confirmed" as a success. The
 * screen above still needs "nothing recorded" as a first-class state it can render, so the
 * translation happens once, in one place, rather than in every component that asks.
 *
 * `null` means **no confirmation row exists**. It does not mean the capability exists and is
 * unconfirmed: the controller's own comment says a missing capability and an unconfirmed one are
 * both answered by the absence of a row, and this function cannot tell them apart either. Copy
 * built on this value must not claim more than that.
 *
 * Any other failure throws. A read that could not be completed must never arrive as `null`,
 * because a screen rendering it as "not confirmed yet" would invite somebody to confirm a
 * capability that is already confirmed, or to read an outage as a governance state.
 */
export async function fetchConfirmation(capabilityId: string): Promise<ConfirmedCapability | null> {
  try {
    const { data } = await api.get<{ confirmation: ConfirmedCapability }>(
      `${BASE}/${encodeURIComponent(capabilityId)}`,
    );
    return data.confirmation;
  } catch (e) {
    if ((e as { response?: { status?: number } })?.response?.status === 404) return null;
    throw e;
  }
}

/**
 * Record a confirmation.
 *
 * **Empty fields are dropped rather than sent as empty strings.** The body schema accepts an
 * empty string, so sending one would pass the shape gate and then be judged by the contract as
 * present-but-useless. Omitting the key instead lets `evidence_incomplete` name every field that
 * is genuinely missing, in one answer, which is the behaviour the schema's own header says it
 * left the fields optional to preserve.
 *
 * **The body carries no identity, and must not.** `ConfirmCapabilitySchema` is `.strict()` at
 * both levels precisely so that a `confirmed_by`, `actor_role` or `email` smuggled in here comes
 * back as a visible 400 instead of being silently dropped behind a 200. The actor comes from the
 * verified token in the controller. Adding a field to this object is a decision, not a tidy-up.
 *
 * Throws on refusal. The server answers **409, not 403**, including for
 * `confirmer_not_super_admin`: the caller is authorized to use the endpoint, and what is refused
 * is this particular confirmation standing. Read every reason with `confirmationRefusals`.
 */
export async function confirmCapability(
  capabilityId: string,
  evidence: Partial<ConfirmationEvidence>,
): Promise<ConfirmedCapability> {
  const present: Record<string, string> = {};
  (Object.keys(evidence) as Array<keyof ConfirmationEvidence>).forEach((k) => {
    const v = (evidence[k] ?? '').trim();
    if (v) present[k] = v;
  });
  const { data } = await api.post<{ confirmation: ConfirmedCapability }>(BASE, {
    capability_id: capabilityId,
    evidence: present,
  });
  return data.confirmation;
}
