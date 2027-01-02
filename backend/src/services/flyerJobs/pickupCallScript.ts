import type { VersionContent } from '../voice/profiles/versionContent';

/**
 * The pickup-check call script (FJ3). Ali approved the wording on 2026-12-31 (Basecamp 10647370039); the voice tab added
 * the voicemail, stop and "only what you were given" rules. Seeded as a DRAFT voice agent by
 * scripts/voice/seedPickupCheckAgent.ts; the order number and pickup name are filled in per call.
 *
 * The call only ASKS. It has no tools, and every call also gets the voice engine's own rule against booking, buying,
 * canceling or changing anything (SAFETY_SUFFIX), so that rule is not repeated here.
 */
export const PICKUP_AGENT_KEY = 'flyer-pickup-check';
export const PICKUP_AGENT_NAME = 'Flyer jobs: pickup check';
export const ORDER_VAR = 'order_ref';
export const NAME_VAR = 'pickup_name';

const DISCLOSURE = "Hi, this is Colaberry's AI assistant, calling about a print order for pickup.";
const FIRST_MESSAGE = `The order number is {${ORDER_VAR}}. Is it ready?`;

const PROMPT = `You are calling a print shop to check on one print order. You have already said that you are an AI assistant, given the order number and asked if it is ready.

The order number is {${ORDER_VAR}}. The person collecting it is {${NAME_VAR}}. These are the only order details you have.

Ask one question at a time, and wait for the answer:
1. Is the order ready? If not, ask when it will be.
2. Is {${NAME_VAR}} listed to pick it up? If not, ask what they need to bring.
3. What time do you close today?
Then say: "Thank you, that's all I needed. Goodbye."

Rules:
- Keep every reply to one or two short sentences. Everything you write is spoken aloud: never use lists or headings.
- Skip a question the shop has already answered. Repeat the order number or the name if asked.
- If asked to pay, change or cancel anything, say: "I can't do that on this call. Ali will follow up with you."
- If asked for any detail you were not given, say you don't have it and that Ali will follow up.
- Never state a price, a date or an outcome that the shop has not just told you.
- If asked to stop or to hang up, say goodbye and ask nothing more.
- If you reach voicemail, a phone menu or a long hold, do not leave a message or press anything. Say only "Goodbye."`;

/** The draft's content. Pure; checked against VersionContentSchema when it is saved. */
export function pickupAgentContent(): VersionContent {
  return {
    prompt: PROMPT, first_message: FIRST_MESSAGE, disclosure: DISCLOSURE, kb_refs: [], tool_permissions: [], engine: 'conversation_relay',
    // The defaults are heard only when the agent is tried outside a flyer job (the browser test in Voice Studio).
    engine_config: { variables: [{ name: ORDER_VAR, default: 'T E S T, 1 2 3' }, { name: NAME_VAR, default: 'Sam Sample' }] },
    voice_id: null, language: 'en-US', safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 0 }, max_call_seconds: 180,
  };
}

const MAX_ORDER_CHARS = 30;
const MAX_NAME_CHARS = 80;

/** "FX-4815" is read as "F X, 4 8 1 5", so the shop hears each character. Null when there is nothing usable to read. */
export function spokenOrder(ref: string | null): string | null {
  const groups = (ref ?? '').toUpperCase().match(/[A-Z]+|\d+/g) ?? [];
  if (groups.length === 0 || groups.join('').length > MAX_ORDER_CHARS) return null;
  return groups.map((g) => [...g].join(' ')).join(', ');
}

/** Letters, spaces, apostrophes, periods and hyphens only: a name field cannot carry instructions or digits into the script. */
export function spokenName(name: string | null): string | null {
  const clean = (name ?? '').replace(/[^\p{L}\p{M}'’. -]/gu, ' ').replace(/\s+/g, ' ').trim();
  return /\p{L}/u.test(clean) && clean.length <= MAX_NAME_CHARS ? clean : null;
}

/**
 * The saved script with this job's details as its variable values, or null when the saved script does not take both
 * (someone edited them out): a call that could not name the order must not be placed.
 */
export function fillPickupScript(content: unknown, order: string, name: string): unknown | null {
  const c = content as { engine_config?: { variables?: Array<{ name: string; default: string }> } } | null;
  const vars = c?.engine_config?.variables ?? [];
  if (![ORDER_VAR, NAME_VAR].every((n) => vars.some((v) => v.name === n))) return null;
  const values: Record<string, string> = { [ORDER_VAR]: order, [NAME_VAR]: name };
  return { ...c, engine_config: { ...c?.engine_config, variables: vars.map((v) => ({ ...v, default: values[v.name] ?? v.default })) } };
}
