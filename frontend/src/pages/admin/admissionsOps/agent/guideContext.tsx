import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getMode, openGuideStream, stopAgent, type GuideEvent, type ModeState } from '../../../../services/admissionsOpsGuideApi';
import { screenHref, type ScreenId } from '../screens';

/**
 * Guide mode in the open workspace (AO9.1). Holds the person's mode and whether the agent is on, keeps the stream open,
 * and applies what arrives: navigate moves the screen (with any filter as query parameters), annotate scrolls to and
 * highlights an element with a note, mode and agent events update the dock. Nothing here changes data. Stop is the
 * person's: it drops them to Answer, and the server tells every open tab.
 */
export interface GuideState { mode: 'answer' | 'guide'; enabled: boolean; mayRaise: boolean; stream: 'open' | 'retrying' | 'off'; note: string | null; stop: () => Promise<void> }
const Ctx = createContext<GuideState>({ mode: 'answer', enabled: true, mayRaise: false, stream: 'off', note: null, stop: async () => undefined });
export const useGuide = () => useContext(Ctx);

export function highlight(target: string, note: string): boolean {
  // Quotes and backslashes escaped, so a target can never break out of the attribute selector (CSS.escape is not in
  // every test environment, and the target is only ever a data-testid).
  const safe = target.replace(/["\\]/g, (c) => `\\${c}`);
  const el = document.querySelector(`[data-testid="${safe}"]`) as HTMLElement | null;
  if (!el) return false;
  el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  el.classList.add('ops-guide-highlight');
  if (note) el.setAttribute('data-guide-note', note);
  setTimeout(() => { el.classList.remove('ops-guide-highlight'); el.removeAttribute('data-guide-note'); }, 8000);
  return true;
}

/** A highlight that follows a move waits for the new screen to render: it tries for up to 2 seconds. */
export function highlightWhenReady(target: string, note: string, tries = 20, everyMs = 100): Promise<boolean> {
  return new Promise((resolve) => {
    const attempt = (left: number) => { if (highlight(target, note)) resolve(true); else if (left <= 0) resolve(false); else setTimeout(() => attempt(left - 1), everyMs); };
    attempt(tries);
  });
}

export function GuideProvider({ children, open = openGuideStream, load = getMode }: { children: React.ReactNode; open?: typeof openGuideStream; load?: () => Promise<ModeState> }): React.ReactElement {
  const navigate = useNavigate();
  // The router's navigate changes identity on every pathname change; the stream must not. Keep the latest in a ref and
  // open the stream once per mount, so a Guide move (or any move) never drops and reopens it (AO9.1 attempt 2).
  const navRef = useRef(navigate);
  navRef.current = navigate;
  const [mode, setMode] = useState<'answer' | 'guide'>('answer');
  const modeRef = useRef<'answer' | 'guide'>('answer');
  const setBoth = useCallback((m: 'answer' | 'guide') => { modeRef.current = m; setMode(m); }, []);
  const [enabled, setEnabled] = useState(true);
  const [mayRaise, setMayRaise] = useState(false);
  const [stream, setStream] = useState<'open' | 'retrying' | 'off'>('off');
  const [note, setNote] = useState<string | null>(null);
  // Moves and highlights that arrive before this person's mode is known are held, then applied (or dropped) once it is.
  const loaded = useRef(false);
  const held = useRef<GuideEvent[]>([]);
  const applyRef = useRef<(e: GuideEvent) => void>(() => undefined);
  useEffect(() => {
    const done = () => { loaded.current = true; const q = held.current.splice(0); q.forEach((e) => applyRef.current(e)); };
    load().then((m) => { setBoth(m.mode); setEnabled(m.enabled); setMayRaise(m.may_raise); done(); })
      .catch(() => { setNote('Could not read the agent mode; showing Answer mode.'); done(); });
  }, [load, setBoth]);
  applyRef.current = (e: GuideEvent) => {
    if (e.type === 'mode' || e.type === 'agent') return;
    // A move or a highlight only acts while this screen is in Guide mode: one that was in flight when Stop landed is dropped.
    if (modeRef.current !== 'guide') return;
    if (e.type === 'navigate') {
      const q = new URLSearchParams(e.params).toString();
      navRef.current(`${screenHref(e.screen as ScreenId)}${q ? `?${q}` : ''}`);
      setNote(`Moved to ${e.screen}`); return;
    }
    highlightWhenReady(e.target, e.note).then((found) => setNote(found ? e.note || 'Look here' : `Could not find ${e.target} on this screen`));
  };
  useEffect(() => open((e: GuideEvent) => {
    if (e.type === 'mode') { setBoth(e.mode); setNote(e.reason); return; }
    if (e.type === 'agent') { setEnabled(e.enabled); setNote(e.enabled ? 'The agent is on' : 'The agent was turned off for everyone'); return; }
    if (!loaded.current) { held.current.push(e); return; }
    applyRef.current(e);
  }, setStream), [open, setBoth]);
  const stop = useCallback(async () => { await stopAgent(); setBoth('answer'); }, [setBoth]);
  return <Ctx.Provider value={{ mode, enabled, mayRaise, stream, note, stop }}>{children}</Ctx.Provider>;
}
