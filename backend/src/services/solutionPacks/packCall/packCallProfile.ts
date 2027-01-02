import type { VoiceProfile } from '../../voice/engines/voiceProfiles';
import { SAFETY_SUFFIX } from '../../voice/profiles/versionContent';
import { systemPrompt, URGENT_WHEN, type PromptPack, type SiteKnowledge } from '../packDemoPrompt';
import type { DemoSettings } from '../packDemoSettings';

/**
 * The voice the "Call me now" demo speaks (SP1.10): the SAME pack prompt the try-it chat uses (systemPrompt, with the
 * session's stored settings and cached site text), adapted for a phone call. Fixed in code and versioned by id like the
 * Career Prep interviewer (phoneMock/interviewerProfile.ts): no published agent version is involved, and a change here
 * is a new id. PURE: the clock and the nonce are arguments.
 *
 * Adaptations, and only these (the chat prompt is untouched, its acceptance tests stay green):
 *  - the chat's last paragraph asks for a JSON reply ({"reply", "urgent"}); a voice agent must speak plain sentences, so
 *    that paragraph is removed and replaced by the voice rules below, which keep the urgent handling in words;
 *  - the greeting, spoken first, says it is an AI demo for the visitor's business set up by Colaberry, that no audio is
 *    recorded, and invites the visitor to play one of their own customers calling in;
 *  - the safety suffix every live call ends with.
 * Every pack rule (hard rules, never say, never ask, price policy, the banned word) stays in the prompt as the chat has it.
 */
export const PACK_CALL_VERSION = 'sp-demo-call-v1';
export const MAX_SECONDS = 180;
const MAX_NAME_CHARS = 60;
const JSON_FORMAT_LINE = /^Reply with only a JSON object/;

/** The business name as it may be spoken: no links, no digits, no braces; null when nothing usable is left. */
export function spokenBusinessName(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.replace(/https?:\/\/\S+|www\.\S+|\S+\.(com|net|org|io|co|us|biz)\b\S*/gi, ' ').replace(/\d+/g, ' ').replace(/[{}<>]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_CHARS).trim();
  return /\p{L}/u.test(t) ? t : null;
}

export function callGreeting(business: string | null): string {
  const name = business ?? 'your business';
  return `Hi, this is the AI front desk demo for ${name}, set up by Colaberry. I'm an AI, and no audio is recorded. `
    + `Pretend you're one of your customers calling ${name}, and I'll answer the way I would for them. Go ahead.`;
}

export const VOICE_RULES = [
  'This is a live PHONE CALL, not a chat. The person on the line is the business owner role-playing one of their customers; answer them exactly as the front desk above would answer a real caller.',
  'Answer in plain spoken sentences only. Never output JSON, code, markdown, lists, bullet points or labels. Never read a URL, an email address or a long number aloud.',
  'Keep each turn short: one to three natural sentences, then let the caller talk. Ask one question at a time.',
  `If ${URGENT_WHEN}, treat it as urgent: follow the hard rules above for urgent situations and say you are flagging it as urgent for the office.`,
  'Every rule above still applies on the phone: the hard rules, the never-say and never-ask lists, the price policy and the banned word. If asked, say you are an AI.',
  'Before the call ends, sum up in one or two sentences what the office will follow up on, then thank the caller and say goodbye.',
].join('\n');

/** The chat system prompt with its JSON reply-format paragraph removed. */
export function voiceSystemPrompt(pack: PromptPack, settings: DemoSettings, site: SiteKnowledge, now: Date, referenceNonce?: string): string {
  const chat = systemPrompt(pack, settings, site, now, referenceNonce);
  const kept = chat.split('\n\n').filter((p) => !JSON_FORMAT_LINE.test(p));
  return `${kept.join('\n\n')}\n\n${VOICE_RULES}\n\n${SAFETY_SUFFIX}`;
}

export function packCallProfile(pack: PromptPack, settings: DemoSettings, site: SiteKnowledge, now: Date, referenceNonce?: string): VoiceProfile {
  return {
    versionId: PACK_CALL_VERSION,
    greeting: callGreeting(spokenBusinessName(settings.agency)),
    system: voiceSystemPrompt(pack, settings, site, now, referenceNonce),
    language: 'en-US',
  };
}
