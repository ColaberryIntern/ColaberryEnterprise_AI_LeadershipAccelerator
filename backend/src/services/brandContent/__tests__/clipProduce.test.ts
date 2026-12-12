import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { acceptClip, suggestClips } from '../clipSuggest';
import { CutError, MAX_CUT_ATTEMPTS, RUN_MAX_CUTS, STALE_CUT_MS, cutArgs, ffmpegCutter, probeCut, processCut, runClipCuts, type ProduceDeps } from '../clipProduce';
import { clipDeps, clipProgram, memoryClipStore } from './fixtures/clipFakes';
import { MP4_VIDEO } from './fixtures/transcriptFakes';

/** BE5.3 clip producer: behind clip_cutter_enabled (off by default), one at a time, with a timeout and LinkedIn validation. */
beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => { jest.restoreAllMocks(); });

const ON = clipProgram({ clip_cutter_enabled: true });
const OFF = clipProgram();
const NOW = new Date('2026-12-14T15:00:00Z');

async function queuedClips(n = 1) {
  const store = memoryClipStore();
  const d = clipDeps(store);
  const { clips } = await suggestClips(ON, MP4_VIDEO, d);
  for (const c of clips.slice(0, n)) await acceptClip(ON, c.id, null, d);
  return { store, clips };
}

function produceDeps(store: ReturnType<typeof memoryClipStore>, over: Partial<ProduceDeps> & { program?: ReturnType<typeof clipProgram> } = {}) {
  const { program = ON, ...rest } = over;
  const calls = { cut: 0, stored: 0 };
  const d: ProduceDeps = {
    store,
    programFor: async () => program,
    cutter: { cut: async () => { calls.cut += 1; return Buffer.from('mp4 bytes'); } },
    mediaPath: (k) => `/media/${k}`,
    probe: () => ({ mime: 'video/mp4', durationMs: 50_000 }),
    storeCut: async () => { calls.stored += 1; return { storage_key: 'media/b/cut.mp4', byte_size: 2_000_000, duration_ms: 50_000, sha256: 'f'.repeat(64) }; },
    now: () => NOW,
    ...rest,
  };
  return { d, calls };
}

describe('runClipCuts', () => {
  it('cutter on, with a fixture cutter: the clip is cut, the derived asset points at the cut and is no longer spec only', async () => {
    const { store, clips } = await queuedClips();
    const { d, calls } = produceDeps(store);
    expect(await runClipCuts(d)).toMatchObject({ cut: 1, worked: 1 });
    const row = store.rows.get(clips[0].id);
    expect(row).toMatchObject({ produce_status: 'cut', produce_error: null, produce_attempts: 1 });
    expect(store.derived.get(row?.derived_asset_id as string)).toMatchObject({ kind: 'file', storage_key: 'media/b/cut.mp4', metadata: { clip: { spec_only: false } } });
    expect(calls).toEqual({ cut: 1, stored: 1 });
    expect((await runClipCuts(d)).worked).toBe(0);
  });

  it('cutter turned off after the clip was queued: nothing is cut, the clip goes back to its spec', async () => {
    const { store, clips } = await queuedClips();
    const { d, calls } = produceDeps(store, { program: OFF });
    await runClipCuts(d);
    expect(store.rows.get(clips[0].id)).toMatchObject({ produce_status: 'spec_only', produce_error: 'CutterOff' });
    expect(calls.cut).toBe(0);
  });

  it('one at a time and at most RUN_MAX_CUTS a run; the rest wait for the next tick', async () => {
    const { store } = await queuedClips(3);
    const extra = [...store.rows.values()][0];
    store.rows.set('c-extra', { ...extra, id: 'c-extra', start_ms: 400_000, end_ms: 440_000 });
    let running = 0;
    let most = 0;
    const { d } = produceDeps(store, { cutter: { cut: async () => { running += 1; most = Math.max(most, running); await new Promise((r) => setTimeout(r, 5)); running -= 1; return Buffer.from('x'); } } });
    const out = await runClipCuts(d);
    expect(store.rows.size).toBeGreaterThan(RUN_MAX_CUTS);
    expect(out.worked).toBe(RUN_MAX_CUTS);
    expect([...store.rows.values()].filter((r) => r.produce_status === 'queued')).toHaveLength(1);
    expect(most).toBe(1);
  });

  it('a cut that fails LinkedIn validation is never ready: it is retried, then failed after the last attempt', async () => {
    const { store, clips } = await queuedClips();
    const { d, calls } = produceDeps(store, { probe: () => ({ mime: 'video/quicktime', durationMs: 50_000 }) });
    for (let i = 1; i < MAX_CUT_ATTEMPTS; i += 1) {
      await runClipCuts(d);
      expect(store.rows.get(clips[0].id)).toMatchObject({ produce_status: 'queued', produce_error: 'CutRejected' });
    }
    await runClipCuts(d);
    expect(store.rows.get(clips[0].id)).toMatchObject({ produce_status: 'failed', produce_attempts: MAX_CUT_ATTEMPTS });
    expect(store.derived.get(store.rows.get(clips[0].id)?.derived_asset_id as string)?.metadata).toMatchObject({ clip: { spec_only: true } });
    // Checked before storing: a refused cut leaves no file behind.
    expect(calls.stored).toBe(0);
  });

  it('a cut timeout is a CutTimeout failure, never a throw out of the worker', async () => {
    const { store, clips } = await queuedClips();
    const { d } = produceDeps(store, { cutter: { cut: async () => { throw new CutError('ffmpeg did not finish', 'CutTimeout'); } } });
    await expect(runClipCuts(d)).resolves.toMatchObject({ cut: 0, worked: 1 });
    expect(store.rows.get(clips[0].id)).toMatchObject({ produce_status: 'queued', produce_error: 'CutTimeout' });
  });

  it('a cut left running by a dead worker is requeued 30 minutes later', async () => {
    const { store, clips } = await queuedClips();
    const row = store.rows.get(clips[0].id);
    Object.assign(row as object, { produce_status: 'cutting', produce_attempts: 1, updated_at: new Date(NOW.getTime() - STALE_CUT_MS - 1) });
    const { d } = produceDeps(store);
    expect((await runClipCuts(d)).stale).toBe(1);
    expect(store.rows.get(clips[0].id)?.produce_status).toBe('cut');
  });

  it('a clip with no spec is a ContractViolation, not a crash', async () => {
    const { store, clips } = await queuedClips();
    const row = store.rows.get(clips[0].id);
    const { d } = produceDeps(store);
    expect(await processCut({ ...(row as NonNullable<typeof row>), spec: null }, d)).toBe('queued');
    expect(store.rows.get(clips[0].id)?.produce_error).toBe('ContractViolation');
  });
});

