/**
 * liveChatAgent.ts: the class assistant in the live chat (2026-11-23).
 *
 * Ali: "I'd like an agent to be able to answer questions they are confident in as the meeting is
 * going on. Also if it's unsure, it can ask me on the instructor portal, but give me multiple
 * choice answers to choose from so it's easy for me, and when I answer, the agent can give the
 * response."
 *
 * For each attendee message the model returns one JSON verdict:
 *   - not a question (a hello, a "done!"): nothing happens, UNLESS it speaks to the assistant;
 *   - a question it is confident about: it answers in the chat as "Class assistant";
 *   - a question it is unsure about: an escalation with three short candidate answers goes to the
 *     presenter window; Ali picks one (or skips) and the assistant posts it.
 *
 * A message that speaks to the assistant by name always gets a reply (2026-12-16). "Assistant, are we
 * ready to go?" was filed as a greeting and met with silence, which reads as a broken assistant. The
 * check is in code (isAddressed), not left to the model, and a fixed line covers a model failure.
 *
 * It runs AFTER the attendee's message is saved and never blocks it. Any failure (upstream error,
 * timeout, unparseable verdict) is logged and dropped: the message is still in the chat for the
 * instructor to see. No retry: a late answer in a live chat is worse than none.
 *
 * Provider: OpenAI through runtimeAi.chatJson (production has no Anthropic key; Ali chose the
 * existing OpenAI key on 2026-11-23). Model LIVE_CHAT_MODEL, default gpt-4o.
 */
import { chatJson } from '../runtime/runtimeAi';
import { getBroadcast } from '../sessionLiveStateService';
import { getClassContext, insertEscalation, insertMessage, type ChatMessage, type ClassContext } from './liveChatStore';

export const ASSISTANT_NAME = 'Class assistant';
const MODEL = process.env.LIVE_CHAT_MODEL || 'gpt-4o';
const TIMEOUT_MS = 30_000;

/** Fixed replies, so someone who speaks to the assistant is never met with silence. */
export const HERE_REPLY = "I'm here. Ask me anything about the class, and if I'm not sure I'll pass it to Ali.";
export const PASSED_REPLY = "I'm not sure about that one, so I've passed it to Ali.";
export const MISSED_REPLY = "I couldn't answer that one. Ali can see your message here.";

/**
 * Does this message speak TO the assistant? It must be called by name at the start ("Assistant - ...",
 * "Hi class assistant") or anywhere as "@assistant". "My assistant sorts my email" is not a match.
 */
export function isAddressed(text: string): boolean {
  return /@(?:class\s+)?assistant\b/i.test(text)
    || /^\W*(?:(?:hi|hey|hello|ok|okay|thanks|thank you|good (?:morning|afternoon|evening))\W+)?(?:class\s+)?assistant\b/i.test(text);
}

export interface Verdict {
  kind: 'question' | 'other';
  confident: boolean;
  answer: string;
  options: string[];
}

/** Coerce the model's JSON into a safe verdict, or null when it cannot be trusted. */
export function sanitizeVerdict(raw: unknown): Verdict | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind === 'question' ? 'question' : r.kind === 'other' ? 'other' : null;
  if (!kind) return null;
  if (kind === 'other') return { kind, confident: false, answer: '', options: [] };
  const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+\n/g, '\n').trim().slice(0, n) : '');
  const answer = clip(r.answer, 800);
  const options = Array.isArray(r.options) ? r.options.map((o) => clip(o, 300)).filter(Boolean).slice(0, 3) : [];
  const confident = r.confident === true && !!answer;
  // An unsure question with no usable options still goes to the instructor (question + Skip only):
  // dropping it would mean nobody ever sees it (2026-11-23).
  return { kind, confident, answer, options: confident ? options : options.length >= 2 ? options : [] };
}

