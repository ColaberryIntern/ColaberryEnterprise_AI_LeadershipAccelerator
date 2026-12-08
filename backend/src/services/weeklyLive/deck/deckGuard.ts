import { createHash } from 'crypto';

/**
 * Whether Studio may overwrite the deck already stored on a session.
 *
 * Why this exists: `saveDeck` re-renders from the stored blueprint and writes the result
 * over whatever is there. It already refuses a deck Studio did not build (no STUDIO_MARK),
 * but until now it had no way to notice that a deck Studio *did* build had since been
 * edited by hand. On 2026-11-30 the presenter cockpit was hand-added to one session's
 * stored deck; on 2026-12-07 a save re-rendered that session and removed it two hours
 * before a live class. The deck was recovered from a byte-identical backup.
 *
 * So Studio now records the hash of the html it writes, and refuses to overwrite a deck
 * whose html no longer matches that hash.
 *
 * Pure on purpose. The decision is the part worth testing, and the only existing
 * deckService suite is Postgres-gated and skips silently without DATABASE_URL, which reads
 * as a pass. This function needs no database to prove.
 */

/** The hash Studio records alongside the deck it writes. */
export const hashDeckHtml = (html: string): string => createHash('sha256').update(html).digest('hex');

/**
 * A deck the current renderer produced always contains this. A deck written *before* the
 * cockpit lived in the renderer cannot contain it unless someone put it there by hand, so
 * for the one pre-hash generation of decks it stands in for the hash we never recorded.
 * It retires itself: every deck written from here on carries a real hash too.
 */
export const COCKPIT_MARK = '.cockpit{display:grid';

export type DeckWriteVerdict =
  | { ok: true; why: 'forced' | 'empty' | 'hash_matches' | 'legacy_clean' }
  | { ok: false; why: 'hand_edited' | 'cockpit_without_hash' };

export interface DeckWriteCheck {
  /** The html currently stored on the session, if any. */
  existingHtml: string | null | undefined;
  /** The hash Studio recorded when it last wrote that html, if any. */
  recordedHash: string | null | undefined;
  /** An explicit instruction to replace the deck, such as Rebuild from the plan. */
  force?: boolean;
}

/**
 * Note on the `legacy_clean` case: a deck written before hashes existed, and which shows no
 * sign of a hand-edit, is allowed through and gets a hash on the way past. Refusing every
 * such deck would block the first save on every existing session. This means the guard
 * protects against the next hand-edit rather than retroactively against one already made
 * in a way the cockpit marker does not reveal. That residual is accepted and documented;
 * closing it properly needs a hash that was never recorded.
 */
export function checkDeckWrite({ existingHtml, recordedHash, force = false }: DeckWriteCheck): DeckWriteVerdict {
  if (force) return { ok: true, why: 'forced' };
  if (typeof existingHtml !== 'string' || !existingHtml.trim()) return { ok: true, why: 'empty' };

  if (typeof recordedHash === 'string' && recordedHash) {
    return hashDeckHtml(existingHtml) === recordedHash
      ? { ok: true, why: 'hash_matches' }
      : { ok: false, why: 'hand_edited' };
  }

  return existingHtml.includes(COCKPIT_MARK)
    ? { ok: false, why: 'cockpit_without_hash' }
    : { ok: true, why: 'legacy_clean' };
}

/** What a human should do about a refusal, in a sentence that names the next action. */
export const REFUSAL_MESSAGE: Record<Extract<DeckWriteVerdict, { ok: false }>['why'], string> = {
  hand_edited: 'This deck was changed outside Studio since Studio last wrote it, so saving would discard that change. Move the change into the deck renderer, or use Rebuild from the plan to replace the deck deliberately.',
  cockpit_without_hash: 'This deck was changed outside Studio before Studio started recording its decks, so saving would discard that change. Move the change into the deck renderer, or use Rebuild from the plan to replace the deck deliberately.',
};
