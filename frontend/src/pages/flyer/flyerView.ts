import type { DropReply, TaskerCard, TaskerJob } from '../../services/flyerJobApi';

/** Pure helpers for the tasker page (FJ1). No React, so each is a plain unit test. */

export interface Fix { lat: number; lng: number; accuracy_m: number | null }

/** "7 of 30 placed", plus skipped when there are any. */
export function progressLabel(p: TaskerJob['progress']): string {
  return `${p.verified} of ${p.total} placed${p.skipped ? `, ${p.skipped} skipped` : ''}`;
}

export const progressPct = (p: TaskerJob['progress']): number =>
  p.total > 0 ? Math.round(((p.verified + p.skipped) / p.total) * 100) : 0;

/** The first open card that has a planned stop, with its number on the list (FJ4). Null when no stop is left. */
export function nextStop(cards: readonly TaskerCard[]): { card: TaskerCard; number: number } | null {
  const i = cards.findIndex((c) => c.state === 'open' && c.stop);
  return i < 0 ? null : { card: cards[i], number: i + 1 };
}

/** The label printed in the flyer's corner ("JAB12CD-03"), so the tasker posts the right one. Same rule as flyerPrint.ts. */
export const flyerLabel = (c: Pick<TaskerCard, 'source_name' | 'code'>): string => /^Flyer (\S+) - /.exec(c.source_name)?.[1] ?? c.code;

/** Save needs all three: a location, a photo and a place type. Anything missing is named, in order. */
export function missingForSave(fix: Fix | null, photo: File | null, placeType: string): string | null {
  if (!fix) return 'Tap "I\'m here" first.';
  if (!photo) return 'Take a photo of the posted flyer.';
  if (!placeType) return 'Pick the type of place.';
  return null;
}

/** The job after a drop reply: the card's state and the progress the server reported. Never trusts the phone's guess. */
export function applyReply(job: TaskerJob, reply: DropReply): TaskerJob {
  const { drop } = reply;
  return {
    ...job,
    progress: reply.progress,
    cards: job.cards.map((c) => (c.card_id !== drop.card_id ? c : drop.outcome === 'rejected'
      ? { ...c, state: 'open', last_reject: drop.message }
      : { ...c, state: drop.outcome, place_type: drop.place_type, last_reject: null })),
  };
}

/** What a failed geolocation call means to the tasker. */
export function locationError(code: number | undefined): string {
  if (code === 1) return 'Location is blocked. Allow location for this site in your browser settings, then try again.';
  if (code === 3) return 'Finding your location took too long. Step outside or near a window and try again.';
  return 'Your location could not be found. Try again.';
}

export const accuracyLabel = (m: number | null): string => (m === null ? '' : `within about ${Math.round(m)} m`);
