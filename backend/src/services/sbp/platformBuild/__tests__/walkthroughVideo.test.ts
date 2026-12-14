/**
 * The walkthrough contract: what is accepted as a video, and what is refused.
 *
 * These are the checks that stand between a build and a client watching a black rectangle, so
 * each refusal is tested for the REASON it gives, not only for refusing: "not base64" and "not
 * an mp4" send an operator to two different places.
 */
import {
  checkWalkthroughVideo, decodeBase64Strict, looksLikeMp4, walkthroughFiles,
  PLATFORM_BUILD_MAX_VIDEO_BYTES, PLATFORM_BUILD_MAX_CAPTIONS_BYTES,
  WALKTHROUGH_VIDEO_PATH, WALKTHROUGH_CAPTIONS_PATH,
} from '../walkthroughVideo';

/** The first 12 bytes of a real mp4: a box size, then `ftyp`, then a brand. */
function mp4(payloadBytes = 64): Buffer {
  const head = Buffer.from([0, 0, 0, 0x18]);
  const ftyp = Buffer.from('ftypisom', 'latin1');
  return Buffer.concat([head, ftyp, Buffer.alloc(Math.max(4, payloadBytes - 12), 7)]);
}

const VTT = 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:05.000\nThis is what we are building.\n';

describe('looksLikeMp4', () => {
  it('accepts a buffer carrying ftyp at offset 4', () => {
    expect(looksLikeMp4(mp4())).toBe(true);
  });

  it('refuses a buffer with ftyp anywhere else, so a name cannot vouch for content', () => {
    expect(looksLikeMp4(Buffer.from('ftypisomAAAAAAAA', 'latin1'))).toBe(false);
  });

  it('refuses something too short to hold a box header at all', () => {
    expect(looksLikeMp4(Buffer.from('ftyp', 'latin1'))).toBe(false);
  });

  it('refuses an HTML page that was uploaded under the video name', () => {
    expect(looksLikeMp4(Buffer.from('<!doctype html><html></html>', 'utf8'))).toBe(false);
  });
});

describe('decodeBase64Strict', () => {
  it('round-trips real base64', () => {
    const b = mp4();
    expect(decodeBase64Strict(b.toString('base64'))?.equals(b)).toBe(true);
  });

  it('refuses characters that are not base64 at all', () => {
    expect(decodeBase64Strict('AAAA$$$$BBBB')).toBeNull();
  });

  // 2026-12-14: the case above is stopped by the character check, so deleting the round-trip
  // comparison broke nothing. These three pass the character check and are caught only by it.
  // Node decodes what it can and silently drops the rest, which is how a truncated upload
  // becomes a short file that still looks like a success.
  it('refuses base64 that decodes but does not encode back, which is a truncated upload', () => {
    for (const bad of ['AAAAA', 'AAAA=', 'AA']) {
      expect(decodeBase64Strict(bad)).toBeNull();
    }
  });

  it('refuses empty and whitespace-only input', () => {
    expect(decodeBase64Strict('')).toBeNull();
    expect(decodeBase64Strict('   \n ')).toBeNull();
  });

  it('tolerates the line breaks a shell pipeline adds', () => {
    const b = mp4();
    const wrapped = b.toString('base64').replace(/(.{20})/g, '$1\n');
    expect(decodeBase64Strict(wrapped)?.equals(b)).toBe(true);
  });
});

