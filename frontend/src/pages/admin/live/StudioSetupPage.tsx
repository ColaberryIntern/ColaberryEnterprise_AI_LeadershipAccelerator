import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import api from '../../../utils/api';
import {
  getStudioConfig, patchStudioConfig, REFUSAL_COPY,
  type StudioConfig, type StudioRefusal, type BroadcastAccessMode,
} from '../../../services/studioSetupApi';
import './studioSetup.css';
import StaffPicker from './StaffPicker';
import StudioRail from './StudioRail';
import StudioTour, { hasSeenTour } from './StudioTour';
import { setupTourSteps } from './studioTourSteps';

/**
 * Studio setup (D4, P4-01) — everything about a Colaberry Live class that has to be decided
 * before it can air.
 *
 * Until this screen existed, the whole of broadcast configuration was one checkbox on the
 * Accelerator admin page. Three decisions the show depends on were implicit, impossible, or
 * taken by the class's title.
 *
 * ## This page renders OUTSIDE AdminLayout, and opens in its own browser tab
 *
 * It therefore starts with no in-app state whatsoever: no cached session, no props from a prior
 * screen, nothing. Every field comes from one GET keyed on the session id in the URL. That is why
 * there is no "did we already load this" path here, and why a cold render is a test in its own
 * right rather than an afterthought.
 *
 * It also means there is no in-app back. The tab closes.
 *
 * ## The decision with no undo
 *
 * Access mode is write-once. The schema says so, `uq_broadcast_source_ref` permits one occurrence
 * per session for all time, and `cancelled` is terminal. An operator who picks the wrong one
 * cannot fix it from any screen in this product; recovery needs database access. The
 * acknowledgement checkbox is the only protection they have, which is why it gates Create rather
 * than merely warning.
 */

/** The four summary items. Create is disabled until every one reads Done. */
interface SummaryItem { label: string; done: boolean; }

const ACCESS_MODES: Array<{ value: BroadcastAccessMode; note: string }> = [
  { value: 'free', note: 'Anyone admitted to the portal can watch the whole class.' },
  { value: 'paid', note: 'Only accounts entitled to this class can watch.' },
  { value: 'preview', note: 'Anyone can watch 15 minutes, then they are asked to enroll.' },
  { value: 'private', note: 'Invited accounts only. The class is not listed to anyone else.' },
];

