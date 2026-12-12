import {
  CLIP_MAX_MS, CLIP_MIN_MS, MAX_SUGGESTIONS, adjustRefusal, buildClipSpec, captionsSrt, clipPromptMessages, confidenceOf,
  cutRefusal, isValidWindow, mediaStateOf, momentOffsets, normalizeClips, transcriptForPrompt,
} from '../clipRules';
import type { Segment } from '../transcriptRules';

/** BE5.3 clip rules: every window that leaves normalizeClips is inside the source and 30 to 90 seconds. */
const seg = (start_s: number, end_s: number, text = `words ${start_s}`): Segment => ({ start_s, end_s, speaker: null, text });
// A 10 minute video in 10 second segments.
const SEGMENTS: Segment[] = Array.from({ length: 60 }, (_, i) => seg(i * 10, i * 10 + 10));
const TEN_MIN = 600_000;
const ask = (start_s: number, end_s: number, hook = 'A hook', problem = 'A problem') => ({ start_s, end_s, hook, problem });

describe('BE5.3 normalizeClips: bounds', () => {
  it('keeps a good window, snapped to segment boundaries', () => {
    expect(normalizeClips([ask(63, 118)], SEGMENTS, TEN_MIN)).toEqual([{ start_ms: 60_000, end_ms: 120_000, hook: 'A hook', problem: 'A problem' }]);
  });

  it('never leaves the source: a window past the end is pulled inside, one before 0 starts at 0', () => {
    const [late] = normalizeClips([ask(580, 700)], SEGMENTS, TEN_MIN);
    expect(late.end_ms).toBeLessThanOrEqual(TEN_MIN);
    expect(late.end_ms - late.start_ms).toBeGreaterThanOrEqual(CLIP_MIN_MS);
    const [early] = normalizeClips([ask(-20, 40)], SEGMENTS, TEN_MIN);
    expect(early.start_ms).toBe(0);
  });

  it('too long is cut to 90 seconds, too short is grown to 30', () => {
    const [long] = normalizeClips([ask(100, 400)], SEGMENTS, TEN_MIN);
    expect(long.end_ms - long.start_ms).toBe(CLIP_MAX_MS);
    const [short] = normalizeClips([ask(200, 205)], SEGMENTS, TEN_MIN);
    expect(short.end_ms - short.start_ms).toBeGreaterThanOrEqual(CLIP_MIN_MS);
  });

  it('a source shorter than 30 seconds gives no clips at all', () => {
    expect(normalizeClips([ask(0, 20)], [seg(0, 20)], 20_000)).toEqual([]);
  });

  it('drops overlaps, empty text and nonsense times; keeps at most five, in the AI order', () => {
    const many = [ask(0, 40), ask(20, 60), ask(100, 140, ' '), ask(Number.NaN, 10), ask(300, 290),
      ...Array.from({ length: 8 }, (_, i) => ask(150 + i * 50, 190 + i * 50))];
    const out = normalizeClips(many, SEGMENTS, TEN_MIN);
    expect(out).toHaveLength(MAX_SUGGESTIONS);
    expect(out[0].start_ms).toBe(0);
    for (let i = 0; i < out.length; i += 1) for (let j = i + 1; j < out.length; j += 1) {
      expect(out[i].start_ms < out[j].end_ms && out[j].start_ms < out[i].end_ms).toBe(false);
    }
  });

  it('property: 500 random asks over random sources never produce an invalid window', () => {
    let seed = 7;
    const rand = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
    for (let n = 0; n < 500; n += 1) {
      const dur = Math.round(rand() * 400_000);
      const segs = Array.from({ length: Math.ceil(dur / 7000) }, (_, i) => seg(i * 7, Math.min(dur / 1000, i * 7 + 7)));
      const asks = Array.from({ length: 6 }, () => ask(rand() * 500 - 50, rand() * 500 - 50));
      for (const w of normalizeClips(asks, segs, dur)) expect(isValidWindow(w, dur)).toBe(true);
    }
  });

  it('isValidWindow, the final filter, refuses every invariant breach on its own', () => {
    expect(isValidWindow({ start_ms: 0, end_ms: 30_000 }, TEN_MIN)).toBe(true);
    expect(isValidWindow({ start_ms: 0, end_ms: 90_000 }, TEN_MIN)).toBe(true);
    expect(isValidWindow({ start_ms: 0, end_ms: 90_001 }, TEN_MIN)).toBe(false);
    expect(isValidWindow({ start_ms: 0, end_ms: 29_999 }, TEN_MIN)).toBe(false);
    expect(isValidWindow({ start_ms: -1, end_ms: 40_000 }, TEN_MIN)).toBe(false);
    // A valid 30 s length that ends 1 ms past the video: only the end bound refuses it.
    expect(isValidWindow({ start_ms: 570_001, end_ms: 600_001 }, TEN_MIN)).toBe(false);
    expect(isValidWindow({ start_ms: 0.5, end_ms: 40_000 }, TEN_MIN)).toBe(false);
  });

  it('hook and problem are single-spaced and capped', () => {
    const [w] = normalizeClips([ask(0, 40, ` A  ${'h'.repeat(300)}`, 'p\n\nq')], SEGMENTS, TEN_MIN);
    expect(w.hook.length).toBe(200);
    expect(w.problem).toBe('p q');
  });
});

