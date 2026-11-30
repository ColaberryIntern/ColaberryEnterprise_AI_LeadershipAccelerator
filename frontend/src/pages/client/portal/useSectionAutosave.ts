import { useCallback, useEffect, useRef, useState } from 'react';
import { saveDiscoveryAnswers } from '../../../services/clientDiscoveryApi';

/**
 * EP2.1 "save as you go" for one section. Typing marks a question dirty; a pause of DEBOUNCE_MS (or leaving the
 * field) sends every dirty answer in one request. Only one save is in flight at a time; text typed during a save
 * goes in the next one. A failed save keeps its text pending (unless newer text replaced it) and says so, and the
 * next keystroke or blur retries. The server upserts per question, so a retry can never duplicate an answer.
 */
export const DEBOUNCE_MS = 1000;
export type SaveState = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error' | 'refused';

export function useSectionAutosave(sectionId: string): { change: (questionId: string, text: string) => void; flush: () => void; state: SaveState; savedAt: string | null } {
  const pending = useRef(new Map<string, string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  const alive = useRef(true);
  const [state, setState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const set = (s: SaveState) => { if (alive.current) setState(s); };

  const flush = useCallback(async (): Promise<void> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (inFlight.current || pending.current.size === 0) return;
    const batch = Array.from(pending.current.entries()).map(([questionId, answer]) => ({ questionId, answer }));
    pending.current.clear();
    inFlight.current = true;
    set('saving');
    let ok = false;
    try {
      const out = await saveDiscoveryAnswers(sectionId, batch);
      ok = true;
      if (alive.current) setSavedAt(out.savedAt);
      set(pending.current.size ? 'unsaved' : 'saved');
    } catch (err) {
      // Keep the text; never retry on our own (no retry loop against a failing server): the next keystroke or blur does.
      for (const a of batch) if (!pending.current.has(a.questionId)) pending.current.set(a.questionId, a.answer);
      // 403 / 409: the section was handed on or closed meanwhile. Say that, not "check your connection".
      const status = (err as { response?: { status?: number } })?.response?.status;
      set(status === 403 || status === 409 ? 'refused' : 'error');
    } finally {
      inFlight.current = false;
    }
    // Text typed while the save was in flight goes in the next save.
    if (ok && pending.current.size && alive.current && timer.current === null) timer.current = setTimeout(() => { void flush(); }, DEBOUNCE_MS);
  }, [sectionId]);

  const change = useCallback((questionId: string, text: string) => {
    pending.current.set(questionId, text);
    set('unsaved');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, DEBOUNCE_MS);
  }, [flush]);

  // Leaving the screen (or switching section) still sends what was typed.
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; void flush(); };
  }, [flush]);

  return { change, flush: () => { void flush(); }, state, savedAt };
}
