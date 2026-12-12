import fs from 'fs';
import os from 'os';
import path from 'path';
import { execRunner, type Runner } from '../hire/hireVideoTranscode';
import { ingestFileBytes } from '../media/mediaAssetService';
import { Mp4ParseError, looksLikeMp4, probeMp4 } from '../media/mp4Probe';
import { captionsSrt, cutRefusal, type ClipSpec } from './clipRules';
import { sqlClipStore, type ClipRow, type ClipStore, type CutFile } from './clipStore';
import { mediaPathOf } from './mediaTranscripts';
import { sequelizeProgramStore, type ProgramView } from './programStore';

/**
 * The clip producer (BE5.3, M0 Q6). Behind the program setting clip_cutter_enabled, OFF by default: with it off an
 * accepted clip's output is its clip spec and it never reaches this file. With it on, an accepted clip from an
 * uploaded file is queued here and cut by the ffmpeg already in the backend image.
 *
 * ONE AT A TIME: the BrandTranscripts cron calls runClipCuts after the transcripts; it claims one clip with
 * FOR UPDATE SKIP LOCKED, cuts it, and only then claims the next, up to RUN_MAX_CUTS or RUN_BUDGET_MS.
 * Every ffmpeg run has CUT_TIMEOUT_MS; a timeout kills the process (execFile) and is a CutTimeout.
 * The cut must pass LinkedIn's video limits (clipRules.cutRefusal) or it is a failed cut, never a ready one. It is
 * checked from its own bytes BEFORE it is stored, so a refused or retried cut leaves no orphan file behind.
 *
 * Retries: a failed cut goes back to queued until MAX_CUT_ATTEMPTS, then stays failed with its error class for
 * Ali to see; the spec stays usable for a hand cut. A cut left 'cutting' by a dead worker is requeued (or failed
 * after the last attempt) STALE_CUT_MS later. The temp folder is always removed. Never throws.
 */
export const CUT_TIMEOUT_MS = 4 * 60_000;
export const MAX_CUT_ATTEMPTS = 3;
export const RUN_MAX_CUTS = 3;
export const RUN_BUDGET_MS = 6 * 60_000;
export const STALE_CUT_MS = 30 * 60_000;

export interface CutInput { sourcePath: string; startMs: number; endMs: number; captions: string }

/** The interface the cutter sits behind, so a test (or a later service) can replace ffmpeg. */
export interface ClipCutter { cut(input: CutInput): Promise<Buffer> }

export class CutError extends Error {
  constructor(message: string, readonly error_class: string) { super(message); this.name = 'CutError'; }
}

/** A path inside a quoted filter argument: forward slashes, the drive colon escaped. Our temp paths never hold a quote. */
const filterPath = (p: string) => {
  if (p.includes("'")) throw new CutError('Caption path has a quote', 'MediaError');
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
};

export function cutArgs(input: CutInput, srtPath: string | null, out: string): string[] {
  const args = ['-hide_banner', '-loglevel', 'error', '-ss', String(input.startMs / 1000), '-i', input.sourcePath,
    '-t', String((input.endMs - input.startMs) / 1000)];
  if (srtPath) args.push('-vf', `subtitles='${filterPath(srtPath)}'`);
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart', '-y', out);
  return args;
}

/** ffmpeg with an argument array (no shell), a hard timeout and a temp folder that is always removed. */
export function ffmpegCutter(run: Runner = execRunner, timeoutMs = CUT_TIMEOUT_MS): ClipCutter {
  return {
    async cut(input) {
      const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'brand-clip-'));
      try {
        const srt = input.captions.trim() ? path.join(dir, 'captions.srt') : null;
        if (srt) await fs.promises.writeFile(srt, input.captions, 'utf8');
        const out = path.join(dir, 'clip.mp4');
        try {
          await run('ffmpeg', cutArgs(input, srt, out), timeoutMs);
        } catch (err) {
          const killed = (err as { killed?: boolean })?.killed === true;
          throw new CutError(killed ? `ffmpeg did not finish in ${Math.round(timeoutMs / 1000)} seconds` : 'ffmpeg could not cut the clip',
            killed ? 'CutTimeout' : 'MediaError');
        }
        return await fs.promises.readFile(out);
      } finally {
        await fs.promises.rm(dir, { recursive: true, force: true });
      }
    },
  };
}

/** What the cut's own bytes say it is: the container and its duration (null when unreadable). */
export interface CutFacts { mime: string; durationMs: number | null }

export function probeCut(bytes: Buffer): CutFacts {
  if (!looksLikeMp4(bytes)) return { mime: 'application/octet-stream', durationMs: null };
  try {
    return { mime: 'video/mp4', durationMs: probeMp4(bytes).durationMs };
  } catch (err) {
    if (err instanceof Mp4ParseError) return { mime: 'video/mp4', durationMs: null };
    throw err;
  }
}

