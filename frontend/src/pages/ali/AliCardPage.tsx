import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { hasLiveParticipantSession, isReadOnlyParticipantSession } from '../../utils/participantToken';
import AiBlueprint from '../../components/ali/AiBlueprint';
import EnterpriseLockup from '../../components/publicV2/EnterpriseLockup';
import BusinessQuestion from '../../components/ali/BusinessQuestion';
import CardPackDemo from '../../components/ali/CardPackDemo';
import PackOptions from '../../components/ali/PackOptions';
import OfferingSheet from '../../components/ali/OfferingSheet';
import OfferingTiles from '../../components/ali/OfferingTiles';
import OpportunityList from '../../components/ali/OpportunityList';
import QrShare from '../../components/ali/QrShare';
import {
  errorMessageOf, fetchCard, saveBlueprint, selectOpportunity, statusOf, submitAnswer,
  type AnswerResponse, type BlueprintDetails, type BlueprintInputs, type CardContent, type CardPackOption, type Interest, type OfferingKey, type SelectedOpportunity, type SheetKey,
} from '../../services/aliCardApi';
import { CardTapContext, useCardTapSender } from '../../components/ali/cardTaps';
import { inputsLine, ownBlueprint } from './blueprintView';
import type { ViewCard } from './opportunityView';
import './aliCard.css';

/**
 * /ali, Ali's public card (SC2.1, docs/synapse-connect/docs/06_EXPERIENCE_SPEC.md "Screen 1"). The QR's ?s=<code>
 * attributes the visit; the server opens or resumes the visitor's session. Standalone: no site chrome, no tracker.
 *
 * SC4.1: "Show my opportunities" sends the visitor's words to the answer route and shows "Your opportunities". If that
 * fails, the visitor can try again or send the words to Ali through Exchange (the Release 1 path), so the button is
 * never dead. SC4.2: picking a library opportunity asks the select route for its workflow and starting numbers and
 * opens "Your AI Blueprint"; the visitor's own problem opens a blueprint built from the reference template, with no
 * request. SC4.4: on a library pick "Get my AI Blueprint" saves a private link (optionally emailed); the visitor's own
 * problem has no library key, so its Get, and every "Build this with Ali" (until the handoff), go to Ali through Exchange.
 * Closing a panel returns the page to the scroll position it was opened from.
 * SC8.2: taps are recorded first-party for this visit (components/ali/cardTaps, services/aliCardTaps), never typed text,
 * with the notice line under the tiles. Still no site tracker and no third-party script.
 * Share my QR code (2026-12-28): #qr covers the card with Ali's QR (components/ali/QrShare); Back, Escape or the
 * phone's back key returns to the card where it was.
 * SP2.1: live Solution Packs (the card response's solution_packs) show as gold-star options on the card and above the
 * opportunities (components/ali/PackOptions). Opening one records pack_option_open and runs the pack's demo inside the
 * card on this visit's session (components/ali/CardPackDemo); Back returns to where it was opened. No packs: no change.
 */
