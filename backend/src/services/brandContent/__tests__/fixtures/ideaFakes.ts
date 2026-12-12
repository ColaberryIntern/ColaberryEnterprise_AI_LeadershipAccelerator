/** In-memory stand-ins for the ideas inbox's stores (BE3.1 tests). Behave like the Sequelize/disk versions. */
import { randomUUID } from 'crypto';
import type { UsageKind, UsageStore } from '../../aiUsage';
import type { AudioStore, IdeaRow, IdeaState, IdeaStore, NewIdea } from '../../ideaStore';
import type { InboxDeps, Transcriber } from '../../ideasInbox';
import type { ProgramView } from '../../programStore';

export const BRAND = '0b7c6d1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e';
export const OTHER_BRAND = '1c8d7e2f-3a4b-4c5d-9e0f-1a2b3c4d5e6f';

export const program = (cap = 5, brandId = BRAND): ProgramView => ({
  id: 'p1', tenant_id: 't1', brand_id: brandId, updated_at: '2026-12-11T00:00:00.000Z', fields: { daily_ai_cap_usd: cap },
});

export function memoryIdeas(clock: () => Date): IdeaStore & { rows: IdeaRow[] } {
  const rows: IdeaRow[] = [];
  const clone = (r: IdeaRow): IdeaRow => ({ ...r, meta: { ...r.meta, transcription: r.meta.transcription ? { ...r.meta.transcription } : null } });
  return {
    rows,
    async create(n: NewIdea) {
      const row: IdeaRow = { id: randomUUID(), brand_id: n.brand_id, title: n.title, body: n.body, meta: { ...n.meta }, created_at: clock() };
      rows.push(row);
      return clone(row);
    },
    async get(brandId, id) { const r = rows.find((x) => x.brand_id === brandId && x.id === id); return r ? clone(r) : null; },
    async list(brandId, states: readonly IdeaState[], limit) {
      return rows.filter((r) => r.brand_id === brandId && states.includes(r.meta.state))
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime()).slice(0, limit).map(clone);
    },
    async findByCapture(brandId, captureId) { const r = rows.find((x) => x.brand_id === brandId && x.meta.capture_id === captureId); return r ? clone(r) : null; },
    async findBySourceRef(brandId, sourceRef) { const r = rows.find((x) => x.brand_id === brandId && x.meta.source_ref === sourceRef); return r ? clone(r) : null; },
    async findSameText(brandId, body, since) {
      const r = rows.find((x) => x.brand_id === brandId && x.body === body && x.created_at >= since);
      return r ? clone(r) : null;
    },
    async update(brandId, id, patch) {
      const r = rows.find((x) => x.brand_id === brandId && x.id === id);
      if (!r) throw new Error('not found');
      if (patch.title !== undefined) r.title = patch.title;
      if (patch.body !== undefined) r.body = patch.body;
      r.meta = { ...patch.meta };
      return clone(r);
    },
  };
}

export function memoryUsage(): UsageStore & { spend: Map<string, number>; failRead: boolean } {
  const spend = new Map<string, number>();
  const store = {
    spend, failRead: false,
    async spentOn(brandId: string, day: string) {
      if (store.failRead) throw new Error('db down');
      let total = 0;
      for (const [k, v] of spend) if (k.startsWith(`${brandId}|${day}|`)) total += v;
      return total;
    },
    async add(brandId: string, day: string, kind: UsageKind, cost: number) {
      const k = `${brandId}|${day}|${kind}`;
      spend.set(k, (spend.get(k) ?? 0) + cost);
    },
  };
  return store;
}

export function memoryAudio(): AudioStore & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return {
    files,
    async save(ideaId, bytes, ext) { const key = `${ideaId}/note${ext}`; files.set(key, bytes); return key; },
    async pathOf(key) { return files.has(key) ? `/mem/${key}` : null; },
    async remove(key) { files.delete(key); },
  };
}

export interface Harness { deps: InboxDeps; ideas: ReturnType<typeof memoryIdeas>; usage: ReturnType<typeof memoryUsage>; audio: ReturnType<typeof memoryAudio>; calls: string[]; setNow(d: Date): void }

/** `transcribe` defaults to a 30-second note that says "Split the intake form first". */
export function harness(transcribe?: Transcriber, start = new Date('2026-12-11T18:00:00.000Z')): Harness {
  let now = start;
  const clock = () => now;
  const ideas = memoryIdeas(clock);
  const usage = memoryUsage();
  const audio = memoryAudio();
  const calls: string[] = [];
  const t: Transcriber = transcribe ?? (async () => ({ text: 'Split the intake form first', duration: 30 }));
  return {
    ideas, usage, audio, calls,
    setNow(d) { now = d; },
    deps: { ideas, usage, audio, now: clock, transcribe: async (file) => { calls.push(file); return t(file); } },
  };
}