export interface ProduceDeps {
  store: ClipStore;
  programFor: (brandId: string) => Promise<ProgramView | null>;
  cutter: ClipCutter;
  mediaPath: (storageKey: string) => string;
  /** Reads the cut's facts from its bytes, before anything is stored. */
  probe: (bytes: Buffer) => CutFacts;
  /** Stores a cut that already passed the checks. */
  storeCut: (brandId: string, bytes: Buffer) => Promise<CutFile>;
  now: () => Date;
}

export const defaultProduceDeps = (): ProduceDeps => ({
  store: sqlClipStore,
  programFor: (b) => sequelizeProgramStore.getByBrand(b),
  cutter: ffmpegCutter(),
  mediaPath: mediaPathOf,
  probe: probeCut,
  storeCut: async (brandId, bytes) => {
    const ing = await ingestFileBytes(brandId, bytes, 'video/mp4');
    return { storage_key: ing.storageKey, byte_size: ing.byteSize, duration_ms: ing.durationMs ?? 0, sha256: ing.sha256 };
  },
  now: () => new Date(),
});

type CutOutcome = { kind: 'cut' } | { kind: 'spec_only'; error_class: string } | { kind: 'failed'; error_class: string };

async function cutOne(row: ClipRow, d: ProduceDeps): Promise<CutOutcome> {
  const program = await d.programFor(row.brand_id);
  if (!program || program.fields.clip_cutter_enabled !== true) return { kind: 'spec_only', error_class: 'CutterOff' };
  const src = await d.store.source(row.brand_id, row.source_asset_id);
  if (!src || src.archived || src.kind !== 'file' || !src.storage_key) return { kind: 'spec_only', error_class: 'NotCuttable' };
  if (!row.derived_asset_id || !row.spec) return { kind: 'failed', error_class: 'ContractViolation' };
  const spec = row.spec as ClipSpec;
  const bytes = await d.cutter.cut({ sourcePath: d.mediaPath(src.storage_key), startMs: row.start_ms, endMs: row.end_ms, captions: captionsSrt(spec) });
  const facts = d.probe(bytes);
  const refusal = cutRefusal({ mime: facts.mime, byteSize: bytes.length, durationMs: facts.durationMs });
  if (refusal) {
    log('error', 'brand_clip_cut_rejected', { brand_id: row.brand_id, clip_id: row.id, reason: refusal }, 'CutRejected');
    return { kind: 'failed', error_class: 'CutRejected' };
  }
  await d.store.finishCut(row, await d.storeCut(row.brand_id, bytes));
  return { kind: 'cut' };
}

/** Works one claimed clip to a stored end state. Never throws. */
export async function processCut(row: ClipRow, d: ProduceDeps): Promise<'cut' | 'spec_only' | 'queued' | 'failed'> {
  const started = Date.now();
  let outcome: CutOutcome;
  try {
    outcome = await cutOne(row, d);
  } catch (err) {
    outcome = { kind: 'failed', error_class: err instanceof CutError ? err.error_class : 'UpstreamUnavailable' };
    log('error', 'brand_clip_cut_error', { brand_id: row.brand_id, clip_id: row.id, message: (err as Error)?.message?.slice(0, 200) }, outcome.error_class);
  }
  let status: 'cut' | 'spec_only' | 'queued' | 'failed' = outcome.kind;
  try {
    if (outcome.kind === 'spec_only') await d.store.saveCut(row.id, { produce_status: 'spec_only', produce_error: outcome.error_class });
    if (outcome.kind === 'failed') {
      status = row.produce_attempts >= MAX_CUT_ATTEMPTS ? 'failed' : 'queued';
      await d.store.saveCut(row.id, { produce_status: status, produce_error: outcome.error_class });
    }
  } catch (err) {
    log('error', 'brand_clip_cut_save_failed', { clip_id: row.id, message: (err as Error)?.message?.slice(0, 200) }, 'DatabaseError');
  }
  log(status === 'failed' ? 'error' : 'info', 'brand_clip_cut', { brand_id: row.brand_id, clip_id: row.id, status, attempts: row.produce_attempts, duration_ms: Date.now() - started },
    'error_class' in outcome && status !== 'spec_only' ? outcome.error_class : undefined);
  return status;
}

/** One cron tick: requeue stale cuts, then cut queued clips one at a time within the run's limits. */
export async function runClipCuts(d: ProduceDeps = defaultProduceDeps()): Promise<{ cut: number; worked: number; stale: number }> {
  const start = d.now().getTime();
  const stale = await d.store.failStaleCuts(new Date(start - STALE_CUT_MS), MAX_CUT_ATTEMPTS);
  const handled: string[] = [];
  let cut = 0;
  while (handled.length < RUN_MAX_CUTS && d.now().getTime() - start < RUN_BUDGET_MS) {
    const row = await d.store.claimCut(handled);
    if (!row) break;
    handled.push(row.id);
    if ((await processCut(row, d)) === 'cut') cut += 1;
  }
  return { cut, worked: handled.length, stale };
}

function log(level: 'info' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, outcome: level === 'error' ? 'failure' : 'success',
    ...(errorClass ? { error_class: errorClass } : {}), context,
  }));
}
