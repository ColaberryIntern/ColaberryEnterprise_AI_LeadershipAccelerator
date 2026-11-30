import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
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

export function GuideProvider({ children, open = openGuideStream, load = getMode }: { children: React.ReactNode; open?: typeof openGuideStream; load?: () => Promise<ModeState> }): React.ReactElement {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'answer' | 'guide'>('answer');
  const [enabled, setEnabled] = useState(true);
  const [mayRaise, setMayRaise] = useState(false);
  const [stream, setStream] = useState<'open' | 'retrying' | 'off'>('off');
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { load().then((m) => { setMode(m.mode); setEnabled(m.enabled); setMayRaise(m.may_raise); }).catch(() => undefined); }, [load]);
  useEffect(() => open((e: GuideEvent) => {
    if (e.type === 'mode') { setMode(e.mode); setNote(e.reason); return; }
    if (e.type === 'agent') { setEnabled(e.enabled); setNote(e.enabled ? 'The agent is on' : 'The agent was turned off for everyone'); return; }
    if (e.type === 'navigate') {
      const q = new URLSearchParams(e.params).toString();
      navigate(`${screenHref(e.screen as ScreenId)}${q ? `?${q}` : ''}`);
      setNote(`Moved to ${e.screen}`); return;
    }
    setNote(highlight(e.target, e.note) ? e.note || 'Look here' : `Could not find ${e.target} on this screen`);
  }, setStream), [open, navigate]);
  const stop = useCallback(async () => { await stopAgent(); setMode('answer'); }, []);
  return <Ctx.Provider value={{ mode, enabled, mayRaise, stream, note, stop }}>{children}</Ctx.Provider>;
}
