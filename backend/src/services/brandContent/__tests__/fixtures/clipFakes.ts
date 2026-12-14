import type { ProgramView } from '../../programStore';
import type { ClipDeps } from '../../clipSuggest';
import type { ClipRow, ClipStore, DerivedAsset, SourceFacts } from '../../clipStore';
import type { TranscriptRow } from '../../transcriptStore';
import type { Segment } from '../../transcriptRules';
import { BRAND, LINK_VIDEO, MP4_KEY, MP4_VIDEO, OTHER_BRAND, OTHER_VIDEO, SESSION_ID, SESSION_VIDEO, memoryUsage } from './transcriptFakes';

/** In-memory clip_suggestions and derived media assets with the same guards as the SQL store (BE5.3). */
export const clipProgram = (over: Record<string, unknown> = {}, brandId = BRAND): ProgramView => ({
  id: 'p1', tenant_id: 't1', brand_id: brandId, fields: { daily_ai_cap_usd: 5, clip_cutter_enabled: false, ...over },
} as unknown as ProgramView);

export function sources(): Map<string, SourceFacts> {
  const base = { tenant_id: 't1', brand_id: BRAND, archived: false, is_video: true, title: 'Monday session' };
  return new Map<string, SourceFacts>([
    [SESSION_VIDEO, { ...base, id: SESSION_VIDEO, kind: 'link', storage_key: null, source_url: 'https://zoom.example/rec/share/abc', mime_type: 'text/uri-list', live_session_id: SESSION_ID }],
    [MP4_VIDEO, { ...base, id: MP4_VIDEO, kind: 'file', storage_key: MP4_KEY, source_url: null, mime_type: 'video/mp4', live_session_id: null }],
    [LINK_VIDEO, { ...base, id: LINK_VIDEO, kind: 'link', storage_key: null, source_url: 'https://youtu.be/x#old', mime_type: 'text/uri-list', live_session_id: null }],
    [OTHER_VIDEO, { ...base, brand_id: OTHER_BRAND, id: OTHER_VIDEO, kind: 'file', storage_key: MP4_KEY, source_url: null, mime_type: 'video/mp4', live_session_id: null }],
  ]);
}

export const SEGMENTS: Segment[] = Array.from({ length: 60 }, (_, i) => ({ start_s: i * 10, end_s: i * 10 + 10, speaker: null, text: `line ${i}` }));

export function doneTranscript(assetId: string, over: Partial<TranscriptRow> = {}): TranscriptRow {
  return {
    id: `t-${assetId}`, brand_id: BRAND, media_asset_id: assetId, provider: 'whisper', status: 'done', segments: SEGMENTS,
    text: '', duration_s: 600, error_class: null, attempts: 1, started_at: null, recording_started_at: null, updated_at: new Date(), ...over,
  };
}

export interface DerivedRow extends DerivedAsset { id: string; derived_from_id: string; byte_size?: number; duration_ms?: number }