export default function StudioSetupPage({ embedded = false }: { embedded?: boolean } = {}): React.ReactElement {
  const { sessionId } = useParams<{ sessionId: string }>();

  const [config, setConfig] = useState<StudioConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<StudioRefusal | null>(null);
  const [unreachable, setUnreachable] = useState(false);

  // Local edits. Kept separate from `config` so a refused save can re-render the server's truth
  // without silently discarding what the operator typed.
  /**
   * The tour opens itself the first time and never again.
   *
   * Somebody landing here for the first time does not know there is a tour to ask for; somebody
   * landing for the thirtieth time does not want one. The flag is read once at mount rather
   * than watched, so dismissing it cannot re-trigger the effect that opened it.
   */
  const [tourOpen, setTourOpen] = useState(() => !hasSeenTour());
  const [bridging, setBridging] = useState(false);
  const [bridgeFailed, setBridgeFailed] = useState(false);
  const [presenter, setPresenter] = useState('');
  const [producer, setProducer] = useState('');
  const [guestAccess, setGuestAccess] = useState<boolean | null>(null);
  const [accessMode, setAccessMode] = useState<BroadcastAccessMode | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [recordingConfirmed, setRecordingConfirmed] = useState(false);
  /**
   * Can this operator cross into a portal session at all?
   *
   * `Run this class` is not a navigation, it is a session exchange: the producer controls live
   * on `/portal/live/:id`, a PARTICIPANT surface, so the admin session has to be swapped for
   * the operator's own student portal session first. That exchange needs a staff portal account
   * linked to the admin login, and most admin logins do not have one. On production, 8 of 50 do.
   *
   * Until now an operator without one found out by pressing the button and reading "Could not
   * open the producer view", which names the symptom and not the cause, and leaves them with
   * nothing to act on. The server already answers the question on `/api/admin/me`.
   *
   * THREE STATES, NOT TWO. Null means the answer has not come back yet, or the call failed, and
   * is deliberately not folded into false: disabling the button on a slow or failed lookup would
   * block an operator whose bridge works perfectly. Unknown keeps the button live and leaves the
   * existing failure copy to cover it.
   */
  const [hasPortalAccount, setHasPortalAccount] = useState<boolean | null>(null);

  const adopt = useCallback((c: StudioConfig) => {
    setConfig(c);
    setPresenter(c.presenter_enrollment_id ?? '');
    setProducer(c.producer_enrollment_id ?? '');
    setGuestAccess(c.guest_access);
    setAccessMode(c.occurrence?.access_mode ?? null);
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    (async () => {
      try {
        const c = await getStudioConfig(sessionId);
        if (!cancelled) adopt(c);
      } catch (err: any) {
        if (cancelled) return;
        if (err?.response?.status === 404) setNotFound(true);
        else setUnreachable(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [sessionId, adopt]);

  /** Asked once, on its own, so a failure here cannot take the rest of the screen down with it. */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get<{ has_portal_account?: boolean }>('/api/admin/me');
        if (!cancelled) setHasPortalAccount(res.data?.has_portal_account === true);
      } catch {
        if (!cancelled) setHasPortalAccount(null);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const producerIsPresenter = Boolean(presenter && producer && presenter === producer);

  /**
   * Is there anything permanent left to acknowledge?
   *
   * `canSetAccessMode` is `occurrence === null` on the server. Once the broadcast exists the
   * choice is already made and already permanent, and the acknowledgement checkbox is not even
   * rendered any more.
   *
   * It used to gate the primary button regardless, which meant that on every class that HAD a
   * broadcast, "Save changes" was disabled for all time behind a To do item with no control
   * attached to it. The operator could see what was wrong and had no way to do it. Found on
   * production on 18 November 2026, on a class airing the next day.
   */
  const accessModeSettled = config !== null && !config.canSetAccessMode;

  const summary: SummaryItem[] = [
    { label: 'Producer is not the presenter', done: Boolean(presenter && producer) && !producerIsPresenter },
    { label: 'Audience chosen', done: guestAccess !== null },
    { label: 'Access mode chosen', done: accessMode !== null },
    accessModeSettled
      ? { label: 'Permanence settled when the broadcast was created', done: true }
      : { label: 'Permanence acknowledged', done: acknowledged },
  ];
  const canCreate = summary.every((s) => s.done) && !saving;

  /** False, not null: only a definite no disables the control. */
  const noPortalAccount = hasPortalAccount === false;

  /**
   * Cross from the admin session into this operator's own portal session, and land on the
   * producer page for THIS class.
   *
   * The same exchange `/admin/ai-training-enter` performs - it posts to the same route and
   * stores the token under the same key - with the one difference that matters here: it goes
   * to the class instead of to `/portal/today`.
   *
   * `window.location.replace` rather than a router navigate, deliberately. The portal reads its
   * token when the participant auth context initialises, so a client-side route change would
   * carry the admin app's already-mounted context across and the new token would not be picked
   * up until a reload. A full load is the simple, correct version of that.
   */
  async function runThisClass(): Promise<void> {
    setBridging(true);
    setBridgeFailed(false);
    try {
      const res = await api.post<{ portal_token?: string }>('/api/admin/portal/enter');
      const token = res.data?.portal_token;
      if (!token) throw new Error('no token');
      localStorage.setItem('participant_token', token);
      // The avatar is cached per session and belongs to whoever was signed in before.
      localStorage.removeItem('te_avatar');
      window.location.replace(`/portal/live/${sessionId}`);
    } catch {
      // Said out loud rather than swallowed: a button that looks like it did nothing is the
      // reason this screen needed a button in the first place.
      setBridgeFailed(true);
      setBridging(false);
    }
  }

  async function save(create: boolean) {
    if (!sessionId) return;
    setSaving(true);
    setRefusal(null);
    setUnreachable(false);
    try {
      const out = await patchStudioConfig(sessionId, {
        presenter_enrollment_id: presenter || null,
        producer_enrollment_id: producer || null,
        guest_access: guestAccess,
        ...(config?.canSetAccessMode && accessMode ? { access_mode: accessMode } : {}),
        ...(config?.occurrence ? { expected_version: config.occurrence.version } : {}),
        ...(create ? { create: true } : {}),
      });
      if (out.config) setConfig(out.config);
      if (!out.ok && out.refusal) setRefusal(out.refusal);
    } catch {
      // The form keeps its values. It never reports a success it did not get.
      setUnreachable(true);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="cls-root"><StudioRail /><div className="cls-shell">Loading the class.</div></div>;

  if (notFound) {
    return (
      <div className="cls-root">
        <StudioRail onTour={() => setTourOpen(true)} />
        <div className="cls-shell">
          <h1 className="cls-title">That class could not be found</h1>
          <p className="cls-sub">
            The link may be out of date, or the class may have been deleted. Check the address, or
            open Studio setup again from the admin menu.
          </p>
        </div>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="cls-root">
        <StudioRail />
        <div className="cls-shell">
          <h1 className="cls-title">Studio setup is unavailable</h1>
          <p className="cls-sub">The class could not be loaded. Reload the page to try again.</p>
        </div>
      </div>
    );
  }

  const { session, occurrence, canSetAccessMode } = config;

  const content = (
    <>
        <header className="cls-head">
          <h1 className="cls-title">Studio setup</h1>
          <p className="cls-sub">
            {session.title}
            {session.session_date ? ` on ${session.session_date}` : ''}
            {session.start_time ? ` at ${session.start_time}` : ''}
          </p>
        </header>

        <div className="cls-grid">
          <div>
            <section className="cls-card" data-tour="show">
              <h2 className="cls-card-title">The show</h2>
              <div className="cls-field">
                <label className="cls-label" htmlFor="cls-title-input">Title</label>
                <input id="cls-title-input" className="cls-input" value={session.title} disabled readOnly />
              </div>
              <p className="cls-sub">
                Series selection is not available yet, so this class is not part of a recurring
                show. Artwork is not available yet either.
              </p>
            </section>

            <section className="cls-card" data-tour="people">
              <h2 className="cls-card-title">People</h2>
              {/*
                * Both were text boxes asking for an enrollment id. Nobody knows their
                * colleagues' enrollment ids, so the screen was asking for something it already
                * knew how to look up.
                */}
              <StaffPicker
                id="presenter"
                label="Presenter"
                value={presenter}
                onChange={setPresenter}
              />
              <StaffPicker
                id="producer"
                label="Producer"
                value={producer}
                onChange={setProducer}
              />
              {producerIsPresenter && (
                <p className="cls-note cls-note-error" role="alert">
                  The producer has to be someone other than the presenter. Whoever is teaching
                  cannot also watch the stream health and run the show.
                </p>
              )}
            </section>

            <section className="cls-card" data-tour="audience">
              <h2 className="cls-card-title">Audience</h2>
              <div className="cls-options">
                <button
                  type="button" className="cls-option" aria-pressed={guestAccess === false}
                  onClick={() => setGuestAccess(false)}
                >
                  <span className="cls-option-name">Cohort only</span>
                  <span className="cls-option-note">
                    Signed-in cohort members. Anyone else who scans the code is asked to sign in.
                  </span>
                </button>
                <button
                  type="button" className="cls-option" data-testid="cls-aud-guests" aria-pressed={guestAccess === true}
                  onClick={() => setGuestAccess(true)}
                >
                  <span className="cls-option-name">Cohort and guests</span>
                  <span className="cls-option-note">
                    Anyone who scans can join as a guest. A guest can read the question and vote,
                    and nothing else.
                  </span>
                </button>
              </div>
              <p className="cls-sub">
                This replaces the old rule, where a class accepted guests only if its title
                contained the words open house. The title no longer decides who may watch.
              </p>
            </section>

            <section className="cls-card" data-tour="access">
              <h2 className="cls-card-title">Access mode</h2>
              <div className="cls-options">
                {ACCESS_MODES.map((m) => (
                  <button
                    key={m.value} type="button" className="cls-option"
                    aria-pressed={accessMode === m.value} data-testid={`cls-mode-${m.value}`}
                    disabled={!canSetAccessMode}
                    onClick={() => setAccessMode(m.value)}
                  >
                    <span className="cls-option-name">{m.value}</span>
                    <span className="cls-option-note">{m.note}</span>
                  </button>
                ))}
              </div>
              {canSetAccessMode ? (
                <>
                  <p className="cls-note cls-note-warn">
                    Who can watch is set once, when the broadcast is created, and cannot be changed
                    from any screen afterwards. Changing it later means deleting the broadcast and
                    creating it again, which needs someone with database access.
                  </p>
                  {accessMode && (
                    <p className="cls-sub">
                      Remote viewers:
                      {' '}
                      {ACCESS_MODES.find((m) => m.value === accessMode)?.note}
                    </p>
                  )}
                  <label className="cls-check" htmlFor="cls-ack">
                    <input
                      id="cls-ack" type="checkbox" checked={acknowledged}
                      onChange={(e) => setAcknowledged(e.target.checked)}
                    />
                    <span>I have checked the access mode. I understand it is permanent.</span>
                  </label>
                </>
              ) : (
                <p className="cls-note">
                  This broadcast already exists, so who can watch is fixed at
                  {' '}
                  <strong>{occurrence?.access_mode}</strong>
                  {' '}
                  and cannot be changed here.
                </p>
              )}
            </section>

            <section className="cls-card" data-tour="recording">
              <h2 className="cls-card-title">Recording</h2>
              <label className="cls-check" htmlFor="cls-rec">
                <input
                  id="cls-rec" type="checkbox" checked={recordingConfirmed}
                  onChange={(e) => setRecordingConfirmed(e.target.checked)}
                />
                <span>
                  Zoom cloud recording with transcription is switched on for this class.
                </span>
              </label>
              <p className="cls-sub">
                This is a Zoom setting, outside this product. A local-only recording produces no
                transcript, and the transcript has to be switched on before the class rather than
                after.
              </p>
              <p className="cls-note cls-note-warn">
                A class with no broadcast leaves every phone in the room on
                {' '}
                &quot;this class has not started yet&quot; for the whole session. The follow-along
                screen reads the broadcast state, so recording the class without airing it means
                the room gets no poll and no follow-along.
              </p>
            </section>
          </div>

          <aside className="cls-card cls-summary" data-tour="summary">
            <h2 className="cls-card-title">Before you create</h2>
            {summary.map((item) => (
              <div className="cls-sum-item" data-testid="cls-sum" key={item.label}>
                <span className={`cls-sum-state ${item.done ? 'cls-sum-done' : 'cls-sum-todo'}`}>
                  {item.done ? 'Done' : 'To do'}
                </span>
                <span>{item.label}</span>
              </div>
            ))}

            {refusal && (
              <p className="cls-note cls-note-error" role="alert">{REFUSAL_COPY[refusal]}</p>
            )}
            {unreachable && (
              <p className="cls-note cls-note-error" role="alert">
                That did not save. Your answers are still here. Check your connection and try
                again.
              </p>
            )}

            <button
              type="button" className="cls-btn cls-btn-primary" data-testid="cls-create"
              disabled={!canCreate} onClick={() => save(true)}
            >
              {occurrence ? 'Save changes' : 'Create broadcast'}
            </button>
            <button
              type="button" className="cls-btn cls-btn-ghost" data-testid="cls-save" style={{ marginTop: 10, width: '100%' }}
              disabled={saving} onClick={() => save(false)}
            >
              Save without creating
            </button>

            {/*
              * RUN THIS CLASS — the step that was missing entirely.
              *
              * The producer controls live on `/portal/live/:id`, which is a PARTICIPANT surface.
              * Setting a class up happens in admin. Those are two different sessions, so an
              * operator who had just created a broadcast and opened its page got the public
              * viewer card - "This class has not started yet" - with no hint that they were
              * simply in the wrong session. The strip self-hides for anyone the server does not
              * call a producer, and someone with no portal token at all is exactly that.
              *
              * The bridge already existed at `/admin/ai-training-enter`, behind a menu entry
              * called "AI Training", and it lands on `/portal/today`. Finding it meant knowing
              * it was there, and following it still did not get you to your class.
              *
              * This does the same exchange and then goes where you were already going.
              */}
            {occurrence && (
              <button
                type="button"
                className="cls-btn cls-btn-ghost"
                style={{ marginTop: 10, width: '100%' }}
                data-testid="cls-run"
                disabled={bridging || noPortalAccount}
                onClick={() => { void runThisClass(); }}
              >
                {bridging ? 'Opening the producer view...' : 'Run this class'}
              </button>
            )}
            {occurrence && noPortalAccount && (
              /*
               * Said BEFORE the click, not after it.
               *
               * This is the one failure on this screen that the operator cannot fix by trying
               * again, because nothing about the class is wrong: the account they are signed in
               * as simply has no portal side to cross into. The sentence therefore has to name
               * the account rather than the class.
               */
              <p className="cls-note cls-note-warn" data-testid="cls-run-no-portal">
                The producer controls live in your own student portal account, and this admin
                login is not linked to one, so there is nothing to cross into. Sign in with the
                admin account that has a portal account, then open this page again.
              </p>
            )}
            {bridgeFailed && (
              <p className="cls-note cls-note-error" role="alert" data-testid="cls-run-failed">
                Could not open the producer view. Your setup is saved; try again, or open the
                portal from the admin menu first.
              </p>
            )}

            {occurrence && occurrence.provider_session_id === null && (
              <p className="cls-note cls-note-warn">
                This broadcast has no live input, so it is correctly timed and will not play.
                It needs a provider binding before the class airs.
              </p>
            )}
          </aside>
        </div>
    </>
  );

  // WL4.3: inside the class workspace this form is the Setup tab, so the workspace owns the page frame.
  if (embedded) return <div className="cls-embedded">{content}</div>;
  return (
    <div className="cls-root">
      <StudioRail onTour={() => setTourOpen(true)} />
      <StudioTour
        open={tourOpen}
        steps={setupTourSteps()}
        onClose={() => setTourOpen(false)}
      />
      <div className="cls-shell">{content}</div>
    </div>
  );
}

