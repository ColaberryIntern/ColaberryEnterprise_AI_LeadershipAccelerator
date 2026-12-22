jest.mock('../settingsService', () => ({ getSetting: jest.fn() }));

import { getStandingZoom, parseStandingZoom, STANDING_ZOOM_KEY } from '../openHouseStandingZoom';

const GOOD = { meeting_id: '97320683688', join_url: 'https://zoom.us/j/97320683688' };

describe('parseStandingZoom', () => {
  it('reads the stored object, a JSON string of it, and a numeric meeting id', () => {
    const want = { meetingId: '97320683688', joinUrl: 'https://zoom.us/j/97320683688' };
    expect(parseStandingZoom(GOOD)).toEqual(want);
    expect(parseStandingZoom(JSON.stringify(GOOD))).toEqual(want);
    expect(parseStandingZoom({ ...GOOD, meeting_id: 97320683688 })).toEqual(want);
  });

  it('accepts a company subdomain and a #success or ?pwd suffix', () => {
    expect(parseStandingZoom({ ...GOOD, join_url: 'https://colaberry.zoom.us/j/97320683688?pwd=x#success' })?.meetingId).toBe('97320683688');
  });

  it('rejects a link for a different meeting, a non-Zoom host, plain http, or a bad id', () => {
    expect(parseStandingZoom({ ...GOOD, join_url: 'https://zoom.us/j/87885287034' })).toBeNull();
    expect(parseStandingZoom({ ...GOOD, join_url: 'https://evil-zoom.us.example.com/j/97320683688' })).toBeNull();
    expect(parseStandingZoom({ ...GOOD, join_url: 'http://zoom.us/j/97320683688' })).toBeNull();
    expect(parseStandingZoom({ ...GOOD, meeting_id: 'abc' })).toBeNull();
    expect(parseStandingZoom({ meeting_id: '97320683688' })).toBeNull();
  });

  it('rejects empty and unreadable values', () => {
    for (const v of [null, undefined, '', '{not json', 42, [], {}]) expect(parseStandingZoom(v)).toBeNull();
  });
});

describe('getStandingZoom', () => {
  it('reads the setting key and returns the meeting', async () => {
    const read = jest.fn().mockResolvedValue(GOOD);
    expect(await getStandingZoom(read)).toEqual({ meetingId: '97320683688', joinUrl: GOOD.join_url });
    expect(read).toHaveBeenCalledWith(STANDING_ZOOM_KEY);
  });

  it('returns null (so the caller falls back to minting) when unset, invalid, or the read fails', async () => {
    const out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    // Only this module's own lines. stdout is shared by the whole jest worker, so a late log line from another test
    // file (seen in CI: v1-enrollment-lookup) can land here and must not count as this module warning.
    const mine = () => out.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"service":"open-house-session"'));
    try {
      // Only this module's own lines: another suite in the same worker can write late (2026-12-21).
      const mine = () => out.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"event":"standing_zoom_unavailable"'));
      expect(await getStandingZoom(async () => null)).toBeNull();
      expect(mine()).toHaveLength(0);
      expect(await getStandingZoom(async () => ({ meeting_id: 'x' }))).toBeNull();
      expect(mine()[0]).toContain('"error_class":"ValidationError"');
      expect(await getStandingZoom(async () => { throw new Error('db down'); })).toBeNull();
      expect(mine()[1]).toContain('"error_class":"UpstreamUnavailable"');
    } finally {
      out.mockRestore();
    }
  });

  it('gives the same answer on every call (no state between reads)', async () => {
    const read = async () => GOOD;
    expect(await getStandingZoom(read)).toEqual(await getStandingZoom(read));
  });
});
