import { acceptClip, adjustClip, clipLink, dismissClip, listClips, suggestClips } from '../clipSuggest';
import { AI_ANSWER, clipDeps, clipProgram, doneTranscript, memoryClipStore } from './fixtures/clipFakes';
import { LINK_VIDEO, MP4_KEY, MP4_VIDEO, OTHER_BRAND, OTHER_VIDEO, SESSION_VIDEO, memoryUsage } from './fixtures/transcriptFakes';

/** BE5.3 clip suggestions and review: suggest, adjust, accept, dismiss; idempotent; bounded; never past the source. */
beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => { jest.restoreAllMocks(); });

describe('suggestClips', () => {
  it('stores normalized suggestions inside the source; a second call returns them with no second AI call', async () => {
    const store = memoryClipStore();
    const d = clipDeps(store);
    const first = await suggestClips(clipProgram(), MP4_VIDEO, d);
    expect(first.already).toBe(false);
    expect(first.clips.map((c) => [c.start_ms, c.end_ms])).toEqual([[60_000, 110_000], [300_000, 350_000], [570_000, 600_000]]);
    for (const c of first.clips) {
      expect(c.end_ms).toBeLessThanOrEqual(600_000);
      expect(c.end_ms - c.start_ms).toBeGreaterThanOrEqual(30_000);
      expect(c.end_ms - c.start_ms).toBeLessThanOrEqual(90_000);
      expect(c).toMatchObject({ status: 'suggested', media: 'needs_media', derived_asset_id: null });
    }
    expect(first.clips[0].excerpt).toBe('line 6 line 7 line 8 line 9 line 10');
    const again = await suggestClips(clipProgram(), MP4_VIDEO, d);
    expect(again.already).toBe(true);
    expect(again.clips).toHaveLength(3);
    expect(d.aiCalls).toBe(1);
    expect(store.rows.size).toBe(3);
  });

  it('no marked moments (an upload): confidence is lower; a Monday session with moments is normal', async () => {
    const store = memoryClipStore();
    const d = clipDeps(store);
    expect((await suggestClips(clipProgram(), MP4_VIDEO, d)).clips.every((c) => c.confidence === 'lower')).toBe(true);
    expect((await suggestClips(clipProgram(), SESSION_VIDEO, d)).clips.every((c) => c.confidence === 'normal')).toBe(true);
  });

  it('the moments reach the prompt as offsets from the recording start', async () => {
    const seen: string[] = [];
    const d = clipDeps(memoryClipStore(), { ai: async (m) => { seen.push(m[1].content); return { text: AI_ANSWER, model: 'gpt-4o-mini', promptTokens: 1, completionTokens: 1 }; } });
    await suggestClips(clipProgram(), SESSION_VIDEO, d);
    expect(seen[0]).toContain('- 300s highlight: the split');
  });

  it('needs a finished transcript: none, failed or another brand\'s is a 409 and no AI call', async () => {
    const store = memoryClipStore();
    for (const rows of [new Map(), new Map([[MP4_VIDEO, doneTranscript(MP4_VIDEO, { status: 'failed' })]]), new Map([[MP4_VIDEO, doneTranscript(MP4_VIDEO, { brand_id: OTHER_BRAND })]])]) {
      const d = clipDeps(store, { transcriptRows: rows });
      await expect(suggestClips(clipProgram(), MP4_VIDEO, d)).rejects.toMatchObject({ status: 409, errorClass: 'TranscriptNotReady' });
      expect(d.aiCalls).toBe(0);
    }
  });

  it('another brand\'s video is a 404, not a suggestion', async () => {
    await expect(suggestClips(clipProgram(), OTHER_VIDEO, clipDeps(memoryClipStore()))).rejects.toMatchObject({ status: 404, errorClass: 'VideoNotFound' });
  });

  it('the daily AI cap stops it before the call; the spend is recorded after a call', async () => {
    const capped = clipDeps(memoryClipStore(), { usage: memoryUsage(5) });
    await expect(suggestClips(clipProgram(), MP4_VIDEO, capped)).rejects.toMatchObject({ status: 409, errorClass: 'DailyCapReached' });
    expect(capped.aiCalls).toBe(0);
    const usage = memoryUsage();
    await suggestClips(clipProgram(), MP4_VIDEO, clipDeps(memoryClipStore(), { usage }));
    expect(usage.recorded.length).toBe(1);
  });

  it('failure path: the AI down is a 502 UpstreamUnavailable, a bad shape a 502 ContractViolation; nothing stored either way', async () => {
    const store = memoryClipStore();
    await expect(suggestClips(clipProgram(), MP4_VIDEO, clipDeps(store, { ai: async () => { throw new Error('timeout'); } })))
      .rejects.toMatchObject({ status: 502, errorClass: 'UpstreamUnavailable' });
    for (const text of ['not json', '{"clips":"no"}']) {
      await expect(suggestClips(clipProgram(), MP4_VIDEO, clipDeps(store, { ai: async () => ({ text, model: 'm', promptTokens: 0, completionTokens: 0 }) })))
        .rejects.toMatchObject({ status: 502, errorClass: 'ContractViolation' });
    }
    expect(store.rows.size).toBe(0);
  });
});

