import { LEAD_IN_SECONDS, clipOffsets, timecode } from '../clipOffsets';
import type { Moment } from '../../moments/moments';

const START = '2026-12-07T18:30:00.000Z';

const moment = (over: Partial<Moment> & { id: string; at: string }): Moment => ({
  kind: 'clip',
  slideIndex: null,
  slideTitle: null,
  note: null,
  by: 'ali@colaberry.com',
  ...over,
});

/** Minutes and seconds after START, as an ISO string. */
const after = (minutes: number, seconds = 0) => new Date(Date.parse(START) + minutes * 60_000 + seconds * 1000).toISOString();

describe('timecode', () => {
  it('formats under an hour as M:SS', () => {
    expect(timecode(0)).toBe('0:00');
    expect(timecode(5)).toBe('0:05');
    expect(timecode(65)).toBe('1:05');
    expect(timecode(599)).toBe('9:59');
    expect(timecode(3599)).toBe('59:59');
  });

  it('formats an hour and past it as H:MM:SS, padding the minutes', () => {
    expect(timecode(3600)).toBe('1:00:00');
    expect(timecode(3661)).toBe('1:01:01');
    expect(timecode(3725)).toBe('1:02:05');
    expect(timecode(7384)).toBe('2:03:04');
  });

  it('floors fractional seconds rather than rounding past the moment', () => {
    expect(timecode(65.9)).toBe('1:05');
  });

  it('refuses a negative or unreal number of seconds', () => {
    expect(() => timecode(-1)).toThrow(/whole number of seconds/);
    expect(() => timecode(NaN)).toThrow(/whole number of seconds/);
    expect(() => timecode(Infinity)).toThrow(/whole number of seconds/);
  });
});

describe('clipOffsets', () => {
  it('turns a tap into an offset and pulls the clip back by the lead-in', () => {
    const { clips, dropped } = clipOffsets(START, [moment({ id: 'm1', at: after(10) })]);
    expect(dropped).toEqual([]);
    expect(clips).toHaveLength(1);
    expect(clips[0].tapSeconds).toBe(600);
    expect(clips[0].startSeconds).toBe(600 - LEAD_IN_SECONDS);
    expect(clips[0].tapTimecode).toBe('10:00');
    expect(clips[0].timecode).toBe('9:40');
  });

  it('clamps the lead-in at the start of the recording rather than going negative', () => {
    const { clips } = clipOffsets(START, [moment({ id: 'm1', at: after(0, 5) })]);
    expect(clips[0].tapSeconds).toBe(5);
    expect(clips[0].startSeconds).toBe(0);
    expect(clips[0].timecode).toBe('0:00');
  });

  it('honours a caller-supplied lead-in, including zero', () => {
    const { clips } = clipOffsets(START, [moment({ id: 'm1', at: after(10) })], { leadInSeconds: 0 });
    expect(clips[0].startSeconds).toBe(600);
  });

  it('carries the slide and note through to the editor', () => {
    const { clips } = clipOffsets(START, [
      moment({ id: 'm1', at: after(12), kind: 'quote', slideIndex: 7, slideTitle: 'The 2 AM test', note: 'great line' }),
    ]);
    expect(clips[0]).toMatchObject({ kind: 'quote', slideIndex: 7, slideTitle: 'The 2 AM test', note: 'great line' });
  });

  it('returns clips oldest first even though moments arrive newest first', () => {
    const { clips } = clipOffsets(START, [
      moment({ id: 'm3', at: after(30) }),
      moment({ id: 'm2', at: after(20) }),
      moment({ id: 'm1', at: after(10) }),
    ]);
    expect(clips.map((c) => c.momentId)).toEqual(['m1', 'm2', 'm3']);
  });

  it('breaks a tie on two taps at the same second by id, so the order is stable', () => {
    const { clips } = clipOffsets(START, [
      moment({ id: 'mb', at: after(10) }),
      moment({ id: 'ma', at: after(10) }),
    ]);
    expect(clips.map((c) => c.momentId)).toEqual(['ma', 'mb']);
  });

  it('drops a tap from before the recording rolled, and says how early it was', () => {
    const early = new Date(Date.parse(START) - 90_000).toISOString();
    const { clips, dropped } = clipOffsets(START, [moment({ id: 'm1', at: early })]);
    expect(clips).toEqual([]);
    expect(dropped).toEqual([{ momentId: 'm1', reason: 'tapped 90s before the recording started' }]);
  });

  it('keeps a tap at the exact start of the recording', () => {
    const { clips, dropped } = clipOffsets(START, [moment({ id: 'm1', at: START })]);
    expect(dropped).toEqual([]);
    expect(clips[0].tapSeconds).toBe(0);
  });

  it('drops a tap past a known duration, and keeps one on the final second', () => {
    const moments = [moment({ id: 'late', at: after(61) }), moment({ id: 'edge', at: after(60) })];
    const { clips, dropped } = clipOffsets(START, moments, { durationMinutes: 60 });
    expect(clips.map((c) => c.momentId)).toEqual(['edge']);
    expect(dropped).toEqual([{ momentId: 'late', reason: 'tapped 60s after the recording ended' }]);
  });

  it('drops nothing for lateness when Zoom reported no duration', () => {
    for (const duration of [null, undefined, 0]) {
      const { clips, dropped } = clipOffsets(START, [moment({ id: 'm1', at: after(600) })], { durationMinutes: duration });
      expect(dropped).toEqual([]);
      expect(clips).toHaveLength(1);
    }
  });

  it('drops a moment whose timestamp cannot be read, and keeps the others', () => {
    const { clips, dropped } = clipOffsets(START, [
      moment({ id: 'bad', at: 'not a date' }),
      moment({ id: 'good', at: after(5) }),
    ]);
    expect(clips.map((c) => c.momentId)).toEqual(['good']);
    expect(dropped).toEqual([{ momentId: 'bad', reason: 'its timestamp could not be read' }]);
  });

  it('returns nothing at all when no moments were tapped', () => {
    expect(clipOffsets(START, [])).toEqual({ clips: [], dropped: [] });
  });

  it('refuses an unreadable recording start, because guessing one misplaces every clip', () => {
    expect(() => clipOffsets('not a date', [])).toThrow(/recording start time could not be read/);
  });

  it('refuses a negative lead-in', () => {
    expect(() => clipOffsets(START, [], { leadInSeconds: -5 })).toThrow(/zero or more seconds/);
  });

  it('is pure: the same input twice gives the same answer, and the input is not touched', () => {
    const moments = [moment({ id: 'm2', at: after(20) }), moment({ id: 'm1', at: after(10) })];
    const copy = JSON.parse(JSON.stringify(moments));
    const first = clipOffsets(START, moments);
    const second = clipOffsets(START, moments);
    expect(first).toEqual(second);
    expect(moments).toEqual(copy);
  });
});
