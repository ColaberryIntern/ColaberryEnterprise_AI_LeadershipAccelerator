import { isVideoId, placeable, roleLookup, SHORT_SLOTS, type PostedPiece } from '../piecePosting';
import { SHORT_ROLES } from '../../shorts/shortMix';

/** The pure half: which ids are real, and how a recorded id becomes the role the plan gave it. */

const piece = (videoId: string, pieceKey: PostedPiece['pieceKey']): PostedPiece =>
  ({ videoId, pieceKey, role: SHORT_ROLES[pieceKey], postedAt: '2026-12-11T18:00:00.000Z' });

describe('isVideoId', () => {
  it.each(['dQw4w9WgXcQ', 'aaaaaaaaaaa', '_-_-_-_-_-_', 'A1b2C3d4E5f'])('accepts %s', (id) => {
    expect(isVideoId(id)).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['ten characters', 'dQw4w9WgXc'],
    ['twelve characters', 'dQw4w9WgXcQQ'],
    ['a whole watch url', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['a shorts url', 'https://www.youtube.com/shorts/dQw4w9WgXcQ'],
    ['an id with a slash', 'dQw4w9Wg/cQ'],
    ['an id with a space', 'dQw4w9Wg cQ'],
    ['an id with a plus', 'dQw4w9Wg+cQ'],
  ])('rejects %s', (_name, id) => {
    expect(isVideoId(id)).toBe(false);
  });

  it('rejects a url rather than quietly taking the last 11 characters of it', () => {
    // 'ts/dQw4w9W' is not the id. Trimming a url would record a Short that matches no video at all,
    // and the channel read would report it as a Short that did no numbers.
    expect(isVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe(false);
  });
});

describe('SHORT_SLOTS', () => {
  it('is the four slots of the mix contract, not a second list beside it', () => {
    expect(SHORT_SLOTS).toEqual(['A', 'B', 'C', 'D']);
    expect(SHORT_SLOTS).toEqual(Object.keys(SHORT_ROLES));
  });
});

describe('roleLookup', () => {
  it('gives a recorded id the role its slot carries', () => {
    const look = roleLookup([piece('dQw4w9WgXcQ', 'A'), piece('aaaaaaaaaaa', 'C')]);
    expect(look('dQw4w9WgXcQ', 'any title')).toBe('viral_parody');
    expect(look('aaaaaaaaaaa', 'any title')).toBe('ai_news');
  });

  it('returns null for an id nobody recorded, rather than a guess', () => {
    const look = roleLookup([piece('dQw4w9WgXcQ', 'A')]);
    expect(look('bbbbbbbbbbb', 'Claude Code saved my Monday')).toBeNull();
  });

  it('ignores the title completely: the plan decides the role, never the words', () => {
    const look = roleLookup([piece('dQw4w9WgXcQ', 'C')]);
    // A news Short titled like a parody is still the news Short we planned.
    expect(look('dQw4w9WgXcQ', 'Avengers but for spreadsheets')).toBe('ai_news');
  });

  it('knows nothing when nothing is recorded', () => {
    expect(roleLookup([])('dQw4w9WgXcQ', 't')).toBeNull();
  });

  it('the last row wins when the same id was recorded in two slots', () => {
    // Shouldn't happen, and it is better to be deterministic about it than to pick at random.
    const look = roleLookup([piece('dQw4w9WgXcQ', 'A'), piece('dQw4w9WgXcQ', 'D')]);
    expect(look('dQw4w9WgXcQ', 't')).toBe('class_topic');
  });
});

describe('placeable', () => {
  it('counts the Shorts whose role we can state', () => {
    expect(placeable([piece('dQw4w9WgXcQ', 'A'), piece('aaaaaaaaaaa', 'B')])).toBe(2);
  });

  it('counts a repeated id once, so the number cannot overstate what we know', () => {
    expect(placeable([piece('dQw4w9WgXcQ', 'A'), piece('dQw4w9WgXcQ', 'D')])).toBe(1);
  });

  it('is zero before anything has been recorded', () => {
    expect(placeable([])).toBe(0);
  });
});
