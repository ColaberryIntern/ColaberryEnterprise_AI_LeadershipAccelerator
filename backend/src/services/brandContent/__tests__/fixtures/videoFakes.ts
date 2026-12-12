import { randomUUID } from 'crypto';
import { VideoLinkTaken, type NewLink, type Recording, type VideoRow, type VideoStore } from '../../videoLibrary';

/** An in-memory VideoStore that behaves like media_assets: one live link per (brand, url). */
export function memoryVideoStore(opts: { recordings?: Recording[]; raceOnce?: boolean } = {}) {
  const rows: Array<VideoRow & { brand_id: string }> = [];
  let race = opts.raceOnce ?? false;
  let clock = 0;
  const store: VideoStore = {
    async findLink(brandId, url) {
      return rows.find((r) => r.brand_id === brandId && r.kind === 'link' && r.source_url === url) ?? null;
    },
    async createLink(input: NewLink) {
      if (race) {
        // A concurrent add wins between our find and our insert.
        race = false;
        rows.push(row(input, ['video']));
        throw new VideoLinkTaken('That link is already in this library.');
      }
      if (rows.some((r) => r.brand_id === input.brandId && r.kind === 'link' && r.source_url === input.url)) {
        throw new VideoLinkTaken('That link is already in this library.');
      }
      const r = row(input, input.tags);
      rows.push(r);
      return r;
    },
    async setTags(brandId, id, tags) {
      const r = rows.find((x) => x.brand_id === brandId && x.id === id);
      if (!r) throw new Error('missing');
      r.tags = tags;
      return r;
    },
    async get(brandId, id) {
      return rows.find((r) => r.brand_id === brandId && r.id === id) ?? null;
    },
    async list(brandId) {
      return rows.filter((r) => r.brand_id === brandId).slice().reverse();
    },
    async recordings(since) {
      return (opts.recordings ?? []).filter((r) => r.session_date >= since);
    },
  };
  function row(input: NewLink, tags: string[]): VideoRow & { brand_id: string } {
    clock += 1;
    return {
      id: randomUUID(), brand_id: input.brandId, kind: 'link', source_url: input.url, original_filename: null, mime_type: 'text/uri-list',
      duration_ms: null, tags: [...tags], alt_text: input.title, metadata: { ...input.metadata }, created_at: new Date(Date.UTC(2026, 11, 1, 0, 0, clock)).toISOString(),
    };
  }
  /** Put an uploaded file (or any row) straight in, as the library upload route would. */
  function seed(r: Partial<VideoRow> & { brand_id: string }): VideoRow {
    clock += 1;
    const full = {
      id: randomUUID(), kind: 'file' as const, source_url: null, original_filename: 'clip.mp4', mime_type: 'video/mp4', duration_ms: 61_000,
      tags: [], alt_text: 'A clip', metadata: {}, created_at: new Date(Date.UTC(2026, 11, 1, 0, 0, clock)).toISOString(), ...r,
    };
    rows.push(full);
    return full;
  }
  return { store, rows, seed };
}
