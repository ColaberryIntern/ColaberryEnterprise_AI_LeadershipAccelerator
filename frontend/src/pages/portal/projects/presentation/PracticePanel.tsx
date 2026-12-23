import React, { useCallback, useEffect, useState } from 'react';
import GetReadyPanel from './GetReadyPanel';
import VisibilitySwitch from './VisibilitySwitch';
import TakeTypePicker from './TakeTypePicker';
import {
  fetchPracticeSession,
  startPractice,
  SlotUnavailableError,
  hasUsableRoom,
  type PracticeSession,
} from './presentationApi';
import { isPastRoom } from './practiceRoomExpiry';

/**
 * The Practice stage: reserve a room to rehearse in.
 *
 * ONE ZOOM HOST, SO ONE REHEARSAL AT A TIME. The server refuses an overlapping slot
 * with a Postgres exclusion constraint rather than a check-then-write, and the
 * refusal carries the next time that is genuinely free. That next time is shown as a
 * button, because telling a student "taken" and making them guess again is the worst
 * version of this screen.
 *
 * NO JOIN BUTTON YET, DELIBERATELY. Launching into the room needs the get-ready
 * screen — the audience and recording acknowledgement a student must see BEFORE they
 * are in a recorded call — and that is the next task. A join button here would either
 * skip that consent or do nothing, and both are worse than saying where it is.
 */

const CENTRAL = 'America/Chicago';
const DEFAULT_MINUTES = 30;

/** Every time this programme runs on is Central, so every time here is shown in it. */
function centralLabel(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CENTRAL, weekday: 'short', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(d);
}

/**
 * A `datetime-local` value is a wall clock with no zone. Parsing it with `new Date`
 * reads it in the BROWSER's zone, which is what the student meant, and
 * `toISOString()` then makes it a real instant. Sending the naive string instead is
 * the bug that put Zoom bookings five hours out.
 */
function localToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface PracticePanelProps {
  projectId: string;
  storyId: string;
  demo?: boolean;
}

type Load = 'loading' | 'ready' | 'error';

/**
 * What the attempt's recording state actually means, in words a student can act on.
 *
 * "processing" is NEVER rendered as a finished recording. A webhook receipt proves
 * an event arrived; it does not prove a playable file exists, and telling someone
 * their rehearsal is ready when it is still being assembled sends them to an empty
 * page and makes them distrust the next honest message.
 *
 * 'review' is deliberately not dressed up as an error. It means a human has to
 * decide which attempt the recording belongs to — usually because a cohort session
 * had overlapping slots — and nothing is lost while that happens.
 */
function recordingLine(state: string): { label: string; tone: 'ok' | 'wait' | 'idle'; detail: string } {
  switch (state) {
    case 'ready':
      return { label: 'Ready', tone: 'ok', detail: 'Your recording is available to watch back.' };
    case 'processing':
      return { label: 'Processing', tone: 'wait', detail: 'Zoom is still assembling the file. It is not watchable yet.' };
    case 'review':
      return { label: 'Being checked', tone: 'wait', detail: 'Someone is confirming which take this recording belongs to. Nothing is lost.' };
    case 'missing':
      return { label: 'Not found', tone: 'idle', detail: 'No recording arrived for this take. You can rehearse again, or ask staff to look.' };
    case 'failed':
      return { label: 'Failed', tone: 'idle', detail: 'The recording could not be collected. Staff can retry it for you.' };
    case 'superseded':
      return { label: 'Replaced', tone: 'idle', detail: 'A later take replaced this one.' };
    case 'expected':
    default:
      return { label: 'Expected', tone: 'idle', detail: 'Nothing has arrived yet. Recordings appear after the room closes.' };
  }
}

