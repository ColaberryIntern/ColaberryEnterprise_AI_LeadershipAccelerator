/**
 * RI-2 reach — making one announcement reach every week, tested as a decision and as a write.
 *
 * Two properties carry the whole thing:
 *
 *   THE LOCK IS NOT OPTIONAL. `cardContentService` forces `content.title = "This Week — <topic>"`
 *   on every announcement it generates, and the soft `authored` flag the admin UI stamps is
 *   checked AFTER the roster reset. A notice re-homed to `week: null` without `metadata.locked`
 *   would be silently renamed. So "already at week null" must still be repaired, not reported as
 *   nothing-to-do -- that is the case the admin UI actually produces.
 *
 *   IT REFUSES A CARD THAT IS NOT AN ANNOUNCEMENT. Re-homing a lesson to `week: null` would
 *   remove it from its week for every student. A typo'd uuid must cost nothing.
 *
 * The guards are tested the same way the `backfillListStatus` guards are, for the same reason: a
 * guard nobody can call is a guard a later edit deletes in silence.
 */
import {
  planNotice, decideNoticeAction, formatNoticePlan, isLocked, main, NoticeCardRow,
} from '../makeEvergreenNotice';

const card = (over: Partial<NoticeCardRow> = {}): NoticeCardRow => ({
  id: 'card-1', title: 'Your courses have moved', week: 1, type: 'announcement',
  visibility: 'published', program_id: 'prog-1', metadata: {}, ...over,
});

describe('isLocked', () => {
  it('is true only for an explicit locked:true', () => {
    expect(isLocked({ locked: true })).toBe(true);
    expect(isLocked({ locked: 'true' })).toBe(false);   // a string is not the hard lock
    expect(isLocked({ authored: true })).toBe(false);   // the SOFT flag is not the hard lock
    expect(isLocked({})).toBe(false);
    expect(isLocked(null)).toBe(false);
    expect(isLocked(undefined)).toBe(false);
    expect(isLocked('nope')).toBe(false);
    expect(isLocked(42)).toBe(false);
  });
});

describe('planNotice', () => {
  it('plans the repair RI-2 exists for: a week-1 notice becomes evergreen and locked', () => {
    const p = planNotice(card({ week: 1 }));
    expect(p).toMatchObject({ action: 'rehome', clears_week: true, sets_lock: true, from_week: 1 });
  });

  it('STILL LOCKS a card already at week null -- what the admin UI leaves behind', () => {
    // The admin UI can set week to null and stamps `authored`, never `locked`. Calling that
    // "nothing to do" is exactly how the notice would get renamed on the next generation.
    const p = planNotice(card({ week: null, metadata: { authored: true } }));
    expect(p.action).toBe('lock_only');
    expect(p.clears_week).toBe(false);
    expect(p.sets_lock).toBe(true);
  });

  it('IS IDEMPOTENT: an already-evergreen locked notice plans nothing', () => {
    const p = planNotice(card({ week: null, metadata: { locked: true } }));
    expect(p).toMatchObject({ action: 'unchanged', clears_week: false, sets_lock: false });
  });

  it('REFUSES a card that is not an announcement', () => {
    // The protection that makes a typo'd uuid cost nothing instead of removing a lesson from
    // its week for every student.
    for (const type of ['lesson', 'deep_dive', 'quiz', 'community_discussion', null]) {
      const p = planNotice(card({ type }));
      expect(p.action).toBe('not_an_announcement');
      expect(p.clears_week).toBe(false);
      expect(p.sets_lock).toBe(false);
    }
  });

  it('handles a missing card and malformed input without throwing', () => {
    expect(planNotice(null).action).toBe('not_found');
    expect(planNotice(undefined).action).toBe('not_found');
    expect(planNotice({} as NoticeCardRow).action).toBe('not_found');
    expect(() => planNotice({ id: 'x' } as NoticeCardRow)).not.toThrow();
  });

  it('treats week 0 as a real week that has to be cleared', () => {
    // `0` is falsy, and a truthiness check here would leave the free-preview notice pinned to
    // week 0 while reporting success.
    const p = planNotice(card({ week: 0 }));
    expect(p.clears_week).toBe(true);
    expect(p.from_week).toBe(0);
  });
});

describe('decideNoticeAction -- the guards', () => {
  it('DRY RUNS by default when a card is named', () => {
    expect(decideNoticeAction(['--card=abc'])).toMatchObject({ action: 'dry_run', cardId: 'abc', exitCode: 0 });
  });

  it('refuses with no card named, and says what to pass', () => {
    const d = decideNoticeAction([]);
    expect(d.action).toBe('refused');
    expect(d.exitCode).toBe(1);
    expect(d.message).toContain('--card=');
  });

  it('REFUSES --apply on its own', () => {
    const d = decideNoticeAction(['--card=abc', '--apply']);
    expect(d.action).toBe('refused');
    expect(d.message).toContain('--i-know-this-writes');
  });

  it('writes only with the card AND both flags', () => {
    expect(decideNoticeAction(['--card=abc', '--apply', '--i-know-this-writes']).action).toBe('write');
    expect(decideNoticeAction(['--i-know-this-writes', '--apply', '--card=abc']).action).toBe('write');
  });

  it('does not treat the confirmation flag alone as permission to write', () => {
    expect(decideNoticeAction(['--card=abc', '--i-know-this-writes']).action).toBe('dry_run');
  });

  it('--list needs no card and never writes', () => {
    expect(decideNoticeAction(['--list']).action).toBe('list');
    // Even with both write flags present, listing is listing.
    expect(decideNoticeAction(['--list', '--apply', '--i-know-this-writes']).action).toBe('list');
  });

  it('ignores an empty or malformed --card rather than guessing', () => {
    expect(decideNoticeAction(['--card=']).action).toBe('refused');
    expect(decideNoticeAction(['--card']).action).toBe('refused');
    expect(decideNoticeAction(null as any).action).toBe('refused');
  });
});

