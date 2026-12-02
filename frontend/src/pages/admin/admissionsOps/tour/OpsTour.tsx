import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { screenHref } from '../screens';
import { TICKETS_URL, TOUR_STOPS, screenNumber, type TourStop, type TryStep } from './tourStops';
import { useTourRing } from './useTourRing';

/**
 * The guided tour (AO11.2). It lives in the workspace layout, above the screens, so it stays open while they change.
 *
 *   Opening it never moves the page, even when it picks up at a saved step: someone may be sharing their screen, and
 *   most screens can show real student records. Only Next, Back, Go and the open button move. Choosing from the
 *   list alone does not: arrow keys change a closed list, which would open every screen on the way.
 *   Support is never opened by Next, Back or Go, because loading it can save student links. A button that says
 *   so opens it.
 *   It points and explains. It never clicks, types or sends anything on a screen, and makes no request of its own.
 *   The page stays usable: there is no overlay, and Escape closes the tour only while focus is in its card.
 *
 * If it fails: storage that throws or holds a bad step starts at the welcome; a target that is missing is said in
 * words instead of ringing empty space.
 */
export const TOUR_STORAGE_KEY = 'ops-tour-stop';

export function readSavedStop(): number {
  try {
    const i = TOUR_STOPS.findIndex((s) => s.id === window.localStorage.getItem(TOUR_STORAGE_KEY));
    return i < 0 ? 0 : i;
  } catch { return 0; /* storage is blocked: start at the welcome */ }
}
function saveStop(i: number): void {
  try { window.localStorage.setItem(TOUR_STORAGE_KEY, TOUR_STOPS[i].id); } catch { /* storage is blocked: the tour works, it just cannot resume */ }
}

const hrefFor = (s: TourStop): string | null => (s.screen ? screenHref(s.screen, s.ref) : null);
const samePath = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

function TryRow({ t, n, active, canShow, onShow }: { t: TryStep; n: number; active: boolean; canShow: boolean; onShow: () => void }): React.ReactElement {
  return (
    <li className="ops-tour-try">
      <span>
        <span className={`ops-tag ${t.kind === 'save' ? 'ops-tour-save' : 'ops-tour-look'}`}>{t.kind === 'save' ? 'Saves a record' : 'Look only'}</span>{' '}
        {t.text}
      </span>
      {canShow && (
        <button type="button" className="btn btn-sm btn-outline-secondary text-nowrap" aria-pressed={active} onClick={onShow}
          aria-label={`Show me step ${n}`} data-testid={`tour-show-${n}`}>Show me</button>
      )}
    </li>
  );
}

