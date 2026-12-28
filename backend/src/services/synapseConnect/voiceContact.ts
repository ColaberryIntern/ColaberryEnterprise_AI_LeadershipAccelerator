import { z } from 'zod';
import { getInstrumentedOpenAI } from '../openaiInstrumented';
import { reserveFor } from '../weeklyLive/modelPrices';
import { untrustedBlock } from '../factory/govUntrustedText';
import { classifyError } from '../../utils/errorClassifier';
import { logConnect } from './connectLog';
import { dailyCapUsd, spentTodayUsd } from './connectSpend';
import { CARD_FIELDS, FIELD_SCHEMA, INFERRED_SCHEMA, inferredValue, scoreFields, type CardField, type ExtractedField } from './cardExtractor';
import { transcribeNote, defaultNoteDeps, type NoteResult, type NoteTranscriberDeps } from './noteTranscriber';

/**
 * voiceContact (SC5.3): a voice-only capture ("I just met Sarah Johnson, director of operations at ...") becomes a
 * contact Ali checks. The transcript (noteTranscriber) is read by one text call through the instrumented client
 * (workflow_id synapse_connect_voice, so it counts toward the same daily cap), fenced with untrustedBlock because the
 * words may be someone else's. Fields go through the same checks as a card (scoreFields: shape check, instruction words
 * emptied, under 0.6 marked low). The result names what is MISSING (no value) and what is AMBIGUOUS (a value the model
 * was unsure of) so the confirm screen (SC5.4) can ask for exactly those. Nothing is saved here.
 *
 * Failure modes: the transcription falls back to a text box (no contact call); cap reached or spend unknown, a timeout,
 * an error or a reply that fails the strict schema all return every field missing with a reason, and the transcript is
 * still shown. No retry: Ali is standing there and can type.
 */

export const CONTACT_WORKFLOW_ID = 'synapse_connect_voice';
export const CONTACT_TIMEOUT_MS = 15000;
export const CONTACT_MAX_OUTPUT_TOKENS = 300;
export const CONTACT_MAX_INPUT_TOKENS = 1500;
export const MAX_TRANSCRIPT_CHARS = 4000;

export const CONTACT_REPLY = z.object({
  fields: z.object(Object.fromEntries(CARD_FIELDS.map((f) => [f, FIELD_SCHEMA])) as Record<CardField, typeof FIELD_SCHEMA>).strict(),
  industry: INFERRED_SCHEMA,
  city: INFERRED_SCHEMA,
}).strict();

export type ContactReason = 'daily_cap' | 'spend_unknown' | 'timeout' | 'error' | 'invalid_reply' | 'no_transcript';
export interface VoiceContact {
  fields: Record<CardField, ExtractedField>;
  missing: CardField[];
  ambiguous: CardField[];
  industry: { value: string | null; inferred: true };
  city: { value: string | null; inferred: true };
  reason: ContactReason | null;
}

/** Fields with no value, and fields with a value the model was unsure of. Pure. */
export function flagsFor(fields: Record<CardField, ExtractedField>): { missing: CardField[]; ambiguous: CardField[] } {
  return {
    missing: CARD_FIELDS.filter((f) => fields[f].value === null),
    ambiguous: CARD_FIELDS.filter((f) => fields[f].value !== null && fields[f].low),
  };
}

export function emptyContact(reason: ContactReason): VoiceContact {
  const fields = scoreFields(Object.fromEntries(CARD_FIELDS.map((f) => [f, { value: null, confidence: 0 }])) as Record<CardField, { value: null; confidence: number }>);
  return { fields, ...flagsFor(fields), industry: { value: null, inferred: true }, city: { value: null, inferred: true }, reason };
}

/** Parse and check a model reply into a contact; null when not usable. Pure. */
export function acceptContactReply(reply: string | null): VoiceContact | null {
  if (!reply) return null;
  let json: unknown;
  try { json = JSON.parse(reply); } catch { return null; }
  const parsed = CONTACT_REPLY.safeParse(json);
  if (!parsed.success) return null;
  const fields = scoreFields(parsed.data.fields);
  return { fields, ...flagsFor(fields), industry: { value: inferredValue(parsed.data.industry.value), inferred: true }, city: { value: inferredValue(parsed.data.city.value), inferred: true }, reason: null };
}

