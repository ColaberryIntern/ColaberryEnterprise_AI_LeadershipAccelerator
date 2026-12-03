import {
  chooseRecording, chooseVideo, commentHtml, dueOn, errorLine, shortDate, timing, todoTitle, waitForTranscript,
  GIVE_UP_MS, SETTLE_MS, TRANSCRIPT_WAIT_MS, type RoomRecording,
} from '../handoffRules';

/** WL9.4 pure rules. The class is Mon Nov 30 2026, 6:30 to 7:30 PM Central (00:30 to 01:30 UTC Dec 1). */
const start = new Date('2026-12-01T00:30:00Z');
const end = new Date('2026-12-01T01:30:00Z');
const rec = (over: Partial<RoomRecording>): RoomRecording => ({ id: 8563379136, uuid: 'u-class', start_time: '2026-12-01T00:25:00Z', duration: 70, recording_files: [], ...over });

describe('chooseRecording: matched by time on the shared room', () => {
  it('picks the class over a pre-class test start and a later meeting on the same room', () => {
    const got = chooseRecording([
      rec({ uuid: 'u-test', start_time: '2026-12-01T00:10:00Z', duration: 8 }),
      rec({}),
      rec({ uuid: 'u-later', start_time: '2026-12-01T03:00:00Z', duration: 60 }),
    ], '856 337 9136', start, end);
    expect(got?.uuid).toBe('u-class');
    expect(got?.overlapMinutes).toBe(60);
  });
  it('ignores another room, a recording with no uuid, and an overlap under 10 minutes', () => {
    expect(chooseRecording([rec({ id: 111 })], '8563379136', start, end)).toBeNull();
    expect(chooseRecording([rec({ uuid: undefined })], '8563379136', start, end)).toBeNull();
    expect(chooseRecording([rec({ start_time: '2026-12-01T01:21:00Z', duration: 30 })], '8563379136', start, end)).toBeNull();
    expect(chooseRecording([], '8563379136', start, end)).toBeNull();
  });
  it('exactly 10 minutes of overlap counts', () => {
    expect(chooseRecording([rec({ start_time: '2026-12-01T01:20:00Z', duration: 30 })], '8563379136', start, end)?.overlapMinutes).toBe(10);
  });
});

describe('chooseVideo', () => {
  const mp4 = (recording_type: string, file_size: number) => ({ file_type: 'MP4', recording_type, download_url: `https://zoom/${recording_type}`, file_size });
  it('prefers screen share with speaker, else the largest MP4, never a non-MP4', () => {
    expect(chooseVideo([mp4('gallery_view', 900), mp4('shared_screen_with_speaker_view', 100)])?.recording_type).toBe('shared_screen_with_speaker_view');
    expect(chooseVideo([mp4('gallery_view', 900), mp4('speaker_view', 100)])?.recording_type).toBe('gallery_view');
    expect(chooseVideo([{ file_type: 'M4A', download_url: 'x' }, { file_type: 'TRANSCRIPT', download_url: 'y' }])).toBeNull();
    expect(chooseVideo([])).toBeNull();
  });
});

describe('timing and the transcript wait', () => {
  const at = (ms: number) => new Date(end.getTime() + ms);
  it('too early until 15 minutes after class, gives up after 48 hours', () => {
    expect(timing(at(SETTLE_MS - 1), end)).toBe('too_early');
    expect(timing(at(SETTLE_MS), end)).toBe('look');
    expect(timing(at(GIVE_UP_MS), end)).toBe('look');
    expect(timing(at(GIVE_UP_MS + 1), end)).toBe('give_up');
  });
  it('waits for a missing transcript for 6 hours, then posts the video alone', () => {
    expect(waitForTranscript(at(TRANSCRIPT_WAIT_MS - 1), end, false)).toBe(true);
    expect(waitForTranscript(at(TRANSCRIPT_WAIT_MS), end, false)).toBe(false);
    expect(waitForTranscript(at(0), end, true)).toBe(false);
  });
});

describe('to-do wording', () => {
  it('title, date and due date carry no timezone shift', () => {
    expect(shortDate('2026-12-07')).toBe('Dec 7, 2026');
    expect(todoTitle('2026-11-30')).toBe('Weekly Live Ep Nov 30, 2026: class video and transcript');
    expect(dueOn('2026-12-30')).toBe('2027-01-01');
  });
});

describe('commentHtml', () => {
  const base = { classTitle: 'Agents <live>', sessionDate: '2026-11-30', mentionSgids: ['sg1', 'sg2'], videoSgid: 'v1', shareUrl: 'https://zoom.us/rec/share/abc', vttSgid: 't1', textSgid: 't2', speakers: 2 };
  it('tags everyone, attaches video and both transcripts, escapes the title, and has no dashes', () => {
    const h = commentHtml(base);
    expect(h.match(/application\/vnd\.basecamp\.mention/g)).toHaveLength(2);
    expect(h).toContain('sgid="v1"');
    expect(h).toContain('sgid="t1"');
    expect(h).toContain('sgid="t2"');
    expect(h).toContain('2 speakers named');
    expect(h).toContain('Agents &lt;live&gt;');
    expect(h).not.toContain('zoom.us/rec');
    expect(h).not.toMatch(/[–—]/);
  });
  it('falls back to the Zoom link, and says so when there is no transcript', () => {
    const h = commentHtml({ ...base, videoSgid: null, vttSgid: null, textSgid: null });
    expect(h).toContain('href="https://zoom.us/rec/share/abc"');
    expect(h).toContain('video only');
  });
  it('says plainly when Zoom gave no video at all', () => {
    expect(commentHtml({ ...base, videoSgid: null, shareUrl: null })).toContain('did not provide a video');
  });
});

describe('errorLine', () => {
  it('keeps the class, drops URLs and tokens, and caps the length', () => {
    const e = Object.assign(new Error('GET https://api.zoom.us/x?access_token=abc123 failed Bearer xyz'), { error_class: 'UpstreamUnavailable' });
    const line = errorLine(e);
    expect(line.startsWith('UpstreamUnavailable: ')).toBe(true);
    expect(line).not.toContain('abc123');
    expect(line).not.toContain('xyz');
    expect(line).not.toContain('api.zoom.us');
    expect(errorLine(new Error('x'.repeat(500)))).toHaveLength(300);
  });
});
