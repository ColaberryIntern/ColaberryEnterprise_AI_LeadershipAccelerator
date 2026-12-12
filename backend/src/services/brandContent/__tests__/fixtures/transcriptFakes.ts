import type { ProgramView } from '../../programStore';
import type { UsageStore } from '../../aiUsage';
import type { TranscriptDeps } from '../../mediaTranscripts';
import type { AssetFacts, SessionWindow, TranscriptRow, TranscriptStore } from '../../transcriptStore';
import type { RoomRecording } from '../../../weeklyLive/handoff/handoffRules';

export const BRAND = '11111111-1111-4111-8111-111111111111';
export const OTHER_BRAND = '22222222-2222-4222-8222-222222222222';
export const SESSION_VIDEO = 'aaaaaaaa-0000-4000-8000-000000000001';
export const MP4_VIDEO = 'aaaaaaaa-0000-4000-8000-000000000002';
export const LINK_VIDEO = 'aaaaaaaa-0000-4000-8000-000000000003';
export const OTHER_VIDEO = 'aaaaaaaa-0000-4000-8000-000000000004';
export const SESSION_ID = 'bbbbbbbb-0000-4000-8000-000000000001';
export const MP4_KEY = `media/${BRAND}/${'a'.repeat(64)}.mp4`;

export const program = (brandId = BRAND, cap = 5): ProgramView => ({
  id: 'p1', tenant_id: 't1', brand_id: brandId, fields: { daily_ai_cap_usd: cap },
} as unknown as ProgramView);

export function assets(): Map<string, AssetFacts> {
  const base = { brand_id: BRAND, archived: false, tags: ['video'] };
  return new Map<string, AssetFacts>([
    [SESSION_VIDEO, { ...base, id: SESSION_VIDEO, kind: 'link', mime_type: 'text/uri-list', storage_key: null, live_session_id: SESSION_ID }],
    [MP4_VIDEO, { ...base, id: MP4_VIDEO, kind: 'file', mime_type: 'video/mp4', storage_key: MP4_KEY, tags: [], live_session_id: null }],
    [LINK_VIDEO, { ...base, id: LINK_VIDEO, kind: 'link', mime_type: 'text/uri-list', storage_key: null, live_session_id: null }],
    [OTHER_VIDEO, { ...base, brand_id: OTHER_BRAND, id: OTHER_VIDEO, kind: 'file', mime_type: 'video/mp4', storage_key: MP4_KEY, tags: [], live_session_id: null }],
  ]);
}

/** In-memory media_transcripts with the same idempotency rules as the SQL store. `clock` orders updated_at. */
export function memoryTranscriptStore(opts: { assets?: Map<string, AssetFacts>; windows?: Map<string, SessionWindow>; sessionVideos?: Array<{ brand_id: string; media_asset_id: string }>; clock: () => Date }) {
  const rows = new Map<string, TranscriptRow>();
  const a = opts.assets ?? assets();
  let n = 0;
  const store: TranscriptStore & { rows: Map<string, TranscriptRow> } = {
    rows,
    async get(id) { return rows.get(id) ?? null; },
    async getMany(ids) { return ids.map((id) => rows.get(id)).filter((r): r is TranscriptRow => !!r); },
    async byBrand(b) { return [...rows.values()].filter((r) => r.brand_id === b).map((r) => ({ ...r, segments: [], text: '' })); },
    async insert(row) {
      const existing = rows.get(row.media_asset_id);
      if (existing) return { row: existing, created: false };
      n += 1;
      const created: TranscriptRow = { id: `t${n}`, ...row, segments: [], text: '', duration_s: null, attempts: 0, started_at: null, recording_started_at: null, updated_at: new Date(opts.clock().getTime() - 1000) };
      rows.set(row.media_asset_id, created);
      return { row: created, created: true };
    },
    async claimNext(before, skip) {
      const next = [...rows.values()].filter((r) => r.status === 'queued' && r.updated_at < before && !skip.includes(r.id)).sort((x, y) => +x.updated_at - +y.updated_at)[0];
      if (!next) return null;
      Object.assign(next, { status: 'running', started_at: opts.clock(), updated_at: opts.clock() });
      return { ...next };
    },
    async save(id, patch) {
      const r = [...rows.values()].find((x) => x.id === id);
      if (!r) throw new Error('no row');
      Object.assign(r, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)), { updated_at: opts.clock() });
    },
    async requeue(id, from, patch) {
      const r = [...rows.values()].find((x) => x.id === id);
      if (!r || !from.includes(r.status)) return null;
      Object.assign(r, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)), { status: 'queued', updated_at: opts.clock() });
      return { ...r };
    },
    async failStale(before) {
      let count = 0;
      for (const r of rows.values()) if (r.status === 'running' && r.started_at && r.started_at < before) { Object.assign(r, { status: 'failed', error_class: 'Stale', attempts: r.attempts + 1 }); count += 1; }
      return count;
    },
    async sessionVideosWithoutTranscript() { return (opts.sessionVideos ?? []).filter((v) => !rows.has(v.media_asset_id)); },
    async asset(id) { return a.get(id) ?? null; },
    async sessionWindow(id) { return opts.windows?.get(id) ?? null; },
  };
  return store;
}

export function memoryUsage(spent = 0): UsageStore & { recorded: number[] } {
  const recorded: number[] = [];
  return {
    recorded,
    async spentOn() { return spent + recorded.reduce((sum, x) => sum + x, 0); },
    async add(_b, _d, _k, cost) { recorded.push(cost); },
  };
}

export const VTT = `WEBVTT

1
00:00:01.000 --> 00:00:04.500
Ali Muwwakkil: Map the work before you split it.

2
00:00:05.000 --> 00:00:08.000
Ali Muwwakkil: The agent drafts, the person decides.
`;

/** A recording on the Weekly Live room that covers a 7 to 8 PM Central class on 2026-12-07. */
export const ROOM_RECORDING = (withTranscript = true): RoomRecording => ({
  id: '8563379136', uuid: 'u1', start_time: '2026-12-08T01:00:00Z', duration: 60,
  recording_files: [
    { file_type: 'MP4', download_url: 'https://zoom.example/v.mp4', file_size: 1000 },
    ...(withTranscript ? [{ file_type: 'TRANSCRIPT', download_url: 'https://zoom.example/t.vtt' }] : []),
  ],
});

export function deps(store: TranscriptStore, over: Partial<TranscriptDeps> = {}): TranscriptDeps {
  return {
    store,
    usage: memoryUsage(),
    programFor: async (b) => program(b),
    config: () => ({ zoomConfigured: true, openAiConfigured: true }),
    zoom: { listRecordings: async () => [ROOM_RECORDING()], downloadVtt: async () => VTT },
    whisper: async () => ({ duration: 120, segments: [{ start: 0, end: 4, text: ' Hello there. ' }, { start: 4, end: 9, text: 'Split the work.' }] }),
    mediaPath: (k) => `/media/${k}`,
    now: () => new Date('2026-12-08T12:00:00Z'),
    ...over,
  };
}