export function memoryClipStore(src = sources()) {
  const rows = new Map<string, ClipRow>();
  const derived = new Map<string, DerivedRow>();
  let n = 0;
  const now = () => new Date();
  const store: ClipStore & { rows: Map<string, ClipRow>; derived: Map<string, DerivedRow> } = {
    rows,
    derived,
    async source(brandId, assetId) { const s = src.get(assetId); return s && s.brand_id === brandId ? { ...s } : null; },
    async listBySource(brandId, sourceId) {
      return [...rows.values()].filter((r) => r.brand_id === brandId && r.source_asset_id === sourceId).sort((a, b) => a.start_ms - b.start_ms).map((r) => ({ ...r }));
    },
    async insertMany(list) {
      let added = 0;
      for (const r of list) {
        if ([...rows.values()].some((x) => x.source_asset_id === r.source_asset_id && x.start_ms === r.start_ms && x.end_ms === r.end_ms)) continue;
        n += 1;
        const id = `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
        rows.set(id, { id, ...r, status: 'suggested', derived_asset_id: null, spec: null, produce_status: null, produce_error: null, produce_attempts: 0, created_at: now(), updated_at: now() });
        added += 1;
      }
      return added;
    },
    async get(brandId, id) { const r = rows.get(id); return r && r.brand_id === brandId ? { ...r } : null; },
    async adjust(brandId, id, startMs, endMs) {
      const r = rows.get(id);
      if (!r || r.brand_id !== brandId || r.status !== 'suggested') return null;
      if ([...rows.values()].some((x) => x.id !== id && x.source_asset_id === r.source_asset_id && x.start_ms === startMs && x.end_ms === endMs)) {
        throw Object.assign(new Error('dup'), { name: 'SequelizeUniqueConstraintError' });
      }
      Object.assign(r, { start_ms: startMs, end_ms: endMs, updated_at: now() });
      return { ...r };
    },
    async dismiss(brandId, id) {
      const r = rows.get(id);
      if (!r || r.brand_id !== brandId || r.status !== 'suggested') return null;
      Object.assign(r, { status: 'dismissed', updated_at: now() });
      return { ...r };
    },
    async accept(brandId, id, make) {
      const r = rows.get(id);
      if (!r || r.brand_id !== brandId) return null;
      if (r.status === 'accepted') return { row: { ...r }, already: true };
      if (r.status !== 'suggested') return { row: { ...r }, already: false };
      const s = src.get(r.source_asset_id) as SourceFacts;
      const plan = make({ ...r }, s);
      const dupLink = plan.asset.kind === 'link' ? [...derived.values()].find((d) => d.source_url === plan.asset.source_url) : undefined;
      const assetId = dupLink?.id ?? `d0000000-0000-4000-8000-${String(derived.size + 1).padStart(12, '0')}`;
      if (!dupLink) derived.set(assetId, { ...plan.asset, id: assetId, derived_from_id: s.id });
      Object.assign(r, { status: 'accepted', derived_asset_id: assetId, spec: plan.spec, produce_status: plan.produce, updated_at: now() });
      return { row: { ...r }, already: false };
    },
    async claimCut(skip) {
      const next = [...rows.values()].find((r) => r.produce_status === 'queued' && !skip.includes(r.id));
      if (!next) return null;
      Object.assign(next, { produce_status: 'cutting', produce_attempts: next.produce_attempts + 1, updated_at: now() });
      return { ...next };
    },
    async saveCut(id, patch) {
      const r = rows.get(id);
      if (!r) throw new Error('no row');
      Object.assign(r, { produce_status: patch.produce_status, produce_error: patch.produce_error ?? null });
    },
    async finishCut(row, file) {
      const d = derived.get(row.derived_asset_id as string) as DerivedRow;
      Object.assign(d, { kind: 'file', storage_key: file.storage_key, source_url: null, mime_type: 'video/mp4', byte_size: file.byte_size,
        duration_ms: file.duration_ms, metadata: { ...d.metadata, clip: { ...(d.metadata.clip as object), spec_only: false }, cut_sha256: file.sha256 } });
      Object.assign(rows.get(row.id) as ClipRow, { produce_status: 'cut', produce_error: null });
    },
    async failStaleCuts(before, max) {
      let k = 0;
      for (const r of rows.values()) {
        if (r.produce_status === 'cutting' && r.updated_at < before) { r.produce_status = r.produce_attempts >= max ? 'failed' : 'queued'; r.produce_error = 'Stale'; k += 1; }
      }
      return k;
    },
  };
  return store;
}

export const AI_ANSWER = JSON.stringify({ clips: [
  { start_s: 60, end_s: 110, hook: 'Your inbox is a job, not a task', problem: 'Leaders lose a day a week to triage' },
  { start_s: 300, end_s: 345, hook: 'Split the work before you buy a tool', problem: 'Tools bought before the work is mapped' },
  { start_s: 590, end_s: 700, hook: 'Past the end', problem: 'Gets pulled inside' },
] });

export function clipDeps(store: ClipStore, opts: Partial<ClipDeps> & { transcriptRows?: Map<string, TranscriptRow> } = {}): ClipDeps & { aiCalls: number } {
  const { transcriptRows, ...over } = opts;
  const t = transcriptRows ?? new Map([[MP4_VIDEO, doneTranscript(MP4_VIDEO)], [SESSION_VIDEO, doneTranscript(SESSION_VIDEO, { recording_started_at: new Date('2026-12-08T01:00:00Z') })], [LINK_VIDEO, doneTranscript(LINK_VIDEO)]]);
  const out = {
    aiCalls: 0,
    store,
    transcripts: { get: async (id: string) => t.get(id) ?? null },
    usage: memoryUsage(),
    moments: async () => [{ at: '2026-12-08T01:05:00Z', kind: 'highlight', note: 'the split', slideTitle: null }],
    ai: async () => { out.aiCalls += 1; return { text: AI_ANSWER, model: 'gpt-4o-mini', promptTokens: 1000, completionTokens: 200 }; },
    now: () => new Date('2026-12-14T15:00:00Z'),
    ...over,
  };
  return out as ClipDeps & { aiCalls: number };
}
