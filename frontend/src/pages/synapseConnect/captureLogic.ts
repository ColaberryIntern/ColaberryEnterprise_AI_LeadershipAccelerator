import type { CardExtraction, ContactFieldsInput, VoiceContact, NoteResult, ReadField } from '../../services/connectCaptureApi';
import type { ReviewField } from './ContactReview';

/**
 * Synapse Connect (SC5.5): pure mapping from what the capture route read to what the review screen shows and saves.
 * A card's address is not a contact field; its city (inferred) is. Low-confidence fields, and for a voice note the
 * fields it heard twice (ambiguous), are the ones marked "Check this".
 */
export interface Draft { values: ContactFieldsInput; low: Set<ReviewField> }

const KEYS: ReviewField[] = ['name', 'title', 'company', 'email', 'phone', 'website'];

function fromFields(fields: Record<string, ReadField>, city: string | null): Draft {
  const values: ContactFieldsInput = {};
  const low = new Set<ReviewField>();
  for (const k of KEYS) {
    const f = fields[k];
    if (f?.value) values[k] = f.value;
    if (f?.low && f.value) low.add(k);
  }
  if (city) values.city = city;
  return { values, low };
}

export function draftFromCard(x: CardExtraction): Draft {
  return fromFields(x.fields, x.city.value);
}

export function draftFromVoice(c: VoiceContact): Draft {
  const d = fromFields(c.fields, c.city.value);
  for (const k of c.ambiguous) if ((KEYS as string[]).includes(k)) d.low.add(k as ReviewField);
  return d;
}

/** The words to put in "What did you discuss?", or the reason the recording could not be written out. */
export function noteText(n: NoteResult): { text: string; problem: string | null } {
  if (n.kind === 'transcript') return { text: n.text, problem: null };
  const why = n.reason === 'daily_cap' ? 'Today\'s transcription limit is reached.'
    : n.reason === 'empty_transcript' ? 'No words were heard in that recording.'
      : 'The recording could not be written out.';
  return { text: '', problem: `${why} Your recording is kept. Type what you remember instead.` };
}

/** Only non-empty values are sent; an emptied field is sent as '' so the server clears it. */
export function fieldsToSend(values: ContactFieldsInput, clearing = false): ContactFieldsInput {
  const out: ContactFieldsInput = {};
  for (const [k, v] of Object.entries(values) as [ReviewField, string | undefined][]) {
    const t = (v ?? '').trim();
    if (t || clearing) out[k] = t;
  }
  return out;
}
