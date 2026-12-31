import React, { useEffect, useMemo, useState } from 'react';
import type { AnswerResponse } from '../../services/aliCardApi';
import {
  MAX_OWN_CHARS, basisLine, factsOf, formatThousands, highlightSegments, ownCard, prefersReducedMotion, understoodPhrases,
  withOwnFirst, type ViewCard,
} from '../../pages/ali/opportunityView';

/**
 * SC4.1: "Your opportunities" (06_EXPERIENCE_SPEC.md Screen 2). While the answer is read, the visitor's own sentence and
 * what is being read show instead of a spinner. Then the understood words light up, the facts appear one at a time,
 * and the three ranked cards follow. Reduced motion: everything appears at once, nothing animates.
 * "I have a different problem" puts the visitor's own problem first and keeps exactly three.
 */
export const READING_LINE = "Reading what you do, how big you are, where you work and what takes your team's time.";
export const FINE_LINE = 'Illustrative estimates of staff time recovered. Open any one to see and change the assumptions.';
export const FACT_MS = 260;
export const PAUSE_MS = 350;
export const CARD_MS = 170;

interface Props {
  answer: string;
  result: AnswerResponse | null;
  error: string | null;
  onPick: (card: ViewCard) => void;
  onBack: () => void;
  onRetry: () => void;
  onSendInstead: () => void;
  /** SP2.1: shown above the ranked opportunities once they are found (the gold-star Solution Packs). */
  leading?: React.ReactNode;
}

export default function OpportunityList({ answer, result, error, onPick, onBack, onRetry, onSendInstead, leading = null }: Props): React.ReactElement {
  const base = useMemo<ViewCard[]>(() => result?.opportunities ?? [], [result]);
  const facts = useMemo(() => (result ? factsOf(result.profile, base) : []), [result, base]);
  const [own, setOwn] = useState<ViewCard[]>([]);
  const [shown, setShown] = useState(0);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const total = facts.length + base.length;

  /** The whole reveal is scheduled once per answer; a new answer (or leaving) cancels what is still pending. */
  useEffect(() => {
    setOwn([]);
    if (!result || prefersReducedMotion()) { setShown(result ? total : 0); return undefined; }
    setShown(0);
    const timers: number[] = [];
    let at = 0;
    for (let i = 1; i <= total; i += 1) {
      at += i <= facts.length ? FACT_MS : i === facts.length + 1 ? PAUSE_MS : CARD_MS;
      timers.push(window.setTimeout(() => setShown(i), at));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [result, total, facts.length]);

  const cards = useMemo(() => own.reduce<ViewCard[]>((acc, o) => withOwnFirst(acc, o), base), [base, own]);
  const segments = result ? highlightSegments(answer, understoodPhrases(result.profile, cards)) : [{ text: answer, hit: false }];
  const found = result !== null && shown >= facts.length;
  const cardsShown = Math.max(0, shown - facts.length);

  const addOwn = (e: React.FormEvent): void => {
    e.preventDefault();
    const v = draft.trim();
    if (!v) return;
    setOwn((o) => [...o, ownCard(v)]);
    setDraft('');
    setAdding(false);
  };

  return (
    <section className="ac-main ac-opps-view" aria-label="Your opportunities" aria-busy={!result && !error}>
      <button type="button" className="ac-back" onClick={onBack}><i className="ri-arrow-left-line" aria-hidden="true" />Back</button>
      <blockquote className="ac-heard">
        {segments.map((s, i) => (s.hit ? <mark key={i}>{s.text}</mark> : <React.Fragment key={i}>{s.text}</React.Fragment>))}
      </blockquote>
      {error ? (
        <div className="ac-opps-error">
          <p className="ac-error" role="alert">{error}</p>
          <div className="ac-mine">
            <button type="button" className="ac-btn" onClick={onRetry}>Try again</button>
            <button type="button" className="ac-btn" onClick={onSendInstead}>Send it to Ali instead</button>
          </div>
        </div>
      ) : (
        <>
          <ul className="ac-facts" aria-label="What I understood">
            {facts.slice(0, shown).map((f) => <li key={`${f.icon}:${f.label}`} className="ac-fact"><i className={f.icon} aria-hidden="true" />{f.label}</li>)}
          </ul>
          {found && leading}
          <div className="ac-found" aria-live="polite">
            <h2>{found ? `I found ${cards.length} opportunities` : 'Reading your business'}</h2>
            <p>{found && result ? basisLine(result.profile, cards) : READING_LINE}</p>
          </div>
          {found && (
            <ol className="ac-opps">
              {cards.slice(0, own.length > 0 ? cards.length : cardsShown).map((c) => (
                <li key={`${c.tag}:${c.key ?? c.title}`}>
                  <button type="button" className="ac-opp" data-tag={c.tag} onClick={() => onPick(c)}>
                    <span className="ac-rk">{c.rank}</span>
                    <b>{c.title}</b>
                    <i className="ac-go ri-arrow-right-s-line" aria-hidden="true" />
                    <span className={`ac-why ac-why-${c.tag}`}>{c.tag_label}</span>
                    {c.blurb && <span className="ac-blurb">{c.blurb}</span>}
                    <span className="ac-val">
                      {c.range
                        ? <><strong>{formatThousands(c.range.low)} to {formatThousands(c.range.high)}</strong> of staff time a year</>
                        : 'Open it to set the numbers'}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          {found && (adding ? (
            <form className="ac-otherbox" onSubmit={addOwn}>
              <input aria-label="Describe your problem" placeholder="For example: invoices go out late" value={draft}
                maxLength={MAX_OWN_CHARS} onChange={(e) => setDraft(e.target.value)} autoFocus />
              <button type="submit" className="ac-btn">Add</button>
            </form>
          ) : (
            <button type="button" className="ac-btn" onClick={() => setAdding(true)}><i className="ri-add-line" aria-hidden="true" />I have a different problem</button>
          ))}
          {found && <p className="ac-fine">{FINE_LINE}</p>}
        </>
      )}
    </section>
  );
}
