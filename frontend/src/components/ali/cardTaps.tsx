import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { createTapSender, type TapName, type TapSender } from '../../services/aliCardTaps';

/**
 * SC8.2: how the card's components report a tap. The page provides the sender for its visit; anything rendered
 * without a provider (the saved-blueprint page /ali/b/:token, component tests) gets a no-op, so a shared component
 * never needs to know whether it is being tracked.
 */
export type Tap = (name: TapName, target?: string | null) => void;
const noop: Tap = () => undefined;

export const CardTapContext = createContext<Tap>(noop);
export const useTap = (): Tap => useContext(CardTapContext);

/** One sender per visit, flushed with sendBeacon on pagehide and disposed when the visit changes or the page unmounts. */
export function useCardTapSender(sessionId: string | null, make: (sid: string) => TapSender = createTapSender): Tap {
  const sender = useRef<TapSender | null>(null);
  useEffect(() => {
    if (!sessionId) return undefined;
    const s = make(sessionId);
    sender.current = s;
    const onHide = (): void => s.flushOnHide();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      s.flushOnHide();
      s.dispose();
      if (sender.current === s) sender.current = null;
    };
  }, [sessionId, make]);
  return useCallback<Tap>((name, target) => { sender.current?.tap(name, target); }, []);
}