describe('checkWalkthroughVideo', () => {
  it('accepts an mp4 with captions and reports the DECODED size, not the base64 size', () => {
    const b = mp4(400);
    const v = checkWalkthroughVideo(b.toString('base64'), VTT);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.upload.bytes).toBe(b.length);
    expect(v.upload.bytes).toBeLessThan(b.toString('base64').length);
    expect(v.upload.captions).toBe(VTT);
  });

  it('accepts an mp4 with no captions', () => {
    const v = checkWalkthroughVideo(mp4().toString('base64'), null);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.upload.captions).toBeNull();
  });

  it('treats empty captions as no captions rather than as a broken file', () => {
    const v = checkWalkthroughVideo(mp4().toString('base64'), '   ');
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.upload.captions).toBeNull();
  });

  it('refuses a missing video, naming the path', () => {
    const v = checkWalkthroughVideo(null, null);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.problems).toEqual([{ path: WALKTHROUGH_VIDEO_PATH, problem: 'no walkthrough video was uploaded' }]);
  });

  it('refuses bytes that are not base64, and says so rather than saying "not an mp4"', () => {
    const v = checkWalkthroughVideo('not base64 at all !!!', null);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.problems.map((p) => p.problem)).toEqual(['the walkthrough video is not valid base64']);
  });

  it('refuses valid base64 that decodes into something that is not a video', () => {
    const v = checkWalkthroughVideo(Buffer.from('<html></html>', 'utf8').toString('base64'), null);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.problems.map((p) => p.problem)).toEqual(['the walkthrough video is not an mp4']);
  });

  it('refuses a video over the ceiling, and the message names both sizes', () => {
    const big = mp4(PLATFORM_BUILD_MAX_VIDEO_BYTES + 100);
    const v = checkWalkthroughVideo(big.toString('base64'), null);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.problems[0].problem).toContain(String(big.length));
    expect(v.problems[0].problem).toContain(String(PLATFORM_BUILD_MAX_VIDEO_BYTES));
  });

  // 2026-12-14: every size test above measures itself against the constant, so raising the
  // constant raised the tests with it and nothing failed. The ceiling is the whole reason a
  // video can live in a JSONB text column at all, so it is pinned to a number here.
  it('holds the ceiling at 40 MB, which is the reason base64 in a text column is safe', () => {
    expect(PLATFORM_BUILD_MAX_VIDEO_BYTES).toBe(40_000_000);
    expect(PLATFORM_BUILD_MAX_CAPTIONS_BYTES).toBe(200_000);
    const over = mp4(40_000_001);
    expect(checkWalkthroughVideo(over.toString('base64'), null).ok).toBe(false);
  });

  it('accepts a video exactly at the ceiling: the limit is a limit, not a fence post', () => {
    const exact = mp4(PLATFORM_BUILD_MAX_VIDEO_BYTES);
    expect(exact.length).toBe(PLATFORM_BUILD_MAX_VIDEO_BYTES);
    expect(checkWalkthroughVideo(exact.toString('base64'), null).ok).toBe(true);
  });

  it('refuses captions that are not WebVTT', () => {
    const v = checkWalkthroughVideo(mp4().toString('base64'), '1\n00:00 --> 00:05\nhello\n');
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.problems).toEqual([{ path: WALKTHROUGH_CAPTIONS_PATH, problem: 'captions are not WebVTT (the file must start with WEBVTT)' }]);
  });

  it('refuses captions over their ceiling', () => {
    const huge = `WEBVTT\n${'x'.repeat(PLATFORM_BUILD_MAX_CAPTIONS_BYTES)}`;
    const v = checkWalkthroughVideo(mp4().toString('base64'), huge);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.problems[0].path).toBe(WALKTHROUGH_CAPTIONS_PATH);
  });

  it('reports EVERY problem at once, so one fix list comes back rather than a queue', () => {
    const v = checkWalkthroughVideo(Buffer.from('nope', 'utf8').toString('base64'), 'not vtt');
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.problems.map((p) => p.path).sort()).toEqual([WALKTHROUGH_CAPTIONS_PATH, WALKTHROUGH_VIDEO_PATH]);
  });
});

describe('walkthroughFiles', () => {
  it('stores the video base64 under its path, and omits captions when there are none', () => {
    const b = mp4();
    const files = walkthroughFiles({ video: b, bytes: b.length, captions: null });
    expect(Object.keys(files)).toEqual([WALKTHROUGH_VIDEO_PATH]);
    expect(Buffer.from(files[WALKTHROUGH_VIDEO_PATH], 'base64').equals(b)).toBe(true);
  });

  it('stores captions as text, not base64, so the player can read them straight out', () => {
    const b = mp4();
    const files = walkthroughFiles({ video: b, bytes: b.length, captions: VTT });
    expect(files[WALKTHROUGH_CAPTIONS_PATH]).toBe(VTT);
  });
});
