import fs from 'fs';
import os from 'os';
import path from 'path';
import OpenAI from 'openai';
import { z } from 'zod';
import { env } from '../../config/env';
import { TranscribeError, audioArgs } from '../hire/hireVideoTranscribe';
import { execRunner, type Runner } from '../hire/hireVideoTranscode';
import { downloadTranscriptBody, listHostRecordings } from '../zoom/zoomTranscripts';
import type { RecordingFile, RoomRecording } from '../weeklyLive/handoff/handoffRules';
import { WHISPER_MAX_BYTES, type ProviderConfig, type WhisperSegment } from './transcriptRules';

/**
 * The two transcript providers' I/O (BE5.2), kept apart from the rules so tests never reach Zoom or OpenAI.
 *
 * WHISPER (uploads, M0 Q5 = A). The audio is extracted with ffmpeg (argument array, no shell) into a fresh temp
 * folder, never next to the media file, and the folder is always removed. An extract over 25 MB (about 69 minutes)
 * is refused before any call (TooLong), because whisper-1 would refuse it anyway after the upload. The API call has
 * a 10 minute timeout and the SDK's 2 capped retries (exponential backoff on 408/429/5xx and connection errors).
 * A malformed response is a TranscribeError (ContractViolation), never a half-read transcript.
 *
 * ZOOM (Monday sessions). The host's recordings listing (not per meeting: the per-meeting endpoint needs a scope
 * the app lacks, error 4711), then the transcript file's VTT body. Both calls go through the Zoom client's own
 * timeouts. Errors propagate; the service classifies and records them.
 */
const EXTRACT_TIMEOUT_MS = 5 * 60_000;
const API_TIMEOUT_MS = 10 * 60_000;
const API_RETRIES = 2;

export interface WhisperResult { segments: WhisperSegment[]; duration: number }
export type WhisperRun = (videoPath: string) => Promise<WhisperResult>;

export interface ZoomSource {
  listRecordings(fromDate: string, toDate: string): Promise<RoomRecording[]>;
  downloadVtt(file: RecordingFile): Promise<string>;
}

export const providerConfig = (): ProviderConfig => ({
  zoomConfigured: Boolean(env.zoomAccountId && env.zoomClientId && env.zoomClientSecret && env.zoomHostEmail),
  openAiConfigured: Boolean(process.env.OPENAI_API_KEY),
});

export const zoomSource: ZoomSource = {
  listRecordings: (from, to) => listHostRecordings(from, to) as Promise<RoomRecording[]>,
  downloadVtt: (f) => downloadTranscriptBody(f),
};

const responseSchema = z.object({
  duration: z.number().nonnegative(),
  segments: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })).default([]),
});

export type WhisperCall = (audioFile: string) => Promise<unknown>;

export function openAiWhisper(apiKey = process.env.OPENAI_API_KEY): WhisperCall {
  return async (audioFile) => {
    if (!apiKey) throw new TranscribeError('OPENAI_API_KEY is not set', 'ConfigError');
    const client = new OpenAI({ apiKey, timeout: API_TIMEOUT_MS, maxRetries: API_RETRIES });
    return client.audio.transcriptions.create({
      file: fs.createReadStream(audioFile),
      model: 'whisper-1',
      response_format: 'verbose_json',
      timestamp_granularities: ['segment'],
      language: 'en',
      temperature: 0,
    });
  };
}

/** Extract the audio, check its size, transcribe it. Always removes its temp folder. */
export function whisperRunner(call: WhisperCall = openAiWhisper(), run: Runner = execRunner): WhisperRun {
  return async (videoPath) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'brand-transcript-'));
    const audio = path.join(dir, 'audio.mp3');
    try {
      try {
        await run('ffmpeg', audioArgs(videoPath, audio), EXTRACT_TIMEOUT_MS);
      } catch {
        throw new TranscribeError('Could not extract the audio track', 'MediaError');
      }
      const { size } = await fs.promises.stat(audio);
      if (size > WHISPER_MAX_BYTES) throw new TranscribeError(`Audio is ${Math.round(size / 1e6)} MB; whisper-1 takes 25 MB (about 69 minutes)`, 'TooLong');
      let raw: unknown;
      try {
        raw = await call(audio);
      } catch (err) {
        if (err instanceof TranscribeError) throw err;
        const status = (err as { status?: number })?.status;
        throw new TranscribeError(`Transcription failed${status ? ` (${status})` : ''}`,
          status === 429 ? 'RateLimitError' : status === 401 ? 'AuthError' : 'UpstreamUnavailable');
      }
      const parsed = responseSchema.safeParse(raw);
      if (!parsed.success) throw new TranscribeError('Transcription response had an unexpected shape', 'ContractViolation');
      return { segments: parsed.data.segments, duration: parsed.data.duration };
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  };
}