type Load = 'loading' | 'ready' | 'notfound' | 'error';
type Stage = 'card' | 'opportunities' | 'blueprint' | 'pack';
interface Picked { card: ViewCard; opportunity: SelectedOpportunity | null; error: string | null }
const ANSWER_FAILED = 'That did not go through. Try again.';
const newId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `an-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};
export const VCARD_HREF = '/api/ali/vcard';
/** The logo opens the company website in a new tab, so the card stays open (Ali, 2026-12-31). */
export const COMPANY_SITE = 'https://enterprise.colaberry.ai/';
export const TAP_NOTICE = 'This card records what you open so Ali can follow up usefully.';

export default function AliCardPage(): React.ReactElement {
  const [params] = useSearchParams();
  const code = params.get('s');
  const [load, setLoad] = useState<Load>('loading');
  const [card, setCard] = useState<CardContent | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [packs, setPacks] = useState<CardPackOption[]>([]);
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const packFrom = useRef<{ stage: Stage; y: number; el: HTMLElement | null }>({ stage: 'card', y: 0, el: null });
  const [sheet, setSheet] = useState<SheetKey | null>(null);
  const [interest, setInterest] = useState<Interest | null>(null);
  const [answer, setAnswer] = useState('');
  const [stage, setStage] = useState<Stage>('card');
  const [asked, setAsked] = useState('');
  const [result, setResult] = useState<AnswerResponse | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const asking = useRef(0);
  const [picked, setPicked] = useState<Picked | null>(null);
  const picking = useRef(0);
  const askRef = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const savedY = useRef(0);
  const tap = useCardTapSender(sessionId);
  const navigate = useNavigate();

  const loadCard = useCallback(async () => {
    try {
      const res = await fetchCard(code);
      // SP1.3: a code printed on a Solution Pack flyer lands on that pack's try-it page instead of the card.
      if ('redirect_to' in res) { navigate(res.redirect_to, { replace: true }); return; }
      setCard(res.card);
      setSessionId(res.session_id);
      setPacks(res.solution_packs ?? []);
      setLoad('ready');
    } catch (err) {
      setLoad(statusOf(err) === 404 ? 'notfound' : 'error');
    }
  }, [code, navigate]);

  useEffect(() => { void loadCard(); }, [loadCard]);

  const open = (key: SheetKey, from: HTMLElement | null, withInterest: Interest | null = null): void => {
    if (!sheet) { savedY.current = window.scrollY; opener.current = from; }
    setInterest(withInterest);
    setSheet(key);
  };

  const close = useCallback(() => {
    setSheet(null);
    setInterest(null);
    setMessage('');
    const y = savedY.current;
    const back = opener.current;
    window.requestAnimationFrame(() => {
      window.scrollTo(0, y);
      back?.focus({ preventScroll: true });
    });
  }, []);

  /** One request per tap; a late reply to an earlier question (the visitor went back and asked again) is dropped. */
  const ask = useCallback(async (text: string) => {
    const mine = ++asking.current;
    tap('answer_sent');
    setAsked(text); setResult(null); setAskError(null); setStage('opportunities');
    window.scrollTo(0, 0);
    try {
      if (!sessionId) throw new Error('no session');
      const res = await submitAnswer(sessionId, text, newId());
      if (mine === asking.current) setResult(res);
    } catch (err) {
      if (mine === asking.current) setAskError(errorMessageOf(err) ?? ANSWER_FAILED);
    }
  }, [sessionId, tap]);

  const back = (): void => { tap('back'); setStage('card'); window.requestAnimationFrame(() => askRef.current?.focus({ preventScroll: false })); };
  const toAli = (text: string): void => { setMessage(text); open('exchange', null, 'ai_for_business'); };
  /** One select per tap; a late reply for an earlier pick (the visitor went back and chose another) is dropped. */
  const onPick = useCallback(async (c: ViewCard) => {
    const mine = ++picking.current;
    if (c.key) tap('opportunity_open', c.key); else tap('custom_problem');
    window.scrollTo(0, 0);
    setStage('blueprint');
    if (!c.key) { setPicked({ card: c, opportunity: ownBlueprint(c.title), error: null }); return; }
    setPicked({ card: c, opportunity: null, error: null });
    try {
      if (!sessionId) throw new Error('no session');
      const o = await selectOpportunity(sessionId, c.key, newId());
      if (mine === picking.current) setPicked({ card: c, opportunity: o, error: null });
    } catch (err) {
      if (mine === picking.current) setPicked({ card: c, opportunity: null, error: errorMessageOf(err) ?? ANSWER_FAILED });
    }
  }, [sessionId, tap]);
  // SC9.4 (R5_DESIGN_NOTE.md D7): "Build this with Ali" is the account. Signed in: the claim (links this visit, then the
  // AI project). Signed out: AiBlueprint opens the sign-up form (buildSignup). No visit: Exchange, as before (defensive:
  // without a visit the ask flow does not reach a library blueprint today).
  const signedIn = (): boolean => hasLiveParticipantSession() && !isReadOnlyParticipantSession();
  const buildWithAli = (fallback: () => void): void => {
    if (!sessionId) fallback();
    else if (signedIn()) navigate(`/portal/client/card/${encodeURIComponent(sessionId)}`);
  };
  const location = useLocation();
  const qrOpen = location.hash === '#qr';
  const qrFrom = useRef<{ y: number; el: HTMLElement | null } | null>(null);
  const openQr = (from: HTMLElement): void => {
    tap('qr_share_open');
    qrFrom.current = { y: window.scrollY, el: from };
    navigate({ search: location.search, hash: 'qr' });
    window.scrollTo(0, 0);
  };
  // Opened from the link: step back in history. Landed on /ali#qr directly: replace, so Back never leaves the card.
  const closeQr = useCallback(() => {
    if (location.key !== 'default') navigate(-1);
    else navigate({ search: location.search, hash: '' }, { replace: true });
  }, [location.key, location.search, navigate]);
  useEffect(() => {
    if (qrOpen || !qrFrom.current) return;
    const { y, el } = qrFrom.current;
    qrFrom.current = null;
    window.requestAnimationFrame(() => { window.scrollTo(0, y); el?.focus({ preventScroll: true }); });
  }, [qrOpen]);
  const toOthers = (): void => { tap('other_opportunities'); setStage('opportunities'); window.scrollTo(0, 0); };
  const openPack = (p: CardPackOption, from: HTMLElement): void => {
    tap('pack_option_open', p.slug);
    packFrom.current = { stage, y: window.scrollY, el: from };
    setOpenSlug(p.slug); setStage('pack');
    window.scrollTo(0, 0);
  };
  const closePack = (): void => {
    const { stage: to, y, el } = packFrom.current;
    tap('back'); setOpenSlug(null); setStage(to);
    window.requestAnimationFrame(() => { window.scrollTo(0, y); el?.focus({ preventScroll: true }); });
  };
  const packOptions = (level: 2 | 3) => (sessionId ? <PackOptions packs={packs} onOpen={openPack} level={level} /> : null);
  const aboutPick = (o: SelectedOpportunity, i: BlueprintInputs, ask: string): string => `${asked}\n\n${ask}: ${o.title} (${inputsLine(i, o.unit)})`;
  const saveFor = (sid: string, key: string) => async (i: BlueprintInputs, d: BlueprintDetails) => {
    const saved = await saveBlueprint(sid, key, i, d, newId());
    tap('blueprint_saved', key);
    return saved;
  };
  const crumb = (o: SelectedOpportunity): string => `${result?.profile.industry_name ?? 'Your business'} / ${o.title}`;

  const onTile = (key: OfferingKey, from: HTMLButtonElement): void => {
    tap('tile_open', key);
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
  const bp = picked?.opportunity ?? null;
  return (
    <CardTapContext.Provider value={tap}>
    <div className="ali-card">
      <header className="ac-bar">
        <a className="ac-logo" href={COMPANY_SITE} target="_blank" rel="noopener noreferrer" onClick={() => tap('website_open')}
          aria-label="Colaberry website (opens in a new tab)">
          <EnterpriseLockup tone="dark" />
        </a>
        <span className="ac-status"><i aria-hidden="true" />{card.status}</span>
      </header>
      {stage !== 'card' && (
        <div hidden={stage !== 'opportunities'} aria-hidden={sheet ? true : undefined}>
          <OpportunityList answer={asked} result={result} error={askError} onPick={(c) => { void onPick(c); }} onBack={back}
            onRetry={() => { void ask(asked); }} onSendInstead={() => toAli(asked)} leading={packOptions(3)} />
        </div>
      )}
      {stage === 'pack' && openSlug && sessionId && (
        <div aria-hidden={sheet ? true : undefined}>
          <CardPackDemo key={openSlug} slug={openSlug} code={code} cardSessionId={sessionId} onBack={closePack} />
        </div>
      )}
      {stage === 'blueprint' && picked && (
        <div aria-hidden={sheet ? true : undefined}>
          {bp ? (
            <AiBlueprint key={`${picked.card.tag}:${picked.card.key ?? picked.card.title}`} opportunity={bp} crumb={crumb(bp)}
              onSave={picked.card.key && sessionId ? saveFor(sessionId, picked.card.key) : undefined}
              signupSessionId={sessionId}
              onGetBlueprint={(i) => { tap('blueprint_get'); toAli(aboutPick(bp, i, 'Please send me my AI Blueprint for')); }}
              onBuild={(i) => { tap('build_with_ali'); buildWithAli(() => toAli(aboutPick(bp, i, 'I would like to build this with Ali'))); }}
              buildSignup={Boolean(sessionId) && !signedIn()}
              onOthers={toOthers} />
          ) : (
            <section className="ac-main" aria-label="Your AI Blueprint" aria-busy={!picked.error}>
              <button type="button" className="ac-back" onClick={toOthers}><i className="ri-arrow-left-line" aria-hidden="true" />Back</button>
              <p className="ac-crumb"><i className="ri-building-2-line" aria-hidden="true" />{picked.card.title}</p>
              {picked.error ? (
                <>
                  <p className="ac-error" role="alert">{picked.error}</p>
                  <button type="button" className="ac-btn" onClick={() => { void onPick(picked.card); }}>Try again</button>
                </>
              ) : <div className="ac-found"><h2>Building your blueprint</h2><p>Laying out who does what and what it gives back.</p></div>}
            </section>
          )}
        </div>
      )}
      {qrOpen && stage === 'card' && <QrShare name={id.name} onBack={closeQr} />}
      <main className="ac-main" hidden={stage !== 'card' || qrOpen} aria-hidden={sheet ? true : undefined}>
        <div className="ac-id">
          <div className="ac-portrait">{id.portrait_url ? <img src={id.portrait_url} alt={id.name} /> : <span aria-hidden="true">{id.initials}</span>}</div>
          <div>
            <h1>{id.name}</h1><p className="ac-role">{id.role}</p>
            <button type="button" className="ac-sharelink" onClick={(e) => openQr(e.currentTarget)}>
              <i className="ri-qr-code-line" aria-hidden="true" />Share my QR code
            </button>
          </div>
        </div>
        <p className="ac-pitch">{id.statement}</p>
        <div className="ac-acts">
          <a className="ac-btn" href={VCARD_HREF} onClick={() => tap('save_contact')}><i className="ri-contacts-book-line" aria-hidden="true" />Save</a>
          <a className="ac-btn" href={id.linkedin_url} target="_blank" rel="noopener noreferrer" onClick={() => tap('linkedin_open')}><i className="ri-linkedin-box-line" aria-hidden="true" />LinkedIn</a>
          <button type="button" className="ac-btn" onClick={(e) => { tap('exchange_open'); open('exchange', e.currentTarget); }}><i className="ri-arrow-left-right-line" aria-hidden="true" />Exchange</button>
        </div>
        <h2 className="ac-h">{card.tiles_heading}</h2>
        <OfferingTiles tiles={card.tiles} onSelect={onTile} />
        <p className="ac-fine ac-tapnotice">{TAP_NOTICE}</p>
        {packOptions(2)}
        <BusinessQuestion question={card.question} value={answer} onChange={setAnswer} onSubmit={() => { void ask(answer.trim()); }}
          askRef={askRef} />
        <p className="ac-powered">{card.powered_by}</p>
      </main>
      {sheet && (
        <OfferingSheet sheet={sheet} card={card} interest={interest} sessionId={sessionId}
          message={interest === 'ai_for_business' ? message : ''} vcardHref={VCARD_HREF}
          onInquire={(i) => open('exchange', null, i)} onClose={close} />
      )}
    </div>
    </CardTapContext.Provider>
  );
}
