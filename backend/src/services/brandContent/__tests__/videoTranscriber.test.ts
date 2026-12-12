import fs from 'fs';
import os from 'os';
import path from 'path';
import { TranscribeError } from '../../hire/hireVideoTranscribe';
import { WHISPER_MAX_BYTES } from '../transcriptRules';
import { whisperRunner } from '../videoTranscriber';

/**
 * BE5.2 whisper runner: ffmpeg and OpenAI are fakes. Checks the size gate before any upload, the error classes,
 * the response contract, and that the temp folder is always removed.
 */
const tempDirs = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('brand-transcript-'));

/** A fake ffmpeg that writes `bytes` to the output path (the last argument). */
const ffmpegWriting = (bytes: number) => jest.fn(async (_cmd: string, args: readonly string[]) => {
  fs.writeFileSync(args[args.length - 1], Buffer.alloc(bytes));
  return '';
});

let before: string[];
beforeEach(() => { before = tempDirs(); });
afterEach(() => expect(tempDirs().filter((d) => !before.includes(d))).toEqual([]));

it('happy path: extracts the audio with an argument array, calls whisper with that file, returns segments', async () => {
  const run = ffmpegWriting(1000);
  const call = jest.fn(async (file: string) => {
    expect(path.basename(file)).toBe('audio.mp3');
    return { duration: 12.5, segments: [{ start: 0, end: 2, text: 'Hi.' }], text: 'Hi.' };
  });
  const out = await whisperRunner(call, run)('/media/x.mp4');
  expect(out).toEqual({ duration: 12.5, segments: [{ start: 0, end: 2, text: 'Hi.' }] });
  expect(run).toHaveBeenCalledWith('ffmpeg', expect.arrayContaining(['-i', '/media/x.mp4', '-vn']), expect.any(Number));
});

it('audio over 25 MB is refused as TooLong before any upload (boundary)', async () => {
  const call = jest.fn();
  await expect(whisperRunner(call, ffmpegWriting(WHISPER_MAX_BYTES + 1))('/media/x.mp4')).rejects.toMatchObject({ error_class: 'TooLong' });
  expect(call).not.toHaveBeenCalled();
});

it('audio of exactly 25 MB is sent (boundary)', async () => {
  const call = jest.fn(async () => ({ duration: 1, segments: [] }));
  await whisperRunner(call, ffmpegWriting(WHISPER_MAX_BYTES))('/media/x.mp4');
  expect(call).toHaveBeenCalledTimes(1);
});

it('ffmpeg failure is a MediaError', async () => {
  const run = jest.fn(async () => { throw new Error('exit 1'); });
  await expect(whisperRunner(jest.fn(), run)('/media/x.mp4')).rejects.toMatchObject({ error_class: 'MediaError' });
});

it.each([
  [429, 'RateLimitError'],
  [401, 'AuthError'],
  [503, 'UpstreamUnavailable'],
])('an OpenAI %i becomes %s', async (status, errorClass) => {
  const call = jest.fn(async () => { throw Object.assign(new Error('x'), { status }); });
  await expect(whisperRunner(call, ffmpegWriting(10))('/media/x.mp4')).rejects.toMatchObject({ error_class: errorClass });
});

it('a response with the wrong shape is a ContractViolation, never a half-read transcript', async () => {
  const call = jest.fn(async () => ({ text: 'no duration' }));
  const err = await whisperRunner(call, ffmpegWriting(10))('/media/x.mp4').catch((e) => e);
  expect(err).toBeInstanceOf(TranscribeError);
  expect(err.error_class).toBe('ContractViolation');
});
