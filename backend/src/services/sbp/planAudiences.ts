/**
 * planAudiences: who opens this product, on what, and how they get in - and,
 * more usefully, which of those three the plan never answers.
 *
 * ## The complaint this exists for
 *
 * Ali, 2026-12-13, reading Kahn Mechanical's product demo: "I still don't know
 * if this is an app, a Voice Agent system - what are they walking away with?
 * Will it be used on a phone, tablet, QR Code access? Mgmt Access. Who uses
 * what? This is still not clear what we plan on delivering as the solution."
 *
 * `planSurfaces.ts` already answers HOW MANY screens and how many headless
 * jobs. That is a count, and a count is not a product. This module answers the
 * three questions a client actually asks next.
 *
 * ## PRESENCE NEEDS READING; ABSENCE IS DETECTABLE. The split is the design.
 *
 * Pulling "dispatchers, technicians, office billing coordinators, service
 * managers, ownership, and the customer's facility contact" out of REQ-014 by
 * regex would mean parsing English, and a rule that interprets prose is how a
 * deterministic module acquires silent wrong answers. So this module does NOT
 * extract audiences. It POINTS at the requirements that carry them, by cluster
 * and by a closed keyword list, and the runner reads them - the same division
 * of labour the briefs already use everywhere else.
 *
 * What it does decide by itself is the other half, and that half is reliable:
 * whether the plan mentions a device, an access method or who answers the phone
 * AT ALL. Measured on Kahn's plan, word-boundary counts across the whole
 * document: phone 0, mobile 0, tablet 0, QR 0, browser 0, login 0, portal 0,
 * voice 0. (A naive substring scan reports voice 70, every one of them inside
 * the word "invoice". The counts here are word-boundary for that reason.)
 *
 * An absent dimension is not a small gap to paper over. It is the single thing
 * a reader most wants and the deck is least able to invent, so it is surfaced
 * as an open decision with a name on it, never guessed.
 *
 * PURE. Same plan in, same answer out. No I/O, no model call.
 */
import type { BuildPlan, PlanRequirement } from './planContract';

/** A dimension of "what are they walking away with" that the plan may or may not answer. */
export type DeliveryDimension = 'device' | 'access' | 'answering';

/**
 * Closed vocabularies, one per dimension. Closed rather than clever: a list
 * anyone can read and extend beats a classifier nobody can predict.
 *
 * Every term is matched on a WORD BOUNDARY. "voice" inside "invoice" and "app"
 * inside "approval" are exactly the false positives that made the first read of
 * Kahn's plan say it had a voice component when it has none.
 */
const VOCABULARY: Record<DeliveryDimension, readonly string[]> = {
  device: ['phone', 'phones', 'mobile', 'tablet', 'tablets', 'ipad', 'android', 'ios',
    'desktop', 'laptop', 'kiosk', 'handheld', 'truck', 'van'],
  access: ['login', 'log in', 'sign in', 'sign-in', 'password', 'sso', 'single sign-on',
    'qr', 'qr code', 'invite', 'invitation', 'badge', 'magic link', 'passcode'],
  answering: ['voice', 'ivr', 'answers the phone', 'answering service', 'speech',
    'spoken', 'transcribe', 'transcription', 'receptionist'],
};

/** What a reader is owed for each dimension, in the words the deck should use. */
export const DIMENSION_QUESTION: Record<DeliveryDimension, string> = {
  device: 'What do they open it on - a desk browser, a phone in a truck, a tablet on site?',
  access: 'How does each person get in - a login, an invite link, a QR code on a work order?',
  answering: 'When a call comes in, who or what answers it - a person, or the system?',
};

const hasWord = (haystack: string, term: string): boolean =>
  new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(haystack);

/** Everything in the plan a reader could learn these answers from, as one string. */
function prose(plan: BuildPlan): string {
  const parts: string[] = [plan.descriptor ?? '', plan.project_name ?? ''];
  for (const r of plan.requirements ?? []) parts.push(r.statement ?? '');
  for (const s of plan.stories ?? []) {
    parts.push(s.title ?? '', s.workspace?.ref ?? '', s.workspace?.action ?? '');
  }
  for (const a of plan.agents ?? []) parts.push(a.name ?? '');
  return parts.join(' \n ');
}

/** True when the plan says ANYTHING about this dimension. False means nobody has decided. */
export function statesDimension(plan: BuildPlan, dim: DeliveryDimension): boolean {
  const hay = prose(plan);
  return VOCABULARY[dim].some((t) => hasWord(hay, t));
}

/** The dimensions nobody has answered, in a fixed order so the brief is stable. */
export function unansweredDimensions(plan: BuildPlan): DeliveryDimension[] {
  const order: DeliveryDimension[] = ['device', 'access', 'answering'];
  return order.filter((d) => !statesDimension(plan, d));
}

/**
 * Requirements that say who this is for. Matched on the cluster first, because a
 * cluster is a label someone chose, then on a short keyword list for plans whose
 * clusters are named differently.
 */
export function audienceRequirements(plan: BuildPlan): PlanRequirement[] {
  const KEY = ['user interface', 'interface for', 'users', 'roles', 'actors', 'access'];
  return (plan.requirements ?? []).filter((r) => {
    const cluster = (r.cluster ?? '').toLowerCase();
    if (cluster.includes('user interface') || cluster.includes('access')) return true;
    const st = (r.statement ?? '').toLowerCase();
    return KEY.some((k) => st.includes(k));
  });
}

/** Requirements about how work ARRIVES: the phone line, the form, the inbox. */
export function intakeRequirements(plan: BuildPlan): PlanRequirement[] {
  const KEY = ['intake', 'emergency line', 'request service', 'form', 'incoming', 'receipt'];
  return (plan.requirements ?? []).filter((r) => {
    const cluster = (r.cluster ?? '').toLowerCase();
    if (cluster.includes('call management') || cluster.includes('intake')) return true;
    const st = (r.statement ?? '').toLowerCase();
    return KEY.some((k) => st.includes(k));
  });
}

/** Just the ids, for a brief that has to name its evidence without quoting it. */
export const idsOf = (rs: readonly PlanRequirement[]): string[] =>
  rs.map((r) => r.id).filter((id): id is string => Boolean(id));