describe('ffmpegCutter', () => {
  const input = { sourcePath: '/media/v.mp4', startMs: 60_000, endMs: 110_000, captions: '1\n00:00:00,000 --> 00:00:05,000\nHello\n' };

  it('argument array, no shell: seek, duration, burned captions, H.264 MP4 with faststart', () => {
    const args = cutArgs(input, '/tmp/x/captions.srt', '/tmp/x/clip.mp4');
    expect(args).toEqual(expect.arrayContaining(['-ss', '60', '-i', '/media/v.mp4', '-t', '50', '-vf', "subtitles='/tmp/x/captions.srt'", '-c:v', 'libx264', '-movflags', '+faststart']));
    expect(args[args.length - 1]).toBe('/tmp/x/clip.mp4');
    expect(cutArgs({ ...input, captions: '' }, null, 'o.mp4')).not.toContain('-vf');
    expect(cutArgs(input, 'C:\\tmp\\captions.srt', 'o.mp4')).toContain("subtitles='C\\:/tmp/captions.srt'");
  });

  it('probeCut reads the container and duration from the bytes; anything else is not an MP4', () => {
    expect(probeCut(Buffer.from('not a video at all'))).toEqual({ mime: 'application/octet-stream', durationMs: null });
  });

  it('timeout: a killed ffmpeg is a CutTimeout with the limit passed through, and the temp folder is removed', async () => {
    let dir = '';
    let limit = 0;
    const cutter = ffmpegCutter(async (_cmd, args, timeoutMs) => {
      limit = timeoutMs;
      dir = path.dirname(args[args.length - 1]);
      throw Object.assign(new Error('killed'), { killed: true });
    }, 1234);
    await expect(cutter.cut(input)).rejects.toMatchObject({ error_class: 'CutTimeout' });
    expect(limit).toBe(1234);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('any other ffmpeg failure is a MediaError, and the temp folder is still removed', async () => {
    let dir = '';
    const cutter = ffmpegCutter(async (_cmd, args) => { dir = path.dirname(args[args.length - 1]); throw new Error('bad input'); });
    await expect(cutter.cut(input)).rejects.toMatchObject({ error_class: 'MediaError' });
    expect(fs.existsSync(dir)).toBe(false);
  });

  // Runs the real ffmpeg on a generated fixture where ffmpeg is installed (locally, and in the backend image).
  let hasFfmpeg = false;
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); hasFfmpeg = true; } catch { hasFfmpeg = false; }
  (hasFfmpeg ? it : it.skip)('real ffmpeg: cuts a 35 second captioned MP4 from a generated 60 second fixture', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-fixture-'));
    try {
      const src = path.join(dir, 'source.mp4');
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440',
        '-t', '60', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-y', src], { timeout: 60_000 });
      const bytes = await ffmpegCutter().cut({ sourcePath: src, startMs: 10_000, endMs: 45_000, captions: '1\n00:00:00,000 --> 00:00:04,000\nSplit the work\n' });
      expect(bytes.subarray(4, 8).toString('latin1')).toBe('ftyp');
      const facts = probeCut(bytes);
      expect(facts.mime).toBe('video/mp4');
      expect(Math.abs((facts.durationMs ?? 0) - 35_000)).toBeLessThan(1000);
      const out = path.join(dir, 'out.mp4');
      fs.writeFileSync(out, bytes);
      const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString().trim();
      expect(Math.abs(Number(probe) - 35)).toBeLessThan(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