describe('formatNoticePlan', () => {
  it('names both changes and prints an undo, without claiming it wrote', () => {
    const text = formatNoticePlan(planNotice(card({ week: 1 })), false);
    expect(text).toContain('DRY RUN');
    expect(text).toContain('nothing was written');
    expect(text).toContain('week            1 -> null');
    expect(text).toContain('metadata.locked');
    expect(text).toContain('To undo afterward');
    expect(text).toContain('SET week = 1');
    expect(text).not.toContain('APPLIED');
  });

  it('says plainly when there is nothing to do, and names it as the idempotency check', () => {
    const text = formatNoticePlan(planNotice(card({ week: null, metadata: { locked: true } })), false);
    expect(text).toContain('Already an evergreen notice');
    expect(text).toContain('idempotency');
  });

  it('explains the refusal in terms of the consequence, not the rule', () => {
    const text = formatNoticePlan(planNotice(card({ type: 'lesson' })), false);
    expect(text).toContain('not "announcement"');
    expect(text).toContain('remove it from its week for every student');
  });
});

describe('main -- what actually reaches the database', () => {
  function harness(argv: string[], row: NoticeCardRow | null) {
    const trace: string[] = [];
    const deps = {
      argv,
      query: async (sql: string) => {
        if (/^SELECT/.test(sql) && /week IS NULL/.test(sql)) { trace.push('select:list'); return [[], []]; }
        if (/^SELECT/.test(sql)) { trace.push('select:one'); return [row ? [row] : [], []]; }
        if (/^UPDATE/.test(sql)) {
          trace.push('update');
          // The write must do BOTH halves in one statement, or a card can be left half-migrated.
          expect(sql).toContain('week = NULL');
          expect(sql).toContain("'{locked}'");
          return [[], []];
        }
        trace.push('unexpected');
        return [[], []];
      },
      log: () => {},
      error: () => {},
    };
    return { deps, trace };
  }

  it('A DRY RUN ISSUES NO UPDATE', async () => {
    const h = harness(['--card=card-1'], card({ week: 1 }));
    await expect(main(h.deps)).resolves.toBe(0);
    expect(h.trace).toEqual(['select:one']);
  });

  it('--apply alone issues no UPDATE and exits 1 without even reading', async () => {
    const h = harness(['--card=card-1', '--apply'], card({ week: 1 }));
    await expect(main(h.deps)).resolves.toBe(1);
    expect(h.trace).toEqual([]);
  });

  it('writes both fields in ONE statement with both flags', async () => {
    const h = harness(['--card=card-1', '--apply', '--i-know-this-writes'], card({ week: 1 }));
    await expect(main(h.deps)).resolves.toBe(0);
    expect(h.trace).toEqual(['select:one', 'update']);
  });

  it('issues no UPDATE for a card that is not an announcement, and exits 1', async () => {
    const h = harness(['--card=card-1', '--apply', '--i-know-this-writes'], card({ type: 'lesson' }));
    await expect(main(h.deps)).resolves.toBe(1);
    expect(h.trace).toEqual(['select:one']);
  });

  it('issues no UPDATE when the card does not exist, and exits 1', async () => {
    const h = harness(['--card=nope', '--apply', '--i-know-this-writes'], null);
    await expect(main(h.deps)).resolves.toBe(1);
    expect(h.trace).toEqual(['select:one']);
  });

  it('IS IDEMPOTENT against the database: an already-evergreen notice issues no UPDATE', async () => {
    const h = harness(
      ['--card=card-1', '--apply', '--i-know-this-writes'],
      card({ week: null, metadata: { locked: true } }),
    );
    await expect(main(h.deps)).resolves.toBe(0);
    expect(h.trace).toEqual(['select:one']);
  });

  it('--list reads the notice list and never touches a card', async () => {
    const h = harness(['--list'], card());
    await expect(main(h.deps)).resolves.toBe(0);
    expect(h.trace).toEqual(['select:list']);
  });

  it('exits 2 when it cannot read, rather than writing blind', async () => {
    const deps = {
      argv: ['--card=card-1', '--apply', '--i-know-this-writes'],
      query: async () => { throw new Error('connection refused'); },
      log: () => {}, error: () => {},
    };
    await expect(main(deps)).resolves.toBe(2);
  });

  it('exits 2 and says nothing else was touched when the write itself fails', async () => {
    let calls = 0;
    const deps = {
      argv: ['--card=card-1', '--apply', '--i-know-this-writes'],
      query: async (sql: string) => {
        calls++;
        if (/^UPDATE/.test(sql)) throw new Error('deadlock detected');
        return [[card({ week: 1 })], []];
      },
      log: () => {},
      error: () => {},
    };
    await expect(main(deps)).resolves.toBe(2);
    expect(calls).toBe(2);
  });
});