async function suggested() {
  const store = memoryClipStore();
  const d = clipDeps(store);
  const { clips } = await suggestClips(clipProgram(), MP4_VIDEO, d);
  return { store, d, clips };
}

describe('review: adjust and dismiss', () => {
  it('adjust moves a suggested clip to a valid window and refuses an invalid one with 400', async () => {
    const { d, clips } = await suggested();
    expect(await adjustClip(clipProgram(), clips[0].id, 50_000, 95_000, d)).toMatchObject({ start_ms: 50_000, end_ms: 95_000 });
    await expect(adjustClip(clipProgram(), clips[0].id, 590_000, 620_000, d)).rejects.toMatchObject({ status: 400 });
    await expect(adjustClip(clipProgram(), clips[0].id, 0, 10_000, d)).rejects.toMatchObject({ status: 400 });
  });

  it('adjusting onto another clip\'s exact window is a 409, not a 500', async () => {
    const { d, clips } = await suggested();
    await expect(adjustClip(clipProgram(), clips[0].id, clips[1].start_ms, clips[1].end_ms, d)).rejects.toMatchObject({ status: 409, errorClass: 'ClipWindowTaken' });
  });

  it('dismiss is idempotent; a dismissed clip cannot be accepted or adjusted', async () => {
    const { d, clips, store } = await suggested();
    expect((await dismissClip(clipProgram(), clips[0].id, d)).status).toBe('dismissed');
    expect((await dismissClip(clipProgram(), clips[0].id, d)).status).toBe('dismissed');
    await expect(acceptClip(clipProgram(), clips[0].id, null, d)).rejects.toMatchObject({ status: 409, errorClass: 'ClipAlreadyDecided' });
    await expect(adjustClip(clipProgram(), clips[0].id, 0, 40_000, d)).rejects.toMatchObject({ status: 409 });
    expect(store.derived.size).toBe(0);
  });

  it('another brand cannot see or touch the clips', async () => {
    const { d, clips } = await suggested();
    const other = clipProgram({}, OTHER_BRAND);
    await expect(dismissClip(other, clips[0].id, d)).rejects.toMatchObject({ status: 404 });
    await expect(acceptClip(other, clips[0].id, null, d)).rejects.toMatchObject({ status: 404 });
    await expect(listClips(other, MP4_VIDEO, d)).rejects.toMatchObject({ status: 404 });
  });
});

describe('review: accept', () => {
  it('cutter off (M0 Q6 default): an accepted clip is a derived asset plus a clip spec, and still needs media', async () => {
    const { d, clips, store } = await suggested();
    const { clip, already } = await acceptClip(clipProgram(), clips[0].id, 'admin-1', d);
    expect(already).toBe(false);
    expect(clip).toMatchObject({ status: 'accepted', produce_status: 'spec_only', media: 'needs_media' });
    expect(clip.spec).toMatchObject({ start_ms: 60_000, end_ms: 110_000, duration_s: 50, hook: clips[0].hook, source_start: '01:00', source_end: '01:50' });
    expect(clip.spec?.captions[0]).toEqual({ start_ms: 0, end_ms: 10_000, text: 'line 6' });
    const asset = store.derived.get(clip.derived_asset_id as string);
    expect(asset).toMatchObject({ kind: 'file', storage_key: MP4_KEY, derived_from_id: MP4_VIDEO, tags: ['clip'], metadata: { clip: { spec_only: true, start_ms: 60_000, end_ms: 110_000 } } });
  });

  it('is idempotent: accepting twice returns the same derived asset and makes no second one', async () => {
    const { d, clips, store } = await suggested();
    const a = await acceptClip(clipProgram(), clips[0].id, null, d);
    const b = await acceptClip(clipProgram(), clips[0].id, null, d);
    expect(b.already).toBe(true);
    expect(b.clip.derived_asset_id).toBe(a.clip.derived_asset_id);
    expect(store.derived.size).toBe(1);
  });

  it('cutter on: a clip from an uploaded file is queued for the cutter', async () => {
    const { d, clips } = await suggested();
    expect((await acceptClip(clipProgram({ clip_cutter_enabled: true }), clips[1].id, null, d)).clip).toMatchObject({ produce_status: 'queued', media: 'needs_media' });
  });

  it('a link source is never cut: its derived asset is a link to the same video at the clip\'s window', async () => {
    const store = memoryClipStore();
    const d = clipDeps(store);
    const { clips } = await suggestClips(clipProgram(), LINK_VIDEO, d);
    const { clip } = await acceptClip(clipProgram({ clip_cutter_enabled: true }), clips[0].id, null, d);
    expect(clip.produce_status).toBe('spec_only');
    expect(store.derived.get(clip.derived_asset_id as string)).toMatchObject({ kind: 'link', source_url: 'https://youtu.be/x#t=60,110', storage_key: null });
    expect(clipLink('https://a.example/v', 1500, 31500)).toBe('https://a.example/v#t=1.5,31.5');
  });
});
