/**
 * watchOwnership — exactly ONE mounted player may save watch beats for a given card.
 *
 * ## Why this exists
 *
 * Three surfaces mount a `VideoEmbed` with an `onWatchBeat` that writes progress for the same
 * card: the Today tile's inline preview (`TimelineCard`), the drawer (`CardDetailBody`), and the
 * Runtime workspace (`RuntimeWorkspace`). Nothing coordinated them. They merely happened not to
 * play at once, because opening the drawer stops the tile's inline preview — a separate fix, in a
 * separate component, for a separate reason. Delete or reorder that and two players save beats for
 * one card, and `watched_pct` counts the same minute twice. A rule nobody enforces is a regression
 * waiting for the next call site, which is why this module is the rule and `watchOwnership.test.ts`
 * fails the build if a fourth call site appears without it.
 *
 * ## The rule
 *
 * Claims are a STACK per key, not a single slot. The newest claimant owns the key, and releasing
 * hands ownership back to the previous claimant rather than to nobody. That matters in both
 * directions and a single-slot design gets the second one wrong:
 *
 *   - handover: the tile is playing and owns the key; the drawer opens and takes it.
 *   - handback: the drawer closes while the tile is still mounted; the tile owns it again.
 *
 * With one slot, `release` on the drawer would clear the key and the tile — still mounted, still
 * playing — would have every subsequent beat dropped. Its watch time would vanish silently, which
 * is the exact class of bug the watch gate already shipped twice.
 *
 * ## What a non-owner's beat does
 *
 * It is DROPPED, and the guard returns `undefined` rather than a rejected promise. `VideoEmbed`
 * re-credits buffered seconds when a beat's promise rejects, so rejecting here would make the
 * non-owner accumulate and retry forever the seconds it is not allowed to save. Returning
 * `undefined` is the fire-and-forget contract its `onWatchBeat` prop already documents: the caller
 * clears its buffer and moves on. Tracking itself keeps running, because the guard is still a
 * function — `VideoEmbed` tears its tracking effect down only when the prop is absent, and
 * stopping a muted preview's timer is PF2.2's business, not this rule's.
 *
 * ## Idempotency
 *
 * The same beat delivered twice is saved once. A beat is identified by its payload, and two
 * CONSECUTIVE identical payloads for one key are a redelivery: a genuine second beat cannot carry
 * the same `position_s` and the same `delta_s`, because new play time moves the playhead. Only the
 * immediately-previous payload is remembered, so a later beat that legitimately repeats an earlier
 * one (a rewatch from the same position) is still saved.
 *
 * A failed save leaves NO fingerprint. A rejection is not a delivery, and `VideoEmbed` answers one
 * by putting the seconds back on its buffer without moving `position` -- so the retry carries a
 * byte-identical payload. Remembering a payload that never reached the server would make this
 * module destroy watch time to prevent a duplicate that never happened.
 *
 * ## Why this is not built on the points bus
 *
 * The ticket said to reuse the frontend's existing event bus rather than add a second mechanism.
 * THIS IS A DEVIATION FROM THAT INSTRUCTION, logged here rather than passed off as compliance.
 * `pointsFx.ts` carries exactly two window CustomEvents, `te-points-changed` and
 * `te-card-collected`, and no playback event at all; `inlinePlaybackSuspension.ts` is the playback
 * mechanism, and it is a counter with no per-key or per-owner notion. Ownership has to be read
 * SYNCHRONOUSLY inside a beat callback and answer "which of N mounted players owns card X", which
 * a fire-and-forget CustomEvent cannot express in either direction. This module is shaped after
 * `inlinePlaybackSuspension`'s own module-level-state pattern rather than inventing a third shape,
 * which is the nearest thing to what the instruction asked for.
 *
 * This module holds module-level state on purpose. Ownership is a property of the page, not of any
 * one component, and a React context would have to be threaded through three trees that do not
 * share a parent. `resetWatchOwnership()` exists for tests, which must not inherit each other's
 * claims.
 */
import { useEffect, useRef } from 'react';
import type { WatchBeatPayload, WatchBeatMeta } from './VideoEmbed';

/** Claim stacks, newest last. A key with no stack, or an empty one, is unowned. */
const claims = new Map<string, string[]>();

/** The last payload saved for a key, so an immediate redelivery can be recognized. */
const lastBeat = new Map<string, string>();

/** Monotonic suffix so two mounts of the same component never share an owner id. */
let seq = 0;

/** A unique owner id for one mounted player. `role` is for readability in test failures. */
export function newWatchOwnerId(role: string): string {
  seq += 1;
  return `${role}#${seq}`;
}

/** Make `owner` the current owner of `key`. Re-claiming moves it to the top, never duplicates. */
export function claimWatch(key: string, owner: string): void {
  if (!key || !owner) return;
  const stack = (claims.get(key) || []).filter((o) => o !== owner);
  stack.push(owner);
  claims.set(key, stack);
}