export const CONTACT_SYSTEM = `You turn a short spoken note about someone the speaker just met into contact fields.
Copy only what the note says. Never guess a value that was not said; use null.
Reply with JSON only, exactly this shape:
{"fields": {"name"|"title"|"company"|"email"|"phone"|"website"|"address": {"value": string or null, "confidence": number from 0 to 1}},
 "industry": {"value": string or null}, "city": {"value": string or null}}
Confidence is how sure you are the value is what was said (a name you had to spell from sound is below 0.6).`;

export type TextFn = (request: { model: string; system: string; user: string; maxTokens: number }, signal: AbortSignal) => Promise<string | null>;

export interface VoiceContactDeps {
  complete: TextFn;
  spentToday: (reserveUsd: number) => Promise<number>;
  capUsd: number;
  model: string;
  timeoutMs: number;
}

export function defaultContactDeps(): VoiceContactDeps {
  const client = getInstrumentedOpenAI({ workflow_id: CONTACT_WORKFLOW_ID, prompt_version: 'synapse-voice-contact-v1' });
  return {
    model: process.env.SYNAPSE_CONNECT_TEXT_MODEL || 'gpt-4o-mini',
    capUsd: dailyCapUsd(),
    timeoutMs: CONTACT_TIMEOUT_MS,
    spentToday: (reserve) => spentTodayUsd(reserve),
    complete: async (req, signal) => {
      const resp = await client.chat.completions.create({
        model: req.model, max_tokens: req.maxTokens, temperature: 0, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
      }, { signal, timeout: CONTACT_TIMEOUT_MS, maxRetries: 0 });
      return resp.choices[0]?.message?.content ?? null;
    },
  };
}

class ContactTimeout extends Error {
  constructor() { super(`voice contact gave no answer within ${CONTACT_TIMEOUT_MS} ms`); this.name = 'TimeoutError'; }
}

/** A transcript to a contact with missing and ambiguous fields named. One model call at most. */
export async function contactFromTranscript(transcript: string, correlationId: string, deps: VoiceContactDeps = defaultContactDeps()): Promise<VoiceContact> {
  const finish = (c: VoiceContact, errorClass?: string): VoiceContact => {
    logConnect({ level: c.reason ? 'warn' : 'info', event: 'synapse_connect_voice_contact_read', correlationId, outcome: c.reason ? 'partial' : 'success',
      errorClass, context: { reason: c.reason, missing: c.missing, ambiguous: c.ambiguous } });
    return c;
  };
  const text = transcript.trim().slice(0, MAX_TRANSCRIPT_CHARS);
  if (!text) return finish(emptyContact('no_transcript'));
  const reserve = reserveFor(deps.model, CONTACT_MAX_INPUT_TOKENS, CONTACT_MAX_OUTPUT_TOKENS);
  try {
    if ((await deps.spentToday(reserve)) + reserve > deps.capUsd) return finish(emptyContact('daily_cap'));
  } catch (err) {
    return finish(emptyContact('spend_unknown'), classifyError(err));
  }
  const { rule, block } = untrustedBlock(text);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new ContactTimeout()); }, deps.timeoutMs);
  });
  try {
    const reply = await Promise.race([deps.complete({ model: deps.model, system: `${CONTACT_SYSTEM}\n${rule}`, user: block, maxTokens: CONTACT_MAX_OUTPUT_TOKENS }, controller.signal), timeout]);
    const accepted = acceptContactReply(reply);
    return accepted ? finish(accepted) : finish(emptyContact('invalid_reply'), 'ContractViolation');
  } catch (err) {
    if (err instanceof ContactTimeout) return finish(emptyContact('timeout'), 'TimeoutError');
    return finish(emptyContact('error'), classifyError(err));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Voice-only capture: the recording to an editable transcript plus a contact. A text box means no contact call. */
export async function captureVoiceOnly(
  audioPath: string, correlationId: string,
  deps: { note: NoteTranscriberDeps; contact: VoiceContactDeps } = { note: defaultNoteDeps(), contact: defaultContactDeps() },
): Promise<{ note: NoteResult; contact: VoiceContact }> {
  const note = await transcribeNote(audioPath, correlationId, deps.note);
  if (note.kind !== 'transcript') return { note, contact: emptyContact('no_transcript') };
  return { note, contact: await contactFromTranscript(note.text, correlationId, deps.contact) };
}