export function systemPrompt(cls: ClassContext | null, slideTitle: string, slideNote: string, addressed: boolean): string {
  return [
    `You are the class assistant in a live, beginner-friendly class${cls?.title ? ` called "${cls.title}"` : ''}.`,
    cls?.description ? `About this class: ${cls.description}` : '',
    cls?.start_time ? `It starts at ${cls.start_time.slice(0, 5)} Central time (24-hour clock).` : '',
    cls?.chat_brief ? `Facts you were told about this class: ${cls.chat_brief.slice(0, 4000)}` : '',
    'Attendees follow along on a class page and run short prompts in Claude. The instructor is Ali.',
    `The slide on screen right now: "${slideTitle}". ${slideNote}`,
    'Read ONE chat message from an attendee and reply with STRICT json only:',
    '{"kind":"question"|"other","confident":true|false,"answer":"...","options":["...","...","..."]}',
    addressed
      ? 'This message speaks to you by name, so always reply: use kind "question". For a greeting or small talk, set confident true and give one short, warm sentence that offers help. Never claim to have checked that people, rooms or equipment are ready.'
      : 'kind is "other" for greetings, thanks, reactions, or anything that is not a question; leave the rest empty.',
    'For a question: set confident true ONLY when you are sure and the answer does not depend on Colaberry',
    'policy, prices, schedules, enrollment, refunds, certificates, or anything about this specific class you were',
    'not told. Then write answer: 1 to 3 short, friendly sentences in plain words, no jargon.',
    'When you are not sure, set confident false and write options: three DIFFERENT, CONCRETE answers that Ali,',
    'who does know the facts, might give, so he only has to tap the true one. Each option takes a clear position',
    'and is ready to post as is, for example "Yes, the recording is on the class page within 24 hours.", "Yes, we',
    'email the recording to everyone tomorrow.", "Not this time. This class is live only."',
    'Never write an option that says you are unsure, do not know, or that they should ask Ali: Ali is the one choosing.',
  ].filter(Boolean).join(' ');
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('live chat agent timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** Decide what to do with one attendee message. Never throws. */
export async function handleAttendeeMessage(sessionId: string, msg: ChatMessage): Promise<'answered' | 'escalated' | 'ignored' | 'failed'> {
  const started = Date.now();
  const addressed = isAddressed(msg.content);
  const say = (text: string) => insertMessage(sessionId, 'assistant', ASSISTANT_NAME, `@${msg.display_name} ${text}`, { replyTo: msg.id });
  try {
    const [bc, cls] = await Promise.all([
      getBroadcast(sessionId).catch(() => null), getClassContext(sessionId).catch(() => null),
    ]);
    const note = bc?.follow ? `${bc.follow.heading}. ${bc.follow.body || ''}` : '';
    const r = await withTimeout(chatJson('live_class_chat', systemPrompt(cls, bc?.title || 'not started yet', note, addressed), msg.content, MODEL, 600), TIMEOUT_MS);
    const v = sanitizeVerdict(r.parsed);
    let outcome: 'answered' | 'escalated' | 'ignored' | 'failed' = 'failed';
    if (v && v.kind === 'other') {
      if (addressed) await say(HERE_REPLY);
      outcome = addressed ? 'answered' : 'ignored';
    } else if (v && v.confident) {
      await say(v.answer);
      outcome = 'answered';
    } else if (v) {
      await insertEscalation(sessionId, msg.id, msg.content, v.options);
      if (addressed) await say(PASSED_REPLY);
      outcome = 'escalated';
    } else if (addressed) {
      await say(MISSED_REPLY);
    }
    console.log(JSON.stringify({ level: 'info', service: 'backend', event: 'live_chat_agent', outcome,
      duration_ms: Date.now() - started, context: { session_id: sessionId, cost_usd: r.cost_usd } }));
    return outcome;
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'live_chat_agent', outcome: 'failure',
      duration_ms: Date.now() - started, error_class: (err as Error)?.name || 'UpstreamError',
      context: { session_id: sessionId, message: (err as Error)?.message, addressed } }));
    if (addressed) {
      await say(MISSED_REPLY).catch((e) => console.warn(JSON.stringify({ level: 'warn', service: 'backend',
        event: 'live_chat_agent_fallback', outcome: 'failure', error_class: (e as Error)?.name || 'DatabaseError',
        context: { session_id: sessionId } })));
    }
    return 'failed';
  }
}
