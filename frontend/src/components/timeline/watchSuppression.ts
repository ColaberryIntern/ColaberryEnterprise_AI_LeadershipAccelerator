import { useEffect, useState } from 'react';

/**
 * watchSuppression — the two kinds of playback that earn no watch credit, and why.
 *
 * It sits beside watchCredit / watchResume / watchRetry for the same reason those exist: the
 * reasoning is longer than the code, and VideoEmbed is a player, not an essay about one.
 *
 * 1. A MUTED SCROLL-BY PREVIEW (`mutedPreview`). A media tile starts playing because the card
 *    came into the viewport, not because the learner asked for it. Crediting that toward the 75%
 *    watch gate is the same credibility failure as crediting two players at once: the gate stops
 *    measuring watching and starts measuring scrolling. The learner leaves the preview state by
 *    UNMUTING, which is the one signal that says they chose to watch — and only a same-origin
 *    media element reports it, so a cross-origin iframe stays suppressed for the whole mount and
 *    the route to credit is the drawer or the workspace, neither of which marks a preview.
 *    `autoplay` cannot be the test: the DRAWER passes it too, because the click that opened the
 *    drawer IS play intent.
 *
 * 2. A HIDDEN TAB (M0, answered by Ali on 15 Dec 2026: answer A). A video playing in a hidden tab
 *    with the sound on does not count, and every provider agrees. Before this, the dwell path used
 *    by Loom and Wistia had gated on `document.hidden` since it was written while the player
 *    channels used by YouTube and Vimeo kept crediting a backgrounded tab from the player's own
 *    clock, so the same hidden tab passed a gate on one video and earned nothing on another.
 *
 * Gating the credit is not enough on its own for a hidden tab, which is why VideoEmbed also
 * FORGETS ITS LAST SAMPLE when visibility returns. A frozen background frame sends nothing at
 * all, so the first sample after the learner comes back arrives with a playhead minutes ahead
 * AND a wall clock minutes behind it — and the clock cap in watchCredit, the thing that normally
 * stops a jump being paid, waves the whole absence through as if it had been watched. Forgetting
 * the sample makes that first tick credit nothing and the one after it credit only real playback.
 * A tab with sound on is exempt from timer throttling and usually keeps sampling, so this is the
 * muted-and-backgrounded case, which is precisely the one M0 is about.
 *
 * Forgetting also has to happen when SUPPRESSION ENDS, not only when visibility returns, and that
 * is the path the visibility handler cannot cover: while a preview is suppressed the handler is
 * never attached, so there is nothing there to forget anything. A muted preview is exactly the
 * kind of frame a browser freezes in a background tab, so without this a preview that played, was
 * backgrounded for five minutes and was then unmuted paid out the whole absence on its first tick.
 * That is muted preview time landing on the gate, which is the thing this module exists to stop.
 *
 * The chokepoint is deliberately ONE place. A suppressed mount is made indistinguishable from a
 * caller that passed no beat callback at all — the lever the player already had, since admin
 * previews track nothing — so the tracking effects tear down, the sender returns early on an
 * absent callback, and no partial path can leak a beat. Gating only the senders would leave
 * three places to keep in agreement instead of one.
 *
 * Suppression stops CREDIT, never the playhead: where the learner is in a video is not a claim
 * about what they earned, and a resume point thrown away is a learner dragged back to minute zero.
 * It also has to stop ACCUMULATION, not just sending — a buffer that grew in silence would be
 * paid out as one large beat the moment the learner unmuted, which is exactly the muted time this
 * module exists to stop paying for.
 */

/** True when the page is hidden: tab closed or switched, app backgrounded, phone locked. */
export const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * Whether one playhead sample may be credited at all, before the clock cap in watchCredit.
 *
 * @param isPlaying the player says it is playing (a paused player's advance is a scrub)
 * @param beatsOn this mount may save at all — a real callback AND not a silent preview
 */
export function creditableTick(isPlaying: boolean, beatsOn: boolean): boolean {
  return isPlaying && beatsOn && !pageHidden();
}

/**
 * The preview's own state: silent until the learner unmutes, then never silent again for this
 * mount. Re-muting a lesson you were already watching is a volume choice, not a retraction of
 * intent, so it does not suppress again and does not take back credit already earned.
 *
 * `endIfUnmuted` takes the element's CURRENT muted value, because `volumechange` also fires for a
 * volume slider and for re-muting, and neither of those turns a preview into a lesson.
 */
export function useSilentPreview(mutedPreview?: boolean): { silent: boolean; endIfUnmuted: (muted: boolean) => void } {
  const [silent, setSilent] = useState(!!mutedPreview);
  // A caller that stops calling this a preview mid-mount ends the suppression; one that starts
  // calling it a preview again does NOT bring it back, for the same reason a re-mute does not.
  useEffect(() => { if (!mutedPreview) setSilent(false); }, [mutedPreview]);
  return { silent, endIfUnmuted: (muted: boolean) => { if (!muted) setSilent(false); } };
}
