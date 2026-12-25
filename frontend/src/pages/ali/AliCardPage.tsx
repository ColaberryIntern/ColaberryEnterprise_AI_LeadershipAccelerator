import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import OfferingSheet from '../../components/ali/OfferingSheet';
import OfferingTiles from '../../components/ali/OfferingTiles';
import { fetchCard, statusOf, type CardContent, type Interest, type OfferingKey, type SheetKey } from '../../services/aliCardApi';
import './aliCard.css';

/**
 * /ali, Ali's public card (SC2.1, docs/synapse-connect/docs/06_EXPERIENCE_SPEC.md "Screen 1"). The QR's ?s=<code>
 * attributes the visit; the server opens or resumes the visitor's session. Standalone: no site chrome, no tracker.
 *
 * Release 1 scope: the business question box shows, and its engine arrives in Release 2. Until then "Show my
 * opportunities" opens Exchange carrying the visitor's words as an "AI for your business" inquiry (ExchangeSheet),
 * so the button is never dead. Closing a panel returns the page to the scroll position it was opened from.
 */
type Load = 'loading' | 'ready' | 'notfound' | 'error';
export const VCARD_HREF = '/api/ali/vcard';

export default function AliCardPage(): React.ReactElement {
  const [params] = useSearchParams();
  const code = params.get('s');
  const [load, setLoad] = useState<Load>('loading');
  const [card, setCard] = useState<CardContent | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetKey | null>(null);
  const [interest, setInterest] = useState<Interest | null>(null);
  const [answer, setAnswer] = useState('');
  const askRef = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const savedY = useRef(0);

  const loadCard = useCallback(async () => {
    try {
      const res = await fetchCard(code);
      setCard(res.card);
      setSessionId(res.session_id);
      setLoad('ready');
    } catch (err) {
      setLoad(statusOf(err) === 404 ? 'notfound' : 'error');
    }
  }, [code]);

  useEffect(() => { void loadCard(); }, [loadCard]);

  const open = (key: SheetKey, from: HTMLElement | null, withInterest: Interest | null = null): void => {
    if (!sheet) { savedY.current = window.scrollY; opener.current = from; }
    setInterest(withInterest);
    setSheet(key);
  };

  const close = useCallback(() => {
    setSheet(null);
    setInterest(null);
    const y = savedY.current;
    const back = opener.current;
    window.requestAnimationFrame(() => {
      window.scrollTo(0, y);
      back?.focus({ preventScroll: true });
    });
  }, []);

  const onTile = (key: OfferingKey, from: HTMLButtonElement): void => {
    if (key === 'business') { askRef.current?.focus(); askRef.current?.scrollIntoView({ block: 'center' }); return; }
    open(key, from);
  };

  if (load === 'loading') return <div className="ali-card"><p className="ac-state">Loading…</p></div>;
  if (load === 'notfound') return <div className="ali-card"><div className="ac-state"><h1 className="ac-h">Page not found</h1><a className="ac-btn" href="/">Go to the home page</a></div></div>;
  if (load === 'error' || !card) {
    return (
      <div className="ali-card"><div className="ac-state">
        <h1 className="ac-h">The card did not load</h1>
        <button type="button" className="ac-primary" onClick={() => { setLoad('loading'); void loadCard(); }}>Try again</button>
      </div></div>
    );
  }

  const id = card.identity;
  return (
    <div className="ali-card">
      <header className="ac-bar">
        <img src="/colaberry-logo-transparent.png" alt="Colaberry" />
        <span className="ac-status"><i aria-hidden="true" />{card.status}</span>
      </header>
      <main className="ac-main" aria-hidden={sheet ? true : undefined}>
        <div className="ac-id">
          <div className="ac-portrait">{id.portrait_url ? <img src={id.portrait_url} alt={id.name} /> : <span aria-hidden="true">{id.initials}</span>}</div>
          <div><h1>{id.name}</h1><p className="ac-role">{id.role}</p></div>
        </div>
        <p className="ac-pitch">{id.statement}</p>
        <div className="ac-acts">
          <a className="ac-btn" href={VCARD_HREF}><i className="ri-contacts-book-line" aria-hidden="true" />Save</a>
          <a className="ac-btn" href={id.linkedin_url} target="_blank" rel="noopener noreferrer"><i className="ri-linkedin-box-line" aria-hidden="true" />LinkedIn</a>
          <button type="button" className="ac-btn" onClick={(e) => open('exchange', e.currentTarget)}><i className="ri-arrow-left-right-line" aria-hidden="true" />Exchange</button>
        </div>
        <h2 className="ac-h">{card.tiles_heading}</h2>
        <OfferingTiles tiles={card.tiles} onSelect={onTile} />
        <form className="ac-ask" onSubmit={(e) => { e.preventDefault(); open('exchange', e.currentTarget.querySelector('button'), 'ai_for_business'); }}>
          <h2>{card.question.title}</h2>
          <p>{card.question.sub}</p>
          <textarea ref={askRef} aria-label="Describe your business" placeholder={card.question.placeholder} value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={1000} />
          <button type="submit" className="ac-primary">{card.question.button}</button>
        </form>
        <p className="ac-powered">{card.powered_by}</p>
      </main>
      {sheet && (
        <OfferingSheet sheet={sheet} card={card} interest={interest} sessionId={sessionId}
          message={interest === 'ai_for_business' ? answer.trim() : ''} vcardHref={VCARD_HREF}
          onInquire={(i) => open('exchange', null, i)} onClose={close} />
      )}
    </div>
  );
}
