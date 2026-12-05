/**
 * RI-7 -- the derivation itself.
 *
 * The four-into-three flattening is the part worth pinning: a task has four states and a list has
 * three, so `blocked` has to land somewhere, and the choice (in_progress, not not_started) is a
 * decision these tests record rather than an accident they tolerate.
 */
import { deriveListStatus } from '../listStatus';

const t = (...statuses: string[]) => statuses.map((status) => ({ status }));

describe('deriveListStatus', () => {
  it('is complete only when EVERY task is complete', () => {
    expect(deriveListStatus(t('complete'))).toBe('complete');
    expect(deriveListStatus(t('complete', 'complete', 'complete'))).toBe('complete');
    expect(deriveListStatus(t('complete', 'complete', 'in_progress'))).toBe('in_progress');
    expect(deriveListStatus(t('complete', 'not_started'))).toBe('in_progress');
  });

  it('is not_started only when EVERY task is not_started', () => {
    expect(deriveListStatus(t('not_started'))).toBe('not_started');
    expect(deriveListStatus(t('not_started', 'not_started'))).toBe('not_started');
    expect(deriveListStatus(t('not_started', 'in_progress'))).toBe('in_progress');
  });

  it('is in_progress for any mix', () => {
    expect(deriveListStatus(t('in_progress'))).toBe('in_progress');
    expect(deriveListStatus(t('in_progress', 'complete', 'not_started'))).toBe('in_progress');
  });

  it('FLATTENS blocked to in_progress -- the decision, not an accident', () => {
    // A task has four states; a list has three. `blocked` is not representable on a list, and
    // adding it would be an ALTER TYPE (a schema change, which escalates). in_progress is the
    // truthful-but-lossy read: work started and hit a wall. not_started would be a lie.
    expect(deriveListStatus(t('blocked'))).toBe('in_progress');
    expect(deriveListStatus(t('blocked', 'not_started'))).toBe('in_progress');
    expect(deriveListStatus(t('blocked', 'complete'))).toBe('in_progress');
    // And a blocked task must NOT let an otherwise-finished list read complete.
    expect(deriveListStatus(t('complete', 'complete', 'blocked'))).toBe('in_progress');
  });

  it('reads an EMPTY list as not_started, never complete', () => {
    // "there is nothing to do here" and "everything here is done" are different claims. A
    // vacuous-truth `complete` would show a finished badge on a release with no stories in it.
    expect(deriveListStatus([])).toBe('not_started');
    expect(deriveListStatus(null)).toBe('not_started');
    expect(deriveListStatus(undefined)).toBe('not_started');
  });

  it('treats a missing status as not_started, and an UNKNOWN one as started', () => {
    // Missing: the column's own default.
    expect(deriveListStatus([{}, {}])).toBe('not_started');
    expect(deriveListStatus([{ status: null }])).toBe('not_started');
    // Unknown: should be unreachable (the column is an enum), but if a value ever arrives that
    // this code does not know, "something is happening" is the honest failure direction.
    // not_started would hide it.
    expect(deriveListStatus(t('archived'))).toBe('in_progress');
    expect(deriveListStatus(t('complete', 'archived'))).toBe('in_progress');
  });

  it('is case- and whitespace-tolerant on the way in', () => {
    expect(deriveListStatus(t('COMPLETE', ' complete '))).toBe('complete');
    expect(deriveListStatus(t('Not_Started'))).toBe('not_started');
  });

  it('never returns a value outside the list enum', () => {
    const allowed = new Set(['not_started', 'in_progress', 'complete']);
    const vocab = ['not_started', 'in_progress', 'complete', 'blocked', '', 'weird'];
    // Every 1- and 2-task combination of the vocabulary. A fourth value would be an ALTER TYPE,
    // so this is the assertion that stops one leaking out of the derivation.
    for (const a of vocab) {
      expect(allowed.has(deriveListStatus(t(a)))).toBe(true);
      for (const b of vocab) expect(allowed.has(deriveListStatus(t(a, b)))).toBe(true);
    }
  });
});
