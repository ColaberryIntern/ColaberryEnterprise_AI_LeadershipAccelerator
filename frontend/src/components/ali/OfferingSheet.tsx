import React, { useEffect, useRef, useState } from 'react';
import type { CardContent, Interest, PanelAction, SheetKey } from '../../services/aliCardApi';
import { OpenHouseLine, StoryList } from './CardLiveContent';
import ExchangeSheet from './ExchangeSheet';
import { useTap } from './cardTaps';

/**
 * One offering panel over the card (SC2.1). No panel asks for the visitor's contact details: an inquiry action hands
 * its interest to `onInquire`, which opens the Exchange sheet, the only place a visitor shares anything, and only on
 * tap (ExchangeSheet.tsx, SC2.2a). The FDE date line and the stories list read live data
 * (SC2.1a, CardLiveContent.tsx) and simply do not render when there is none.
 */
interface Props {
  sheet: SheetKey;
  card: CardContent;
  interest: Interest | null;
  /** The visitor's session, for Exchange; null before the card loaded one. */
  sessionId: string | null;
  /** The business question's words, carried into Exchange as the message. */
  message: string;
  vcardHref: string;
  onInquire: (interest: Interest) => void;
  onClose: () => void;
}

function Actions({ actions, onInquire }: { actions: PanelAction[]; onInquire: (i: Interest) => void }): React.ReactElement {
  const tap = useTap();
  return (
    <>
      {actions.map((a) => {
        const cls = a.primary ? 'ac-primary' : 'ac-btn';
        if (a.href) {
          const external = /^https:/.test(a.href);
          return <a key={a.label} className={cls} href={a.href} onClick={() => tap('offering_action', a.interest)} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{a.label}</a>;
        }
        return <button key={a.label} type="button" className={cls} onClick={() => { tap('offering_action', a.interest); if (a.interest) onInquire(a.interest); }}>{a.label}</button>;
      })}
    </>
  );
}

function Body({ sheet, card, interest, sessionId, message, vcardHref, onInquire }: Omit<Props, 'onClose'>): React.ReactElement {
  const [kinds, setKinds] = useState<string[]>([]);
  const p = card.panels;
  switch (sheet) {
    case 'fde':
      return (<>
        <OpenHouseLine />
        <ol className="ac-path">{p.fde.path.map((s) => <li key={s}>{s}</li>)}</ol>
        <Actions actions={p.fde.actions} onInquire={onInquire} />
      </>);
    case 'speak':
      return (<>
        <div className="ac-chips">{p.speak.formats.map((f) => <span key={f} className="ac-chip">{f}</span>)}</div>
        <ul className="ac-rows">{p.speak.talks.map((t) => <li key={t.title}><span>{t.title}</span><span>{t.audience}</span></li>)}</ul>
        <Actions actions={p.speak.actions} onInquire={onInquire} />
      </>);
    case 'train':
      return (<>
        <ul className="ac-rows">{p.train.programs.map((t) => <li key={t}><span>{t}</span></li>)}</ul>
        <Actions actions={p.train.actions} onInquire={onInquire} />
      </>);
    case 'built':
      return (<>
        <StoryList />
        <Actions actions={p.built.actions} onInquire={onInquire} />
      </>);
    case 'partner':
      return (<>
        <div className="ac-chips" role="group" aria-label="Kinds of partnership">
          {p.partner.kinds.map((k) => {
            const on = kinds.includes(k);
            return <button key={k} type="button" className="ac-chip" aria-pressed={on} onClick={() => setKinds(on ? kinds.filter((x) => x !== k) : [...kinds, k])}>{k}</button>;
          })}
        </div>
        <Actions actions={p.partner.actions} onInquire={onInquire} />
      </>);
    case 'exchange':
    default:
      return <ExchangeSheet card={card} sessionId={sessionId} interest={interest} message={message} vcardHref={vcardHref} />;
  }
}

export default function OfferingSheet(props: Props): React.ReactElement {
  const { sheet, card, onClose } = props;
  const tap = useTap();
  const closeRef = useRef<HTMLButtonElement>(null);
  const head = sheet === 'exchange' ? card.panels.exchange : card.panels[sheet];
  // Every way out records the close: the X, the scrim (the usual one on a phone) and Escape.
  const close = (): void => { tap('sheet_close', sheet); onClose(); };
  const closeLatest = useRef(close);
  closeLatest.current = close;

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') closeLatest.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="ac-sheet" role="dialog" aria-modal="true" aria-labelledby="ac-sheet-title" data-sheet={sheet}>
      <button type="button" className="ac-scrim" aria-label="Close" tabIndex={-1} onClick={close} />
      <div className="ac-panel">
        <button ref={closeRef} type="button" className="ac-close" aria-label="Close" onClick={close}><i className="ri-close-line" aria-hidden="true" /></button>
        <h2 id="ac-sheet-title">{head.title}</h2>
        <p className="ac-sub">{head.sub}</p>
        <Body key={sheet} {...props} />
      </div>
    </div>
  );
}
