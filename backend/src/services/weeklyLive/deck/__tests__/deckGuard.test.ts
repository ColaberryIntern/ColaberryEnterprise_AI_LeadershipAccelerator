import { COCKPIT_MARK, checkDeckWrite, hashDeckHtml, REFUSAL_MESSAGE } from '../deckGuard';

/**
 * The decision that stops Studio overwriting a deck someone edited by hand. Pure, so it
 * needs no database: the only existing deckService suite is Postgres-gated and skips
 * silently without DATABASE_URL, which reads as a pass rather than as a skip.
 */

const STUDIO = '<meta name="generator" content="weekly-live-studio">';
const clean = `<html><head>${STUDIO}</head><body>a deck</body></html>`;
const withCockpit = `<html><head>${STUDIO}</head><body><style>${COCKPIT_MARK};}</style></body></html>`;

describe('whether Studio may overwrite the stored deck', () => {
  it('writes into an empty slot', () => {
    expect(checkDeckWrite({ existingHtml: null, recordedHash: null })).toEqual({ ok: true, why: 'empty' });
    expect(checkDeckWrite({ existingHtml: '   ', recordedHash: null })).toEqual({ ok: true, why: 'empty' });
    expect(checkDeckWrite({ existingHtml: undefined, recordedHash: undefined })).toEqual({ ok: true, why: 'empty' });
  });

  it('overwrites its own output, recognised by hash', () => {
    expect(checkDeckWrite({ existingHtml: clean, recordedHash: hashDeckHtml(clean) })).toEqual({ ok: true, why: 'hash_matches' });
  });

  it('refuses a deck whose html no longer matches the hash Studio recorded', () => {
    // This is the 2026-12-07 incident: the cockpit was added to the stored html by hand,
    // and the next save re-rendered over it.
    const edited = clean.replace('a deck', 'a deck plus something hand-added');
    const verdict = checkDeckWrite({ existingHtml: edited, recordedHash: hashDeckHtml(clean) });
    expect(verdict).toEqual({ ok: false, why: 'hand_edited' });
    expect(REFUSAL_MESSAGE.hand_edited).toMatch(/Rebuild from the plan/);
  });

  it('refuses a pre-hash deck that carries cockpit markup, because only a hand-edit could have put it there', () => {
    // A deck written before the cockpit lived in the renderer cannot contain it on its own.
    expect(checkDeckWrite({ existingHtml: withCockpit, recordedHash: null })).toEqual({ ok: false, why: 'cockpit_without_hash' });
  });

  it('lets a pre-hash deck with no sign of editing through, and so does not block the first save on every existing session', () => {
    expect(checkDeckWrite({ existingHtml: clean, recordedHash: null })).toEqual({ ok: true, why: 'legacy_clean' });
    expect(checkDeckWrite({ existingHtml: clean, recordedHash: '' })).toEqual({ ok: true, why: 'legacy_clean' });
  });

  it('force overrides every refusal, because Rebuild from the plan is a deliberate replace', () => {
    for (const existingHtml of [clean, withCockpit, clean.replace('a deck', 'edited')]) {
      expect(checkDeckWrite({ existingHtml, recordedHash: hashDeckHtml(clean), force: true }).ok).toBe(true);
      expect(checkDeckWrite({ existingHtml, recordedHash: null, force: true }).ok).toBe(true);
    }
  });

  it('hashes deterministically, and differently for a one-character change', () => {
    expect(hashDeckHtml(clean)).toBe(hashDeckHtml(clean));
    expect(hashDeckHtml(clean)).toHaveLength(64);
    expect(hashDeckHtml(clean)).not.toBe(hashDeckHtml(`${clean} `));
  });

  it('names the next action in every refusal message', () => {
    for (const why of ['hand_edited', 'cockpit_without_hash'] as const) {
      expect(REFUSAL_MESSAGE[why]).toMatch(/deck renderer/);
      expect(REFUSAL_MESSAGE[why]).toMatch(/Rebuild from the plan/);
      expect(REFUSAL_MESSAGE[why]).not.toMatch(/[—–]/);  // no en or em dashes in new strings
    }
  });
});
