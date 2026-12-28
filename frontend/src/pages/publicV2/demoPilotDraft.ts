import { useEffect, useState } from 'react';
import { getIntakeDraft, promoteIntakeDraft, saveIntakeStep } from '../../services/orgApi';
import { hasLiveParticipantSession, isReadOnlyParticipantSession } from '../../utils/participantToken';
import { sliceFor, STEPS, toValues, type Values } from '../client/clientIntakeModel';
import type { PilotForm } from './demoPilotModel';

/**
 * SC9.4 (R5_DESIGN_NOTE.md D7): /demo-pilot for someone already signed in.
 *
 *  - Signed out, or signed in with no draft, or the switch off (the draft route answers 404), or a session that may
 *    not use drafts (none live, 401, 403, a read-only "View as" tab): the page is exactly the public form. No notice.
 *  - Signed in with a draft: the form is filled from the draft, the submit saves each step into it and then promotes
 *    it (SC9.1's promoteDraft: one intake, however many times it runs). No second intake is ever created.
 *  - Signed in with a draft already sent: the form is replaced by "Your intake is in." and a link to the AI project.
 *  - The draft read fails any other way (no answer, 5xx): the public form, with one line saying so.
 *
 * Rollback: ENABLE_SYNAPSE_CONNECT off makes the draft route 404, so the page ignores the session.
 */
export type DraftMode =
  | { kind: 'public'; notice?: string }
  | { kind: 'draft'; prefill: Partial<PilotForm> }
  | { kind: 'sent' };

export const LOAD_NOTICE = 'We could not load your saved answers, so this is the regular form.';
export const SENT_TITLE = 'Your intake is in.';

/** Statuses that mean "no draft for this session", not "something broke". */
const QUIET = new Set([401, 403, 404]);

/** The stored answers as /demo-pilot form values; email comes from the account and is shown, not saved. */
export function prefillFrom(answers: Record<string, unknown>): Partial<PilotForm> {
  const v = toValues(answers) as Partial<PilotForm>;
  return typeof answers.email === 'string' ? { ...v, email: answers.email } : v;
}

/** Fills only what the visitor has not typed yet, so a late draft never overwrites their words. */
export function fillEmpty(form: PilotForm, prefill: Partial<PilotForm>): PilotForm {
  const out = { ...form } as Record<string, unknown>;
  for (const [k, v] of Object.entries(prefill)) {
    const cur = out[k];
    if (cur === '' || cur === false || cur === undefined) out[k] = v;
  }
  return out as unknown as PilotForm;
}

/** Saves every step into the draft, in order, then promotes it. Returns the intake id, which is its interview token. */
export async function sendDraft(form: PilotForm): Promise<string> {
  for (const s of STEPS) await saveIntakeStep(s.key, sliceFor(s.key, form as unknown as Values));
  return promoteIntakeDraft();
}

export async function readDraftMode(): Promise<DraftMode> {
  if (!hasLiveParticipantSession() || isReadOnlyParticipantSession()) return { kind: 'public' };
  try {
    const draft = await getIntakeDraft();
    if (!draft) return { kind: 'public' };
    return draft.promoted ? { kind: 'sent' } : { kind: 'draft', prefill: prefillFrom(draft.answers) };
  } catch (err) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    return status !== undefined && QUIET.has(status) ? { kind: 'public' } : { kind: 'public', notice: LOAD_NOTICE };
  }
}

/** Reads the mode once, only on the form page (a `?intake=` interview page never reads it). */
export function useDraftMode(active: boolean): DraftMode {
  const [mode, setMode] = useState<DraftMode>({ kind: 'public' });
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    void readDraftMode().then((m) => { if (live) setMode(m); });
    return () => { live = false; };
  }, [active]);
  return mode;
}