/** The reserved slot, once there is one. */
function BookedSlot(
  { session, projectId, storyId, demo, past, onRefresh }:
  {
    session: PracticeSession;
    /** RND-42: the room's time has passed; its takes stay, but there is no room to go into. */
    past?: boolean;
    projectId: string;
    storyId: string;
    demo?: boolean;
    /** Re-read the session, so a share request flips the label without a reload. */
    onRefresh: () => void;
  },
) {
  return (
    <>
    <div className="ps-card" data-testid="ps-practice-booked">
      <h3>Your practice room</h3>
      <dl className="ps-facts">
        <dt>Take</dt>
        <dd>#{session.attemptNo}</dd>
        <dt>When</dt>
        <dd>{centralLabel(session.startAt)}</dd>
        <dt>Room</dt>
        <dd>
          {session.meetingReady ? (
            <span className="ps-chip ps-chip--ok" data-testid="ps-practice-ready">Room ready</span>
          ) : (
            <span className="ps-chip ps-chip--wait" data-testid="ps-practice-pending">
              Still being created
            </span>
          )}
        </dd>
        <dt>Recording</dt>
        <dd>
          <span
            className={`ps-chip ps-chip--${recordingLine(session.recordingState).tone}`}
            data-testid="ps-practice-recording-state"
          >
            {recordingLine(session.recordingState).label}
          </span>
          <div className="ps-note ps-note--soft" data-testid="ps-practice-recording-detail">
            {recordingLine(session.recordingState).detail}
          </div>
        </dd>
      </dl>
      {!session.meetingReady && (
        <p className="ps-note ps-note--soft">
          The room is being created. This usually takes a few seconds — reload the page to check.
        </p>
      )}
      {/* THE PLAYER THE "available to watch back" LINE ALWAYS PROMISED.
          `playbackUrl` is SIGNED and comes from the server: a <video> element sends a
          plain GET with no Authorization header, so a bearer-protected path 401s every
          time — which is exactly what shipped on 2026-10-12 and what Ali hit. The URL
          carries its own short-lived authority instead.

          `preload="metadata"` so opening the page does not pull several megabytes
          before anyone presses play; the route honours Range requests, so seeking works.

          TAKES, NOT PARTS. Each row here is a separate rehearsal of the same task.
          `partNo` distinguishes the halves of ONE recording that Zoom split, which is a
          different thing — labelling two independent takes "Part 1 of 2" was wrong and
          is what the numbering below avoids. */}
      {/* WHAT THIS STEP IS, WHEN THERE IS NOTHING ON IT YET.
          With no takes, everything below collapses to a date field and a
          "Reserve this time" button — which is exactly the pre-Studio screen,
          and reads as one. Ali, 2026-10-24, looking at a task with no
          recordings: "Why does this old setup still exist. I don't see the
          checkbox with the 2 selections."
          Those controls are per TAKE. The honest fix is to say so, rather than
          to show an empty frame of them. */}
      {!demo && (session.recordings || []).filter((t) => t.playbackUrl).length === 0 && (
        <div className="ps-card" data-testid="ps-practice-no-takes" style={{ marginTop: 12 }}>
          <h4 style={{ margin: '0 0 4px' }}>No takes yet</h4>
          <p className="ps-note ps-note--soft" style={{ margin: 0 }}>
            Reserve a room below and record a run-through. Each take then appears here to
            watch back, with two choices on it: <strong>what kind of presentation it is</strong>,
            and <strong>who can see it</strong> — private to you, or shared with your cohort.
          </p>
        </div>
      )}
      {!demo && (session.recordings || []).filter((t) => t.playbackUrl).map((take, i, all) => (
        <div key={take.id} className="ps-card" data-testid={`ps-practice-player-${i + 1}`} style={{ marginTop: 12 }}>
          {/* SAID ON THE VIDEO ITSELF, not only in the notice before the room.
              A learner looking at a recording of their own face needs to know who
              else can see it at the moment they are looking at it — not to remember
              a sentence from a panel they passed through earlier.

              CONDITIONAL, BECAUSE "PRIVATE" STOPS BEING TRUE. Once this take is
              published in Step 5 the cohort can watch it, and a lock icon beside it
              would be the most misleading thing on the page — not a stale label but
              an active assurance of privacy that no longer holds. The flag comes from
              the server, where the showcase actually lives. */}
          {all.length > 1 && (
            <p className="ps-note ps-note--soft" style={{ margin: '0 0 6px' }}>
              Take {i + 1} of {all.length}
              {take.partNo > 1 ? ` · part ${take.partNo}, Zoom split this one` : ''}
            </p>
          )}
          {/* A POSTER HERE TOO, not only in the community feed.
              This is the page a learner actually reviews their takes on, and it
              showed black rectangles while the thumbnail route and the
              frame-scoring both already existed — built for the card and never
              wired to the page that needed it most. `preload="none"` once a
              poster exists: nothing about the video is needed to draw the list. */}
          <video
            controls
            poster={take.thumbnailUrl || undefined}
            preload={take.thumbnailUrl ? 'none' : 'metadata'}
            style={{ width: '100%', borderRadius: 8, background: '#000' }}
            src={take.playbackUrl}
          >
            {/* Shown only where the element is unsupported; same signed URL. */}
            <a href={take.playbackUrl}>Download this take</a>
          </video>

          {/* WHO CAN SEE THIS TAKE, on the take, as one control rather than a label
              here and a take-down on another tab. The switch is keyed per RECORDING,
              which is only honest because the showcase is too — keyed on the attempt,
              flipping one take would have flipped every take from the same room. */}
          {/* WHAT this is, above WHO can see it: a learner decides what a take is
              before deciding whether to show it to anybody. */}
          <TakeTypePicker
            projectId={projectId}
            storyId={storyId}
            recordingId={take.id}
            presentationType={take.presentationType ?? null}
            presentationTypeLabel={take.presentationTypeLabel ?? null}
            typeSource={take.typeSource ?? 'unset'}
            onChanged={onRefresh}
          />

          <VisibilitySwitch
            projectId={projectId}
            storyId={storyId}
            attemptId={session.attemptId}
            recordingId={take.id}
            showcaseId={take.showcaseId ?? null}
            shareState={take.shareState ?? 'private'}
            viewLabel={take.viewLabel ?? 'No views yet'}
            onChanged={onRefresh}
          />
        </div>
      ))}
    </div>
    {/* The get-ready step only appears once there is actually a room to go into.
        Offering it earlier would be a consent screen for a door that is not there. */}
    {session.meetingReady && !past && (
      <GetReadyPanel
        projectId={projectId}
        storyId={storyId}
        attemptId={session.attemptId}
        mode={session.mode}
        recordingPolicy={session.recordingPolicy}
        demo={demo}
      />
    )}
    </>
  );
}

