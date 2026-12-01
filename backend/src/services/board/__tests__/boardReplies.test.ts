import { authorOf, lastMessageOf } from '../boardReplies';

/** CC-20261201-4x3a: who wrote last on a request's thread. Pure logic only; the reads are covered through the routes. */
describe('authorOf', () => {
  it('the requester is matched case-insensitively and trimmed; anyone else is the team', () => {
    expect(authorOf('Victoria@X.com ', 'victoria@x.com')).toBe('requester');
    expect(authorOf('ali@colaberry.com', 'victoria@x.com')).toBe('team');
  });
  it('an unknown requester never matches, so nothing is credited to them by accident', () => {
    expect(authorOf('victoria@x.com', '')).toBe('team');
  });
});

describe('lastMessageOf', () => {
  const requester = 'v@x.com';
  it('empty thread: null, never a guess', () => { expect(lastMessageOf([], requester)).toBeNull(); });
  it('picks the latest by time whatever the input order', () => {
    const out = lastMessageOf([
      { author: 'v@x.com', at: '2026-12-01T12:00:00.000Z' },
      { author: 'ali@colaberry.com', at: '2026-12-01T09:00:00.000Z' },
    ], requester);
    expect(out).toEqual({ by: 'requester', at: '2026-12-01T12:00:00.000Z' });
  });
  it('a team reply after the requester flips it to team (the "Ali replied" signal)', () => {
    const out = lastMessageOf([
      { author: 'v@x.com', at: '2026-12-01T09:00:00.000Z' },
      { author: 'ali@colaberry.com', at: '2026-12-01T10:00:00.000Z' },
    ], requester);
    expect(out?.by).toBe('team');
  });
  it('the same thread read twice gives the same answer (idempotent, no state)', () => {
    const thread = [{ author: 'v@x.com', at: '2026-12-01T09:00:00.000Z' }];
    expect(lastMessageOf(thread, requester)).toEqual(lastMessageOf(thread, requester));
  });
});
