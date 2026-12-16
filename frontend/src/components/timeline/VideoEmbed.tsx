import React, { useEffect, useRef, useState } from 'react';
import { VideoSource, providerLabel, withAutoplay, isAudioUrl } from '../../utils/videoEmbed';
import { ytHandshake } from '../../utils/youtubeChannel';
import { getPodcastMuted, setPodcastMuted } from '../../utils/podcastMutePreference';
import { creditForTick } from './watchCredit';
import { retryDelayMs } from './watchRetry';
import { resumeTargetS, withStartAt } from './watchResume';

/**
 * VideoEmbed — plays a lesson video in-app from any supported link (YouTube,
 * Vimeo, Loom, Wistia, or a direct file), with no third-party player library.
 * Inline contexts show a poster + play button first; drawer contexts pass
 * `autoplay` (the click that OPENED the drawer is the play intent) so the video
 * starts right away. Direct-file videos report `onEnded` so the card can
 * auto-complete; iframe providers complete via an explicit action.
 *
 * Watch tracking (`onWatchBeat`): accumulates seconds ACTUALLY PLAYED (scrubbing
 * adds nothing — a playhead advance is credited only as far as the wall clock
 * backs it up, see watchCredit.ts) and flushes a beat roughly
 * every 15s of playback plus on pause/end/unmount. Sources: native `timeupdate`
 * for <video>/<audio>; the YouTube (`enablejsapi` postMessage `infoDelivery`)
 * and Vimeo (`timeupdate` postMessage) player channels for iframes; a
 * visibility-gated dwell timer for providers with no signal (Loom/Wistia).
 * When `onWatchBeat` is absent (admin previews) nothing is tracked.
 *
 * Two things never earn credit, whatever the provider (PF2.2, 16 Dec 2026). A HIDDEN TAB
 * earns nothing — M0, answered by Ali on 15 Dec 2026 — where before only the dwell path
 * checked, so a backgrounded YouTube tab passed a gate a backgrounded Loom tab did not. And
 * a MUTED SCROLL-BY PREVIEW (`mutedPreview`) saves nothing at all until the learner unmutes
 * it; a cross-origin iframe reports no unmute, so for those the whole mount stays silent.
 *
 * Exits (C119, 2026-11-10): closing the tab or app, switching away, or locking
 * the phone sends what is buffered right away, with `{ exiting: true }`, so
 * callers can send it as a keepalive request that survives the page going away.
 * React cleanup never runs on unload, so before this, a learner who left
 * without pausing lost up to 15 seconds of watch time, and one who left in the
 * first 15 seconds was not recorded at all. A pause that arrives after the page
 * is already hidden is an exit too.
 */

export interface WatchBeatPayload {
  delta_s: number;
  position_s?: number | null;
  duration_s?: number | null;
  provider?: string | null;
}

/** Passed as onWatchBeat's second argument only on an exit beat. */
export interface WatchBeatMeta {
  exiting: true;
}

/** True when the page is hidden (tab closed or switched, app backgrounded, phone locked). */
const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

interface Props {
  source: VideoSource | null;
  title?: string;
  poster?: string | null;
  onEnded?: () => void;
  /** A corner ribbon label drawn over the poster (e.g. "Testimonial") so the card
   *  type is always visible on the thumbnail. */
  badge?: string | null;
  /** Start playing immediately (no poster click) — used when the user's click
   *  already expressed play intent (opening a video card's drawer). */
  autoplay?: boolean;
  /** Live watch-progress reporter. Returning a promise is optional; if one is returned and it
   *  REJECTS, the buffered seconds are re-credited instead of being silently destroyed. A
   *  caller that returns void keeps the old fire-and-forget behavior. */
  onWatchBeat?: (beat: WatchBeatPayload, meta?: WatchBeatMeta) => void | Promise<unknown>;
  /** Duration fallback in seconds (e.g. card.estimated_time * 60) for providers
   *  that never report one — powers the dwell fallback's percentage. */
  fallbackDurationS?: number | null;
  /** Where this student left off, in seconds: the playhead the server has been
   *  storing on every beat since the watch gate shipped. Absent or null starts
   *  at the beginning, which is what every caller did before 2026-11-25. */
  resumeAtS?: number | null;
  /** The clip's length as the SERVER knows it. Only used to decide whether a
   *  resume is wanted at all (see watchResume.ts) when the player reports no
   *  duration of its own, which is every cross-origin iframe. */
  resumeDurationS?: number | null;
  /** PF2.2: this player is a MUTED SCROLL-BY PREVIEW the learner never started — the tile
   *  began playing because the card came into the viewport. Watch progress is not saved
   *  while that is true, however long it plays: crediting a video nobody asked for is the
   *  same credibility failure as crediting two players at once. The learner leaves the
   *  preview state by unmuting (a direct-file player reports `volumechange`); a
   *  cross-origin iframe publishes no mute signal, so for those the suppression lasts as
   *  long as this mount does, and the route to credit is the drawer or the workspace,
   *  neither of which passes this prop. The caller decides — nothing here guesses from
   *  `autoplay`, which the DRAWER also passes (the click that opened it IS play intent). */
  mutedPreview?: boolean;
}

const PlayIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg>
);

const FLUSH_AFTER_S = 15;          // flush a beat after this much new play time
// Ceiling on seconds re-credited after failed sends. Past this the backlog is a broken server,
// not a learner's watch time, and replaying it as one beat would be a lie about what was watched.
const MAX_REBUFFERED_S = 600;

const addParam = (u: string, p: string) => u + (u.includes('?') ? '&' : '?') + p;

const VideoEmbed: React.FC<Props> = ({ source, title, poster, onEnded, badge, autoplay, onWatchBeat, fallbackDurationS, resumeAtS, resumeDurationS, mutedPreview }) => {
  const [playing, setPlaying] = useState(!!autoplay);
  // PF2.2: true while this mount is still the muted preview nobody asked for. It starts as the
  // caller's verdict and is cleared the moment the learner unmutes, which is the one signal that
  // says they chose to watch. It never turns back on for this mount: re-muting a video you were
  // already watching is not the same thing as never having started it.
  const [silentPreview, setSilentPreview] = useState(!!mutedPreview);
  useEffect(() => { if (!mutedPreview) setSilentPreview(false); }, [mutedPreview]);

  // --- watch accumulation (refs so handlers/effects never go stale) ---
  const bufRef = useRef({ delta: 0, position: 0, duration: 0 });
  const lastPosRef = useRef<number | null>(null);
  // When the previous playhead sample arrived, so a gap can be measured against the clock.
  const lastTickAtRef = useRef<number | null>(null);
  // PF2.2: ONE chokepoint for "may this mount save at all". A suppressed preview is made
  // indistinguishable from a caller that passed no `onWatchBeat` — which is the lever this
  // component already had (admin previews track nothing), so the tracking effects tear down,
  // `flush` returns early on an absent callback, and no partial path can leak a beat. Gating
  // only the senders would leave three places to keep in agreement instead of one.
  const beatsOn = !!onWatchBeat && !silentPreview;
  const beatRef = useRef<Props['onWatchBeat']>(onWatchBeat);
  beatRef.current = beatsOn ? onWatchBeat : undefined;
  // Whether tracking is on at all. Stable across the parent's re-renders, unlike the callback.
  const hasBeat = beatsOn;
  const fallbackRef = useRef<number>(0);
  fallbackRef.current = Math.max(0, Number(fallbackDurationS) || 0);

  // --- resume: start where this student left off ---
  // The server has stored a furthest playhead on every beat since the watch gate
  // shipped, and until now nothing read it back, so every reopen started at zero.
  // A 20-minute class abandoned at minute 18 meant scrubbing back by hand, and
  // the usual outcome is replaying the opening, which the coverage gate does not
  // credit twice. See watchResume.ts for when a resume is NOT wanted.
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  // One seek per mounted player. A student who scrubs somewhere else must not be
  // dragged back to the stored position by a later render.
  const seekedRef = useRef(false);
  // An iframe takes its start point in the URL, so it is frozen on the first
  // usable value: a verdict that lands a moment after the player mounted still
  // applies, and nothing after that can reload the player underneath them.
  const [iframeStartAtS, setIframeStartAtS] = useState<number | null>(null);
  const iframeStartFrozenRef = useRef(false);

  /** Seek a <video>/<audio> element to the stored position, at most once. */
  const applyResume = (el: HTMLMediaElement | null) => {
    if (!el || seekedRef.current) return;
    // Nothing is seekable before metadata arrives - assigning currentTime then
    // is either dropped or an InvalidStateError, depending on the browser. The
    // element's `loadedmetadata` handler calls straight back here, which is the
    // moment this becomes possible, so there is nothing to wait for elsewhere.
    if (el.readyState < 1) return;
    // The element's own duration is the honest one now that metadata has loaded;
    // fall back to the server's only if it still reports none.
    const playerDuration = Number(el.duration);
    const target = resumeTargetS(resumeAtS, Number.isFinite(playerDuration) && playerDuration > 0 ? playerDuration : resumeDurationS);
    if (target == null) return;
    seekedRef.current = true;
    // A player that refuses the seek (no range support yet) keeps its own start
    // rather than throwing out of a render.
    try { el.currentTime = target; } catch { /* keep the player's own start */ }
  };

  useEffect(() => {
    applyResume(mediaRef.current);
    if (iframeStartFrozenRef.current) return;
    const target = resumeTargetS(resumeAtS, resumeDurationS);
    if (target == null) return;
    iframeStartFrozenRef.current = true;
    setIframeStartAtS(target);
  // Deliberately not exhaustive, and carrying no lint-suppression comment, for
  // the same reason as the tracking effect below: this project ships no ESLint
  // config, so a directive naming react-hooks is a hard error in the Frontend
  // build gate. `applyResume` is re-created every render and reads live props.
  }, [resumeAtS, resumeDurationS, playing]);

  // The provider label of the last tick, so an exit beat is labeled like the beats before it.
  const lastProviderRef = useRef<string>('file');

  // Back-off after a failed send. Re-crediting a rejected beat (below) restores the buffer to at
  // least FLUSH_AFTER_S, which is the very condition that triggers a flush -- and the next playhead
  // sample lands about 0.3s later. Without a wait, one failure turns into roughly three requests a
  // second until the limiter's window clears, which is what Swati Raman measured in production on
  // 20 Nov 2026. `retryAt` is the earliest clock time the next send may go out; `failures` counts
  // consecutive failures so the wait grows while the server stays unhappy. See watchRetry.ts.
  const retryAtRef = useRef<number>(0);
  const failuresRef = useRef<number>(0);

  const flushRef = useRef<(provider: string, exiting?: boolean) => void>(() => {});
  flushRef.current = (provider: string, exiting = false) => {
    const b = bufRef.current;
    if (!beatRef.current || b.delta <= 0) return;
    // Still inside the back-off from an earlier failure: keep buffering rather than sending. The
    // seconds are not lost -- they stay in the buffer and go out as one larger beat once the wait
    // is over, which the server's per-beat ceiling is sized to accept. An EXIT beat ignores the
    // wait: the page is going away, so there is no later attempt to protect and a dropped beat
    // here is watch time destroyed. Checked BEFORE the buffer is cleared, or the wait would eat
    // exactly the seconds it exists to preserve.
    if (!exiting && retryAtRef.current > 0 && Date.now() < retryAtRef.current) return;
    // The buffer is cleared BEFORE the send, so a slow network cannot double-count these seconds
    // into the next beat. The cost is that a FAILED send used to destroy them permanently -- the
    // caller swallowed the rejection and nobody put the time back. If the callback hands back a
    // promise, a rejection now re-credits the delta so the next beat carries it. (19 Nov 2026)
    bufRef.current = { delta: 0, position: b.position, duration: b.duration };
    const beat: WatchBeatPayload = {
      delta_s: Math.round(b.delta * 10) / 10,
      position_s: Math.round(b.position),
      duration_s: Math.round(b.duration || fallbackRef.current || 0),
      provider,
    };
    // One argument on an ordinary beat, so existing callers and tests see exactly what they always did.
    const sent = (exiting || pageHidden())
      ? beatRef.current(beat, { exiting: true })
      : beatRef.current(beat);

    // A caller that returns nothing behaves exactly as before.
    if (sent && typeof (sent as Promise<unknown>).then === 'function') {
      (sent as Promise<unknown>).then(
        () => {
          // The server is taking beats again, so stop waiting and forget the failure history.
          // Clearing this on success is what keeps one bad minute from slowing the rest of a
          // lesson: the wait only grows while failures are CONSECUTIVE.
          failuresRef.current = 0;
          retryAtRef.current = 0;
        },
        (err: unknown) => {
          // Re-credit, bounded: a server that is down for an hour must not grow an unbounded
          // buffer that is then posted as one implausible beat.
          bufRef.current.delta = Math.min(bufRef.current.delta + b.delta, MAX_REBUFFERED_S);
          failuresRef.current += 1;
          // A 429 from the participant limiter carries RateLimit-Reset, so this usually waits
          // exactly as long as the server asked rather than guessing.
          retryAtRef.current = Date.now() + retryDelayMs(err, failuresRef.current);
        },
      );
    }
  };

  /** Fold one playhead tick into the buffer (media elements + iframe messages). */
  const tick = (pos: number, dur: number | null, provider: string, isPlaying = true) => {
    lastProviderRef.current = provider;
    const last = lastPosRef.current;
    const lastAt = lastTickAtRef.current;
    const nowMs = Date.now();
    lastPosRef.current = pos;
    lastTickAtRef.current = nowMs;
    // M0, answered by Ali on 15 Dec 2026: a HIDDEN TAB EARNS NOTHING toward the 75% watch
    // gate, sound on or not, and every provider agrees. Before this, the two providers with a
    // player channel (YouTube and Vimeo) kept crediting a backgrounded tab from their own
    // `currentTime` reports while the dwell path used by Loom and Wistia had gated on
    // `document.hidden` since it was written — so the same hidden tab earned a pass on one
    // video and nothing on another. The playhead and duration below are still recorded while
    // hidden, because those are where the learner IS, not what they have earned; only the
    // credit stops. Both refs keep advancing too, so returning to the tab credits the gap
    // since the last sample rather than backfilling the whole absence.
    // `beatsOn` belongs here as well as at the senders, and not only for tidiness: the file and
    // player-channel paths keep calling this while a preview is suppressed, so a buffer that
    // grew in silence would be sent as one large beat the moment the learner unmuted — paying
    // them for exactly the muted minutes this ticket exists to stop paying for. Nothing is
    // credited while suppressed, so the first beat after an unmute carries only what came after
    // it. The playhead and duration below still advance, because resuming where the video
    // actually is was never the thing in dispute.
    const creditable = isPlaying && !pageHidden() && beatsOn;
    if (last != null && creditable) {
      // Credit the playhead advance, capped by the wall-clock time that really
      // passed — so a visible but throttled tab still earns its minutes and a
      // scrub still earns nothing. See watchCredit.ts.
      bufRef.current.delta += creditForTick(pos - last, lastAt == null ? 0 : (nowMs - lastAt) / 1000);
    }
    bufRef.current.position = Math.max(bufRef.current.position, pos);
    if (dur && Number.isFinite(dur) && dur > 0) bufRef.current.duration = Math.max(bufRef.current.duration, dur);
    if (bufRef.current.delta >= FLUSH_AFTER_S) flushRef.current(provider);
  };

  const mediaTimeUpdate = (provider: string) => (e: React.SyntheticEvent<HTMLMediaElement>) => {
    const el = e.currentTarget;
    tick(el.currentTime, el.duration, provider);
  };
  const mediaEnded = (provider: string) => () => {
    // Mark the playhead at the end, flush what's buffered, then auto-complete.
    if (bufRef.current.duration > 0) bufRef.current.position = bufRef.current.duration;
    flushRef.current(provider);
    onEnded?.();
  };

  // Iframe tracking: YouTube/Vimeo postMessage channels; dwell timer otherwise.
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const provider = source?.provider;
  const kind = source?.kind;
  useEffect(() => {
    if (!playing || kind !== 'iframe' || !beatsOn) return undefined;

    if (provider === 'youtube' || provider === 'vimeo') {
      const yt = provider === 'youtube';
      const handshake = () => {
        const win = iframeRef.current?.contentWindow;
        if (!win) return;
        try {
          if (yt) win.postMessage(ytHandshake(), '*');
          else win.postMessage(JSON.stringify({ method: 'addEventListener', value: 'timeupdate' }), '*');
        } catch { /* frame not ready yet */ }
      };
      const hs = window.setInterval(handshake, 2500);
      handshake();
      const onMsg = (ev: MessageEvent) => {
        if (typeof ev.origin !== 'string' || !ev.origin.includes(yt ? 'youtube' : 'vimeo')) return;
        // ...AND only this component's own iframe. The origin check above passes for EVERY
        // YouTube/Vimeo player on the page, so when a card showed two players (the drawer opening
        // over the tile's preview) each tracker counted the other's playback as well as its own:
        // watch time credited at about 2x real play, and up to 3.5x once the two drifted apart.
        // Confirmed in production on 20 Nov 2026 by Swati Raman -- with one video visibly playing,
        // saves arrived in PAIRS a fraction of a second apart. `ev.source` is the window that
        // posted, so comparing it with our own contentWindow is what separates "my player" from
        // "a player". If the ref is not attached yet there is no own window to match against, and
        // a null-vs-undefined comparison would wave every message through, so that case drops the
        // message rather than trusting it. (20 Nov 2026)
        const own = iframeRef.current?.contentWindow;
        if (!own || ev.source !== own) return;
        let data: any = ev.data;
        if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return; } }
        if (!data || typeof data !== 'object') return;
        if (yt) {
          if (data.event !== 'infoDelivery' || !data.info) return;
          const info = data.info;
          if (typeof info.currentTime !== 'number') return;
          const isPlaying = typeof info.playerState === 'number' ? info.playerState === 1 : true;
          tick(info.currentTime, typeof info.duration === 'number' ? info.duration : null, 'youtube', isPlaying);
        } else {
          if (data.event === 'ready') { handshake(); return; }
          if (data.event !== 'timeupdate' && data.event !== 'playProgress') return;
          const d = data.data || {};
          if (typeof d.seconds !== 'number') return;
          tick(d.seconds, typeof d.duration === 'number' ? d.duration : null, 'vimeo');
        }
      };
      window.addEventListener('message', onMsg);
      const safety = window.setInterval(() => flushRef.current(provider), 20000);
      return () => {
        window.clearInterval(hs);
        window.clearInterval(safety);
        window.removeEventListener('message', onMsg);
        flushRef.current(provider);
      };
    }

    // Loom/Wistia/unknown iframes emit nothing — count visible dwell time against
    // the fallback duration so these players still gate fairly (never harder).
    const dwell = window.setInterval(() => {
      if (document.hidden) return;
      lastProviderRef.current = 'dwell';
      bufRef.current.delta += 5;
      bufRef.current.position += 5;
      if (!bufRef.current.duration && fallbackRef.current) bufRef.current.duration = fallbackRef.current;
      if (bufRef.current.delta >= FLUSH_AFTER_S) flushRef.current('dwell');
    }, 5000);
    return () => { window.clearInterval(dwell); flushRef.current('dwell'); };
  // `hasBeat`, NOT `onWatchBeat`. The callback's identity changes on every render of the parent
  // (TimelineCard passes an inline arrow), and listing it here tore this effect down and rebuilt
  // it that often -- re-running the provider handshake and, because the cleanup FLUSHES, emitting
  // a beat per render. `beatRef.current` is reassigned on every render anyway, so the effect
  // always calls the newest callback; the only thing it needs to react to is the callback
  // appearing or disappearing, which is a boolean. (19 Nov 2026)
  // Deliberately NOT exhaustive, and deliberately carrying no lint-suppression comment: this
  // project ships no ESLint config, so the react-hooks rules are unresolvable here and a
  // suppression directive naming one is a HARD ERROR under `CI=true` in the separate Frontend
  // build gate (which passes typecheck and unit tests first, so it fails on its own).
  }, [playing, kind, provider, hasBeat]);

  // C119: leaving the page sends the buffered watch time now, as an exit beat. `pagehide` covers a closed tab,
  // `visibilitychange` to hidden covers a backgrounded app or locked phone (where pagehide may never fire). When both
  // fire, the second finds an empty buffer and sends nothing.
  const tracking = playing && beatsOn;
  useEffect(() => {
    if (!tracking) return undefined;
    const exit = () => flushRef.current(lastProviderRef.current, true);
    const onVisibility = () => { if (pageHidden()) exit(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', exit);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', exit);
    };
  }, [tracking]);

  const ribbon = badge ? <span className="tlv-ribbon">{badge}</span> : null;

  if (!source) {
    return <div className="tlv-none">No video is attached to this card yet.</div>;
  }

  // Unknown / unsupported URL — offer to open it at the source.
  if (source.kind === 'link') {
    return (
      <div className="tlv-frame tlv-link">
        {ribbon}
        <div className="tlv-linkbody">
          <p>This video is hosted on {providerLabel(source.provider)}.</p>
          <a className="tl-btn primary sm" href={source.originalUrl} target="_blank" rel="noopener noreferrer">
            Watch on {providerLabel(source.provider)}
            <svg viewBox="0 0 24 24" fill="none" width="16" height="16"><path d="M7 17L17 7M9 7h8v8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </a>
        </div>
      </div>
    );
  }

  if (!playing) {
    return (
      <button type="button" className="tlv-frame tlv-poster" onClick={() => setPlaying(true)} aria-label={`Play ${title || 'video'}`}>
        {poster && <img className="tlv-posterimg" src={poster} alt="" loading="lazy" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />}
        <span className="tlv-postergrad" />
        {ribbon}
        <span className="tlv-bigplay"><PlayIcon /></span>
        {title && <span className="tlv-postertitle">{title}</span>}
      </button>
    );
  }

  if (source.kind === 'file') {
    // Audio-only episode (podcast .mp3) — keep the artwork as the backdrop with an
    // in-app audio player; `onEnded` still auto-completes like direct-file video.
    if (isAudioUrl(source.embedUrl)) {
      return (
        <div className="tlv-frame" style={{ position: 'relative' }}>
          {poster && <img className="tlv-posterimg" src={poster} alt="" loading="lazy" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />}
          <span className="tlv-postergrad" style={{ pointerEvents: 'none' }} />
          {ribbon}
          {/* zIndex 2: the postergrad overlay is z-index:1 and would otherwise sit ON TOP
              of the (z-auto) player and swallow every click on the pause/play controls. */}
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '10px 12px', display: 'grid', gap: 6, zIndex: 2 }}>
            {title && <span className="tlv-postertitle" style={{ position: 'static' }}>{title}</span>}
            <audio
              ref={(el) => { mediaRef.current = el; }}
              style={{ width: '100%' }}
              src={source.embedUrl}
              controls
              autoPlay
              onLoadedMetadata={(e) => applyResume(e.currentTarget)}
              // Read fresh on every (re)mount — a new VideoEmbed instance mounts per
              // drawer-open / per scroll-triggered preview, so a stale useState here
              // would silently re-mute an episode the student already unmuted.
              muted={getPodcastMuted()}
              onVolumeChange={(e) => setPodcastMuted(e.currentTarget.muted)}
              onTimeUpdate={mediaTimeUpdate('audio')}
              onPause={() => flushRef.current('audio')}
              onEnded={mediaEnded('audio')}
            />
          </div>
        </div>
      );
    }
    return (
      <div className="tlv-frame">
        <video
          ref={(el) => { mediaRef.current = el; }}
          className="tlv-media"
          src={source.embedUrl}
          controls
          autoPlay
          muted={autoplay}
          playsInline
          // PF2.2: unmuting is the learner saying they chose to watch this, so it ends the
          // preview suppression and watch progress starts being saved from here. Only an
          // unmute counts — `volumechange` also fires for a volume slider and for re-muting,
          // and neither of those turns a preview into a lesson. The muted attribute above is
          // deliberately left alone: what the preview looks like and whether it autoplays are
          // out of this ticket's scope.
          onVolumeChange={(e) => { if (!e.currentTarget.muted) setSilentPreview(false); }}
          onLoadedMetadata={(e) => applyResume(e.currentTarget)}
          onTimeUpdate={mediaTimeUpdate('file')}
          onPause={() => flushRef.current('file')}
          onEnded={mediaEnded('file')}
        >
          <track kind="captions" />
        </video>
      </div>
    );
  }

  // iframe providers (youtube / vimeo / loom / wistia). YouTube gets the JS-API
  // origin param so its postMessage channel reports playback to this window.
  // YouTube and Vimeo take the start point in the URL (both are cross-origin
  // iframes, and the channel this app speaks to YouTube is receive-only); Loom
  // and Wistia publish no start parameter and are left alone.
  const iframeSrc = withStartAt(
    source.provider === 'youtube'
      ? addParam(withAutoplay(source, autoplay), `origin=${encodeURIComponent(window.location.origin)}`)
      : withAutoplay(source, autoplay),
    source.provider,
    iframeStartAtS,
  );
  return (
    <div className="tlv-frame">
      <iframe
        ref={iframeRef}
        className="tlv-media"
        src={iframeSrc}
        title={title || 'Lesson video'}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
      />
    </div>
  );
};

export default VideoEmbed;
