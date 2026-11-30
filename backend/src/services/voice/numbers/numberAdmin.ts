/**
 * AB2.2: manage numbers from the console. What voice:numbers:register and voice:numbers:inbound do, plus
 * assigning a number to an agent, each written with an audit row (numberStore.ts).
 *
 * Boundaries this keeps (the same as the scripts):
 *   - Only numbers we ALREADY OWN, read from Twilio by SID (GET, read-only). Nothing buys, ports or releases a number.
 *   - Every number registered here goes into the Test Lab tenant, and only Test Lab numbers can be assigned
 *     or have inbound answering changed, so this cannot touch an existing Cora or Cory line.
 *   - Nothing changes the number's webhook at Twilio. Pointing a real line at us stays a separate step the
 *     owner approves; until then turning inbound on does nothing a caller can hear.
 *   - The full number is never returned or logged: references and the last 4 digits only.
 *   - Turning inbound ON needs the typed phrase "ANSWER CALLS TO <reference>".
 *
 * Assignment is what an inbound call to that number speaks (inbound/assignedAgent.ts): the assigned agent's
 * PUBLISHED version, on Engine A, when its brand matches the number. With no assignment, or any mismatch,
 * the call keeps the frozen test profile.
 */
import { z } from 'zod';
import { InboundPolicySchema, LIVE_PROFILE_BRAND, type InboundPolicy } from '../inbound/inboundPlan';
import type { OwnedNumber } from '../twilio/ownedNumber';
import { last4 } from '../twilio/ownedNumber';

export const RegisterSchema = z.object({
  sid: z.string().regex(/^PN[0-9a-f]{32}$/i, 'a Twilio number SID (PN followed by 32 hex characters)'),
  ref: z.string().regex(/^[a-z0-9-]{2,100}$/, 'lowercase letters, digits and dashes'),
}).strict();
export const AssignSchema = z.object({ profileId: z.string().uuid().nullable() }).strict();
export const InboundSchema = z.object({
  on: z.boolean(),
  hours: z.enum(['always', 'business']).default('always'),
  fallback: z.enum(['human_line', 'message']).default('message'),
  confirm: z.string().max(200).optional(),
}).strict();

export const inboundConfirmPhrase = (ref: string): string => `ANSWER CALLS TO ${ref}`;

export interface HeldNumber { id: string; numberRef: string; testLine: boolean; status: string; brandSlug: string | null }
export interface AgentFacts { id: string; name: string; brandSlug: string; direction: string; tenantOk: boolean }

export interface NumberAdminDeps {
  readOwned: (sid: string) => Promise<OwnedNumber>;
  findBySid: (sid: string) => Promise<HeldNumber | null>;
  refTakenByOther: (ref: string, sid: string) => Promise<boolean>;
  upsertTestNumber: (n: { sid: string; ref: string; e164: string }, actor: string) => Promise<{ id: string; created: boolean }>;
  getNumber: (id: string) => Promise<HeldNumber | null>;
  getAgent: (profileId: string) => Promise<AgentFacts | null>;
  assign: (numberId: string, profileId: string | null, actor: string) => Promise<{ previous: string | null }>;
  setInbound: (numberId: string, policy: InboundPolicy, actor: string) => Promise<void>;
}

export type AdminResult = { status: number; body: Record<string, unknown> };
const refuse = (status: number, reason: string): AdminResult => ({ status, body: { error: 'NumberRefused', reason } });

export async function registerNumber(raw: z.infer<typeof RegisterSchema>, actor: string, d: NumberAdminDeps): Promise<AdminResult> {
  const held = await d.findBySid(raw.sid);
  if (held && !held.testLine) return refuse(409, 'held_by_another_tenant'); // never re-home a Cora or Cory line
  if (await d.refTakenByOther(raw.ref, raw.sid)) return refuse(409, 'reference_taken');
  let owned: OwnedNumber;
  try { owned = await d.readOwned(raw.sid); } catch (e) {
    const name = (e as Error).name;
    if (name === 'NumberNotOwned') return refuse(404, 'not_on_our_account');
    return refuse(502, 'twilio_unavailable');
  }
  if (!owned.voice) return refuse(409, 'not_voice_capable');
  const r = await d.upsertTestNumber({ sid: raw.sid, ref: raw.ref, e164: owned.e164 }, actor);
  return { status: r.created ? 201 : 200, body: { number: { id: r.id, numberRef: raw.ref, last4: last4(owned.e164) }, created: r.created } };
}

/** The agent may answer this number: an inbound-capable agent of the brand the number speaks for. Pure. */
export function assignRefusal(n: HeldNumber, a: AgentFacts): string | null {
  if (!a.tenantOk) return 'agent_not_found';
  if (a.direction === 'outbound') return 'agent_is_outbound_only';
  const numberBrand = n.brandSlug ?? LIVE_PROFILE_BRAND;
  return a.brandSlug === numberBrand ? null : 'brand_mismatch';
}

export async function assignNumber(numberId: string, profileId: string | null, actor: string, d: NumberAdminDeps): Promise<AdminResult> {
  const n = await d.getNumber(numberId);
  if (!n) return refuse(404, 'number_not_found');
  if (!n.testLine || n.status !== 'active') return refuse(409, 'not_an_active_test_line');
  if (profileId) {
    const a = await d.getAgent(profileId);
    if (!a) return refuse(404, 'agent_not_found');
    const why = assignRefusal(n, a);
    if (why) return refuse(409, why);
  }
  const { previous } = await d.assign(numberId, profileId, actor);
  return { status: 200, body: { numberId, profileId, previous, unchanged: previous === profileId } };
}

export async function setNumberInbound(numberId: string, raw: z.infer<typeof InboundSchema>, actor: string, d: NumberAdminDeps): Promise<AdminResult> {
  const n = await d.getNumber(numberId);
  if (!n) return refuse(404, 'number_not_found');
  if (!n.testLine || n.status !== 'active') return refuse(409, 'not_an_active_test_line');
  if (raw.on && raw.confirm !== inboundConfirmPhrase(n.numberRef)) return { status: 400, body: { error: 'ConfirmationRequired', phrase: inboundConfirmPhrase(n.numberRef) } };
  const policy = InboundPolicySchema.parse({ enabled: raw.on, engine: 'conversation_relay', hours: raw.hours, fallback: raw.fallback });
  await d.setInbound(numberId, policy, actor);
  return { status: 200, body: { numberId, inbound: policy } };
}