describe('BE5.3 review adjust', () => {
  it('refuses a window outside the video or outside 30 to 90 seconds, says why, never fits it silently', () => {
    expect(adjustRefusal(0, 45_000, TEN_MIN)).toBeNull();
    expect(adjustRefusal(-1, 45_000, TEN_MIN)).toMatch(/inside the video/);
    expect(adjustRefusal(580_000, 610_000, TEN_MIN)).toMatch(/inside the video/);
    expect(adjustRefusal(0, 29_999, TEN_MIN)).toMatch(/30 to 90/);
    expect(adjustRefusal(0, 90_001, TEN_MIN)).toMatch(/30 to 90/);
    expect(adjustRefusal(0.5, 45_000, TEN_MIN)).toMatch(/whole/);
  });
});

describe('BE5.3 marked moments', () => {
  const start = new Date('2026-12-08T01:00:00Z');
  const moments = [
    { at: '2026-12-08T01:05:00Z', kind: 'highlight', note: 'agents split the inbox', slideTitle: 'Split' },
    { at: '2026-12-08T00:55:00Z', kind: 'highlight', note: 'before recording', slideTitle: null },
    { at: '2026-12-08T03:00:00Z', kind: 'highlight', note: 'after the end', slideTitle: null },
    { at: 'not a date', kind: 'highlight', note: null, slideTitle: null },
  ];

  it('maps moments inside the recording to offsets and drops the rest', () => {
    expect(momentOffsets(moments, start, TEN_MIN)).toEqual([{ offset_ms: 300_000, label: 'highlight: Split: agents split the inbox' }]);
  });

  it('no recording start (an upload) or no moments: confidence is lower', () => {
    expect(momentOffsets(moments, null, TEN_MIN)).toEqual([]);
    expect(confidenceOf([])).toBe('lower');
    expect(confidenceOf(momentOffsets(moments, start, TEN_MIN))).toBe('normal');
  });

  it('the prompt carries the moments, or says there are none; the transcript is cut to its budget', () => {
    const none = clipPromptMessages(SEGMENTS, [], TEN_MIN)[1].content;
    expect(none).toContain('(none: pick from the transcript alone)');
    const some = clipPromptMessages(SEGMENTS, [{ offset_ms: 300_000, label: 'highlight' }], TEN_MIN)[1].content;
    expect(some).toContain('- 300s highlight');
    expect(transcriptForPrompt(SEGMENTS, 100).length).toBeLessThanOrEqual(100);
  });
});

describe('BE5.3 clip spec and media state', () => {
  const w = { start_ms: 15_000, end_ms: 55_000, hook: 'Hook', problem: 'Problem' };

  it('captions are relative to the clip start and clipped to it; the script is the spoken text', () => {
    const spec = buildClipSpec(w, SEGMENTS);
    expect(spec).toMatchObject({ source_start: '00:15', source_end: '00:55', duration_s: 40, hook: 'Hook', problem: 'Problem' });
    expect(spec.captions[0]).toEqual({ start_ms: 0, end_ms: 5_000, text: 'words 10' });
    expect(spec.captions[spec.captions.length - 1]).toEqual({ start_ms: 35_000, end_ms: 40_000, text: 'words 50' });
    expect(spec.script).toBe('words 10 words 20 words 30 words 40 words 50');
    expect(captionsSrt(spec)).toContain('1\n00:00:00,000 --> 00:00:05,000\nwords 10\n');
  });

  it('only a cut is ready media; a spec alone, a queue or a failure leaves the slot needing media', () => {
    expect(mediaStateOf('spec_only')).toBe('needs_media');
    expect(mediaStateOf('queued')).toBe('needs_media');
    expect(mediaStateOf('failed')).toBe('needs_media');
    expect(mediaStateOf(null)).toBe('needs_media');
    expect(mediaStateOf('cut')).toBe('ready');
  });

  it('a cut must pass LinkedIn video validation', () => {
    expect(cutRefusal({ mime: 'video/mp4', byteSize: 5_000_000, durationMs: 45_000 })).toBeNull();
    expect(cutRefusal({ mime: 'video/quicktime', byteSize: 5_000_000, durationMs: 45_000 })).toMatch(/MP4/);
    expect(cutRefusal({ mime: 'video/mp4', byteSize: 0, durationMs: 45_000 })).toMatch(/Empty/);
    expect(cutRefusal({ mime: 'video/mp4', byteSize: 10 * 1024 ** 3, durationMs: 45_000 })).toMatch(/MB/);
    expect(cutRefusal({ mime: 'video/mp4', byteSize: 5_000_000, durationMs: null })).toMatch(/Duration/);
  });
});