/** Give up `owner`'s claim on `key`. Ownership returns to the previous claimant, if any. */
export function releaseWatch(key: string, owner: string): void {
  if (!key || !owner) return;
  const stack = (claims.get(key) || []).filter((o) => o !== owner);
  if (stack.length) claims.set(key, stack);
  else {
    claims.delete(key);
    lastBeat.delete(key);
  }
}

/** Who may save beats for `key` right now, or null when nobody has claimed it. */
export function watchOwnerOf(key: string): string | null {
  const stack = claims.get(key);
  return stack && stack.length ? stack[stack.length - 1] : null;
}

/** True when `owner` is the one player allowed to save beats for `key`. */
export function ownsWatch(key: string, owner: string): boolean {
  return !!key && !!owner && watchOwnerOf(key) === owner;
}

/** Drop every claim. TESTS ONLY — module state must not leak between test files. */
export function resetWatchOwnership(): void {
  claims.clear();
  lastBeat.clear();
  seq = 0;
}

/** A payload's identity. Two consecutive identical identities on one key are a redelivery. */
function fingerprint(beat: WatchBeatPayload): string {
  return [beat.delta_s, beat.position_s ?? '', beat.duration_s ?? '', beat.provider ?? ''].join('|');
}

type BeatSaver = (beat: WatchBeatPayload, meta?: WatchBeatMeta) => void | Promise<unknown>;

/**
 * Wrap a card's real beat saver so it only fires for the key's current owner, and only once per
 * distinct consecutive payload. Returns undefined when `save` is undefined, so a caller that
 * reports no beats at all (an admin preview) keeps reporting none.
 */
export function guardWatchBeat(
  key: string | null,
  owner: string,
  save: BeatSaver | undefined,
): BeatSaver | undefined {
  if (!save) return undefined;
  if (!key) return save;   // nothing to coordinate: an unkeyed saver owns itself
  return (beat: WatchBeatPayload, meta?: WatchBeatMeta) => {
    if (!ownsWatch(key, owner)) return undefined;
    const print = fingerprint(beat);
    if (lastBeat.get(key) === print) return undefined;
    lastBeat.set(key, print);
    // A FAILED save is not a delivery, so it must not leave a fingerprint behind. Without this the
    // dedup eats exactly the beat the re-credit machinery exists to preserve: the save rejects,
    // `VideoEmbed` puts the seconds back on the buffer without moving `position`, the student stops
    // playing, and the exit flush then carries a byte-identical payload -- which the guard would
    // drop as a redelivery. The seconds a student really watched would vanish, which is the same
    // bug class this file's own header warns about, introduced by the fix for a different one.
    // The rollback is registered BEFORE VideoEmbed attaches its own rejection handler to what this
    // returns, so the fingerprint is already gone by the time the seconds come back. The error is
    // re-thrown, never swallowed: the caller still has to see the failure to re-credit at all.
    // It only ever fires for ITS OWN print: a later beat that already moved the fingerprint on must
    // not have it deleted out from under it by an older save failing late.
    const rollback = () => { if (lastBeat.get(key) === print) lastBeat.delete(key); };
    let sent: void | Promise<unknown>;
    // A SYNCHRONOUS throw is a save that did not happen either, and it used to escape the rollback
    // entirely because the rollback lived only in the rejection handler below. The fingerprint
    // survived a send that never went out, so the retry -- byte-identical by design -- was dropped
    // as a redelivery and those seconds were destroyed. Every saver wired up today returns an
    // axios promise, so the hole was unreachable in practice; a contract that holds only for the
    // callers who happen to exist is the latent regression this whole module exists to prevent,
    // which is why it is closed here rather than left for the fourth call site to discover.
    // (PF2.3 BREAK pass, 16 Dec 2026 -- see watchBreakPass.test.tsx.)
    try {
      sent = save(beat, meta);
    } catch (err) {
      rollback();
      throw err;
    }
    if (sent && typeof (sent as Promise<unknown>).then === 'function') {
      return (sent as Promise<unknown>).then(
        (value) => value,
        (err: unknown) => {
          rollback();
          throw err;
        },
      );
    }
    return sent;
  };
}

/**
 * Claim a card's watch key for the lifetime of one mounted player, and hand back a guarded saver.
 *
 * `active` is "this player is the one the student is using" — the drawer and the workspace are
 * active whenever they are open, the tile only while its inline preview is actually playing. The
 * claim is dropped when `active` goes false or the component unmounts, which is what makes handback
 * work: a drawer closing over a still-playing tile returns the key to the tile rather than
 * stranding it unowned.
 */
export function useWatchBeatOwner(
  role: string,
  key: string | null,
  active: boolean,
  save: BeatSaver | undefined,
): BeatSaver | undefined {
  const ownerRef = useRef<string | null>(null);
  if (ownerRef.current === null) ownerRef.current = newWatchOwnerId(role);
  const owner = ownerRef.current;

  useEffect(() => {
    if (!key || !active) return undefined;
    claimWatch(key, owner);
    return () => releaseWatch(key, owner);
  }, [key, active, owner]);

  return guardWatchBeat(key, owner, save);
}
