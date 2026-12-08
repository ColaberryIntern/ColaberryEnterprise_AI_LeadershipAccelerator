import { zombiesFromAudit } from '../suspendZombieSchedules';

/** A well-formed zombie entry as the audit writes it. */
function zombie(over: Record<string, unknown> = {}) {
  return {
    scheduleId: '3185542',
    verdict: 'zombie',
    collectedCount: 0,
    collectedDollars: 0,
    failedCount: 6,
    failedDollars: 1500,
    returnedCount: 0,
    otherCount: 0,
    firstActivity: '2026-06-12T00:00:00.000Z',
    lastActivity: '2026-11-12T00:00:00.000Z',
    lastCollectedAt: null,
    blockedBy: [],
    ...over,
  };
}

describe('zombiesFromAudit accepts only what the audit graded zombie', () => {
  it('reads a well-formed entry', () => {
    const out = zombiesFromAudit({ zombies: [zombie()] });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      scheduleId: '3185542',
      verdict: 'zombie',
      collectedCount: 0,
      failedCount: 6,
      failedDollars: 1500,
      lastActivity: '2026-11-12T00:00:00.000Z',
    });
  });

  it('reads every entry in a real-sized batch', () => {
    const many = Array.from({ length: 43 }, (_, i) => zombie({ scheduleId: `31855${i}` }));
    expect(zombiesFromAudit({ zombies: many })).toHaveLength(43);
  });

  it('refuses anything not graded zombie, whatever else the entry says', () => {
    const out = zombiesFromAudit({
      zombies: [
        zombie({ verdict: 'healthy' }),
        zombie({ verdict: 'intermittent' }),
        zombie({ verdict: 'inconclusive' }),
        zombie({ verdict: '' }),
        zombie({ verdict: undefined }),
      ],
    });
    expect(out).toEqual([]);
  });

  it('refuses an entry that contradicts itself by showing a collection', () => {
    // A "zombie" with collections means the file is wrong. Suspending on it would stop
    // billing someone who is paying, so it is dropped rather than trusted.
    const out = zombiesFromAudit({ zombies: [zombie({ collectedCount: 1 })] });
    expect(out).toEqual([]);
  });

  it('refuses an entry whose collectedCount is missing or not a number', () => {
    for (const bad of [undefined, null, '0', NaN]) {
      expect(zombiesFromAudit({ zombies: [zombie({ collectedCount: bad })] })).toEqual([]);
    }
  });

  it('refuses an entry with no usable schedule id', () => {
    for (const bad of [undefined, null, '', '   ', 3185542, {}]) {
      expect(zombiesFromAudit({ zombies: [zombie({ scheduleId: bad })] })).toEqual([]);
    }
  });

  it('trims a schedule id rather than sending whitespace to the gateway', () => {
    expect(zombiesFromAudit({ zombies: [zombie({ scheduleId: ' 3185542 ' })] })[0].scheduleId)
      .toBe('3185542');
  });

  it('keeps the good entries and drops the bad ones from a mixed file', () => {
    const out = zombiesFromAudit({
      zombies: [
        zombie({ scheduleId: '111' }),
        zombie({ scheduleId: '222', verdict: 'healthy' }),
        zombie({ scheduleId: '333' }),
        zombie({ scheduleId: '', }),
      ],
    });
    expect(out.map((z) => z.scheduleId)).toEqual(['111', '333']);
  });
});

describe('zombiesFromAudit defaults the reporting fields it only prints', () => {
  it('defaults a missing failure count and dollar figure to zero', () => {
    const out = zombiesFromAudit({
      zombies: [zombie({ failedCount: undefined, failedDollars: 'lots' })],
    });
    expect(out[0].failedCount).toBe(0);
    expect(out[0].failedDollars).toBe(0);
  });

  it('defaults a missing lastActivity to an empty string', () => {
    expect(zombiesFromAudit({ zombies: [zombie({ lastActivity: undefined })] })[0].lastActivity)
      .toBe('');
  });
});

describe('zombiesFromAudit rejects a file that is not an audit artifact', () => {
  it('throws when there is no zombies array', () => {
    for (const bad of [{}, { zombies: null }, { zombies: 'none' }, { zombies: {} }, null, undefined, 42, 'x']) {
      expect(() => zombiesFromAudit(bad)).toThrow(/zombies/);
    }
  });

  it('returns an empty list for an audit that found no zombies', () => {
    // Distinct from a malformed file: the caller refuses to call PaySimple either way,
    // but this is a clean "nothing to do" rather than an error.
    expect(zombiesFromAudit({ zombies: [] })).toEqual([]);
  });

  it('ignores the rest of the artifact, including a schedules array', () => {
    const out = zombiesFromAudit({
      scope: 'legacy',
      schedules: [zombie({ scheduleId: '999', verdict: 'healthy' })],
      zombies: [zombie({ scheduleId: '111' })],
    });
    expect(out.map((z) => z.scheduleId)).toEqual(['111']);
  });
});

describe('zombiesFromAudit is deterministic', () => {
  it('preserves the audit order and repeats exactly', () => {
    const file = { zombies: ['300', '100', '200'].map((id) => zombie({ scheduleId: id })) };
    const first = zombiesFromAudit(file);
    expect(first.map((z) => z.scheduleId)).toEqual(['300', '100', '200']);
    expect(zombiesFromAudit(file)).toEqual(first);
  });
});
