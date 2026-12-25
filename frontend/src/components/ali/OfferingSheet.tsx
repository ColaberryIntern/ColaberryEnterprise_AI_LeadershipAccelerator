import React, { useEffect, useRef, useState } from 'react';
import type { CardContent, Interest, PanelAction, SheetKey } from '../../services/aliCardApi';
import { OpenHouseLine, StoryList } from './CardLiveContent';

/**
 * One offering panel over the card (SC2.1). No panel asks for the visitor's contact details: an inquiry action hands
 * its interest to `onInquire`, which opens the Exchange sheet, the only place a visitor shares anything (SC2.2a adds
 * the sharing; until then Exchange offers Ali's own contact). The FDE date line and the stories list read live data
 * (SC2.1a, CardLiveContent.tsx) and simply do not render when there is none.
 */
interface Props {
  sheet: SheetKey;
  card: CardContent;
  interest: Interest | null;
  vcardHref: string;
  onInquire: (interest: Interest) => void;
  onClose: () => void;
}

const INTEREST_LABEL: Record<Interest, string> = {
  ai_for_business: 'AI for your business', fde: 'Becoming an FDE', speaking: 'Booking Ali to speak',
  training: 'Training your team', partnership: 'Partnering with Ali', staying_connected: 'Staying connected',
};

function Actions({ actions, onInquire }: { actions: PanelAction[]; onInquire: (i: Interest) => void }): React.ReactElement {
  return (
    <>
      {actions.map((a) => {
        const cls = a.primary ? 'ac-primary' : 'ac-btn';
        if (a.href) {
          const external = /^https:/.test(a.href);
          return <a key={a.label} className={cls} href={a.href} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{a.label}</a>;
        }
        return <button key={a.label} type="button" className={cls} onClick={() => a.interest && onInquire(a.interest)}>{a.label}</button>;
      })}
    </>
  );
}

function Body({ sheet, card, interest, vcardHref, onInquire }: Omit<Props, 'onClose'>): React.ReactElement {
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
      return (<>
        {interest && <p className="ac-about">About: {INTEREST_LABEL[interest]}</p>}
        <a className="ac-primary" href={vcardHref}>Save my contact</a>
        <a className="ac-btn" href={card.identity.linkedin_url} target="_blank" rel="noopener noreferrer"><i className="ri-linkedin-box-line" aria-hidden="true" />Connect on LinkedIn</a>
      </>);
  }
}

export default function OfferingSheet(props: Props): React.ReactElement {
  const { sheet, card, onClose } = props;
  const closeRef = useRef<HTMLButtonElement>(null);
  const head = sheet === 'exchange' ? card.panels.exchange : card.panels[sheet];

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="ac-sheet" role="dialog" aria-modal="true" aria-labelledby="ac-sheet-title" data-sheet={sheet}>
      <button type="button" className="ac-scrim" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <div className="ac-panel">
        <button ref={closeRef} type="button" className="ac-close" aria-label="Close" onClick={onClose}><i className="ri-close-line" aria-hidden="true" /></button>
        <h2 id="ac-sheet-title">{head.title}</h2>
        <p className="ac-sub">{head.sub}</p>
        <Body key={sheet} {...props} />
      </div>
    </div>
  );
}