export default function PracticePanel({ projectId, storyId, demo }: PracticePanelProps) {
  const [load, setLoad] = useState<Load>(demo ? 'ready' : 'loading');
  const [session, setSession] = useState<PracticeSession | null>(null);
  const [when, setWhen] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [nextFree, setNextFree] = useState<string | null>(null);

  useEffect(() => {
    if (demo) { setLoad('ready'); return; }
    let live = true;
    setLoad('loading');
    fetchPracticeSession(projectId, storyId)
      .then((s) => { if (live) { setSession(s); setLoad('ready'); } })
      .catch(() => { if (live) setLoad('error'); });
    return () => { live = false; };
  }, [projectId, storyId, demo]);

  /**
   * Re-read the session after asking to share, so the take's label changes to
   * "waiting for staff approval" there and then. Without it the button stays
   * offered and the learner cannot tell whether the request landed.
   */
  const refreshSession = useCallback(() => {
    fetchPracticeSession(projectId, storyId)
      .then((s) => setSession(s))
      .catch(() => { /* the request itself succeeded; a stale label is not worth an error */ });
  }, [projectId, storyId]);

  /** A take is on its way: Zoom has it, we do not have it yet. */
  const waitingForTake = session?.recordingState === 'expected'
    || session?.recordingState === 'processing';

  /**
   * WATCH FOR THE TAKE TO ARRIVE, because nothing else tells the learner.
   *
   * A recording lands 2-4 minutes after the meeting ENDS in the ordinary case
   * (measured on production: 1m54s, 2m38s, 3m41s, 3m59s), but two of six took 25
   * and 47 minutes — the variance is Zoom's processing, not ours. Until this, the
   * page never re-checked, so a student sat looking at "processing" while their
   * finished take existed on the server, and the only cure was knowing to reload.
   *
   * STOPS, rather than polling forever. It runs only while a recording is actually
   * expected, and gives up after WATCH_FOR so a forgotten tab does not quietly
   * request the same endpoint for the rest of the day. Giving up is safe: a reload
   * still shows the take, which is exactly the behaviour we had before.
   */
  useEffect(() => {
    if (demo || !waitingForTake) return;

    const EVERY = 20_000;
    const WATCH_FOR = 10 * 60_000;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt > WATCH_FOR) { clearInterval(timer); return; }
      refreshSession();
    }, EVERY);
    return () => clearInterval(timer);
    // DELIBERATELY NOT `session`. Each poll replaces the session object, which would
    // re-run this effect, clear the interval and reset `startedAt` — so the give-up
    // cap would never be reached and the tab would poll forever. Depending on the
    // boolean means the deps are unchanged while nothing has actually changed, and
    // the effect tears down exactly once: when the take arrives.
  }, [demo, waitingForTake, refreshSession]);

  const reserve = useCallback(async (isoStart: string) => {
    setBusy(true);
    setProblem(null);
    setNextFree(null);
    try {
      const end = new Date(new Date(isoStart).getTime() + DEFAULT_MINUTES * 60000).toISOString();
      setSession(await startPractice(projectId, storyId, { start_at: isoStart, end_at: end }));
    } catch (err: any) {
      if (err instanceof SlotUnavailableError) {
        setProblem(err.message);
        setNextFree(err.nextAvailable);
      } else {
        setProblem(err?.response?.data?.error || 'Could not reserve that time. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }, [projectId, storyId]);

  const submit = useCallback((e: React.FormEvent) => {
    e.preventDefault();
    const iso = localToIso(when);
    if (!iso) { setProblem('Pick a date and time first.'); return; }
    void reserve(iso);
  }, [when, reserve]);

  const takeNextFree = useCallback(() => {
    if (!nextFree) return;
    setWhen(isoToLocalInput(nextFree));
    void reserve(nextFree);
  }, [nextFree, reserve]);

  if (demo) {
    return (
      <div className="ps-pending" data-testid="ps-practice-demo">
        <strong>Practice rooms are part of the live programme.</strong>
        In the course you reserve a room here and rehearse against the clock.
      </div>
    );
  }

  if (load === 'loading') return <p className="ps-note ps-note--soft">Loading your practice room…</p>;
  if (load === 'error') {
    return <p className="ps-note" data-testid="ps-practice-error">Could not load your practice room. Reload to try again.</p>;
  }

  // A booking id on its own is not a room. When the room behind it has been deleted
  // or the booking cancelled, the server now reports no session at all — this is the
  // second line of defence, so a stale payload in an open tab still offers the form
  // instead of a room card with no time in it.
  //
  // RND-42: a room whose time has passed but that holds a take stays on screen, so the
  // take is never hidden, and the booking form sits under it. Booking again gives the
  // learner a fresh take; the old one keeps its room and recording as history.
  if (hasUsableRoom(session)) {
    const past = isPastRoom(session);
    const slot = (
      <BookedSlot
        session={session}
        projectId={projectId}
        storyId={storyId}
        demo={demo}
        past={past}
        onRefresh={refreshSession}
      />
    );
    if (!past) return slot;
    return <>{slot}{renderForm(true)}</>;
  }

  return renderForm(false);

  function renderForm(again: boolean) {
    return (
      <form className="ps-card" onSubmit={submit} data-testid="ps-practice-form">
        <h3>{again ? 'Reserve a new practice room' : 'Reserve a practice room'}</h3>
        {again && (
          <p className="ps-note ps-note--soft" data-testid="ps-practice-again">
            That room's time has passed. Your takes stay above. Pick a new time to practice again.
          </p>
        )}
        <label className="ps-label" htmlFor="ps-practice-when">
          When do you want to rehearse? ({DEFAULT_MINUTES} minutes, shown back to you in Central)
        </label>
        <input
          id="ps-practice-when"
          className="ps-input"
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          data-testid="ps-practice-when"
        />
        {when && (
          <p className="ps-note ps-note--soft" data-testid="ps-practice-echo">
            That is {centralLabel(localToIso(when))}.
          </p>
        )}

        {problem && (
          <p className="ps-note" data-testid="ps-practice-problem" role="status">{problem}</p>
        )}

        <div className="ps-acts">
          <button className="ps-btn" type="submit" disabled={busy} data-testid="ps-practice-submit">
            {busy ? 'Reserving…' : 'Reserve this time'}
          </button>
          {/* Offered only when the server actually told us a free time. Inventing one
              would send the student straight back into the same refusal. */}
          {nextFree && (
            <button
              className="ps-btn ps-btn--soft"
              type="button"
              onClick={takeNextFree}
              disabled={busy}
              data-testid="ps-practice-next-free"
            >
              Take {centralLabel(nextFree)} instead
            </button>
          )}
        </div>
      </form>
    );
  }
}