function TourCard({ i, onMove, onClose }: { i: number; onMove: (next: number) => void; onClose: () => void }): React.ReactElement {
  const stop = TOUR_STOPS[i];
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [tryIndex, setTryIndex] = useState(0);
  const [shows, setShows] = useState(0);
  const [small, setSmall] = useState(false);
  const [pick, setPick] = useState(i);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { setTryIndex(0); setSmall(false); setPick(i); title.current?.focus({ preventScroll: true }); }, [i]);

  const href = hrefFor(stop);
  const onScreen = !href || samePath(pathname, href);
  const targets = onScreen ? stop.tries[tryIndex]?.targets ?? null : stop.openWarning ? [`ops-section-${stop.screen}`] : null;
  const ring = useTourRing(targets, `${stop.id}:${pathname}:${tryIndex}:${shows}`);
  const num = screenNumber(i);
  const last = i === TOUR_STOPS.length - 1;

  return (
    <>
      {ring && <div aria-hidden="true" className="ops-tour-ring" style={ring} data-testid="tour-ring" />}
      <section role="dialog" aria-modal="false" aria-labelledby="ops-tour-title" className={`ops-tour-card${small ? ' ops-tour-card--small' : ''}`}
        data-testid="ops-tour" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <div className="d-flex align-items-center justify-content-between gap-2">
          <span className="ops-muted" data-testid="tour-progress">{num ? `Screen ${num.n} of ${num.of}` : last ? 'Last step' : 'Start here'}</span>
          <span className="d-flex gap-1">
            <button type="button" className="btn btn-sm btn-link" aria-expanded={!small} onClick={() => setSmall(!small)} data-testid="tour-minimize">{small ? 'Show steps' : 'Hide steps'}</button>
            <button type="button" className="btn btn-sm btn-link" onClick={onClose} data-testid="tour-close">Close tour</button>
          </span>
        </div>
        <progress className="ops-tour-progress" max={TOUR_STOPS.length} value={i + 1} aria-label="Tour progress" />
        <h2 id="ops-tour-title" className="h6 mb-1" ref={title} tabIndex={-1} data-testid="tour-title">{stop.title}</h2>
        {!small && (
          <div className="ops-tour-body">
            <p className="small mb-2">{stop.about}</p>
            {href && !onScreen && (
              <div className="ops-sample small" role="note" data-testid="tour-elsewhere">
                <p className="mb-2">{stop.openWarning ?? 'You are on a different screen. Some screens show real student records.'}</p>
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => navigate(href)} data-testid="tour-open">
                  {stop.openWarning ? `Open ${stop.title} anyway` : 'Back to this screen'}
                </button>
              </div>
            )}
            {stop.tries.length > 0 && (
              <ol className="ops-tour-tries small">
                {stop.tries.map((t, n) => (
                  <TryRow key={t.text} t={t} n={n + 1} active={n === tryIndex} canShow={onScreen} onShow={() => { setTryIndex(n); setShows((c) => c + 1); }} />
                ))}
              </ol>
            )}
            {onScreen && stop.tries.length > 0 && !ring && <p className="ops-muted mb-2" data-testid="tour-missing">This part is not on the screen right now. It may still be loading, or there may be nothing to show.</p>}
            {stop.expect && <p className="small mb-2"><strong>{num ? 'You should see: ' : last ? 'Then: ' : 'Before you start: '}</strong>{stop.expect}</p>}
            {stop.later && <p className="small mb-2"><strong>How an agent could help later: </strong>{stop.later}</p>}
            {last && <p className="small mb-2"><a href={TICKETS_URL} target="_blank" rel="noopener noreferrer" data-testid="tour-tickets">Open the Basecamp ticket list (new tab)</a></p>}
          </div>
        )}
        <div className="ops-tour-nav">
          <label className="flex-grow-1">
            <span className="visually-hidden">Choose a screen</span>
            <select className="form-select" value={pick} onChange={(e) => setPick(Number(e.target.value))} data-testid="tour-jump">
              {TOUR_STOPS.map((s, n) => { const m = screenNumber(n); return <option key={s.id} value={n}>{m ? `${m.n}. ${s.title}` : s.title}</option>; })}
            </select>
          </label>
          <button type="button" className="btn btn-outline-secondary" disabled={pick === i} onClick={() => onMove(pick)} data-testid="tour-go">Go</button>
        </div>
        <div className="ops-tour-nav">
          <button type="button" className="btn btn-outline-secondary" disabled={i === 0} onClick={() => onMove(i - 1)} data-testid="tour-back">Back</button>
          <button type="button" className="btn btn-dark" onClick={() => (last ? onClose() : onMove(i + 1))} data-testid="tour-next">{last ? 'Finish' : 'Next'}</button>
        </div>
      </section>
    </>
  );
}

/** The Take the tour button, and the card while it is open. `children` is whatever sits beside the button. */
export default function OpsTour({ children }: { children?: React.ReactNode }): React.ReactElement {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [at, setAt] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  const move = useCallback((next: number) => {
    const stop = TOUR_STOPS[next];
    if (!stop) return;
    setAt(next);
    saveStop(next);
    const href = hrefFor(stop);
    if (href && !stop.openWarning && !samePath(pathname, href)) navigate(href);
  }, [navigate, pathname]);

  const close = useCallback(() => {
    // Finishing starts the next tour from the welcome; closing part way keeps the place.
    if (at === TOUR_STOPS.length - 1) saveStop(0);
    setAt(null);
    button.current?.focus();
  }, [at]);

  return (
    <>
      <div className="d-flex flex-wrap align-items-center gap-2">
        {children}
        <button ref={button} type="button" className="btn btn-sm btn-dark ops-tour-start" aria-expanded={at !== null}
          onClick={() => { if (at === null) setAt(readSavedStop()); }} data-testid="tour-start">
          <i className="ri-compass-3-line me-1" aria-hidden="true" />Take the tour
        </button>
      </div>
      {at !== null && <TourCard i={at} onMove={move} onClose={close} />}
    </>
  );
}
