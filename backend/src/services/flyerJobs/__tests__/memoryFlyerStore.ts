import { randomUUID } from 'crypto';
import { DuplicateRequestError } from '../flyerJobTypes';
import type { CardRow, DropRow, FlyerStore, JobRow, PhotoCandidate, SourceLite } from '../flyerJobTypes';

/**
 * In-memory FlyerStore with the same rules the SQL store enforces: one counted (non-rejected) drop per card, the
 * write-back to the source's area on a verified drop, complete when every card is resolved, paid set once. Each
 * recordDrop runs to completion before the next starts (a promise chain stands in for the job row lock).
 */
export interface MemorySource extends SourceLite { area: string | null }

export function memoryFlyerStore(sources: MemorySource[] = []) {
  const jobs = new Map<string, JobRow & { tokenHash: string }>();
  const requests = new Map<string, string>();
  const cards = new Map<string, CardRow & { job_id: string }>();
  const drops: DropRow[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  const strip = (j: JobRow & { tokenHash: string }): JobRow => { const { tokenHash: _t, ...rest } = j; return { ...rest, pickup: { ...rest.pickup } }; };
  const jobCards = (jobId: string) => [...cards.values()].filter((c) => c.job_id === jobId).sort((a, b) => a.position - b.position);
  const counted = (cardId: string) => drops.find((d) => d.card_id === cardId && d.outcome !== 'rejected') ?? null;

  const store: FlyerStore = {
    async findSources(ids) { return sources.filter((s) => ids.includes(s.id)); },
    async findSourcesBySlugPrefix(prefix, limit) { return sources.filter((s) => s.slug.startsWith(prefix)).sort((a, b) => a.slug.localeCompare(b.slug)).slice(0, limit); },
    async createJob({ name, tokenHash, pickup, sourceIds, area = null, budgetCents = null, requestId = null, stops = [] }) {
      if (requestId && requests.has(requestId)) throw new DuplicateRequestError('This job was already created.');
      const job = { id: randomUUID(), name, status: 'open' as const, paid_at: null, created_at: new Date().toISOString(), area, budget_cents: budgetCents, pickup: { ...pickup }, tokenHash };
      if (requestId) requests.set(requestId, job.id);
      jobs.set(job.id, job);
      sourceIds.forEach((sid, i) => {
        const s = sources.find((x) => x.id === sid)!;
        const id = randomUUID();
        cards.set(id, { card_id: id, job_id: job.id, source_id: sid, source_name: s.name, code: s.code, position: i, stop: stops[i] ?? null });
      });
      return strip(job);
    },
    async findJobByTokenHash(hash) { const j = [...jobs.values()].find((x) => x.tokenHash === hash); return j ? strip(j) : null; },
    async findJobByRequestId(rid) { const j = jobs.get(requests.get(rid) ?? ''); return j ? strip(j) : null; },
    async rotateToken(id, tokenHash) { const j = jobs.get(id); if (!j || j.status === 'paid') return null; j.tokenHash = tokenHash; return strip(j); },
    async getJob(id) { const j = jobs.get(id); return j ? strip(j) : null; },
    async listJobs() {
      return [...jobs.values()].map((j) => {
        const ds = drops.filter((d) => d.job_id === j.id);
        return { ...strip(j), total: jobCards(j.id).length, verified: ds.filter((d) => d.outcome === 'verified').length, skipped: ds.filter((d) => d.outcome === 'skipped').length };
      });
    },
    async cards(jobId) { return jobCards(jobId).map(({ job_id: _j, ...c }) => c); },
    async setStops(jobId, stops) {
      const j = jobs.get(jobId);
      if (!j) return 'no_job';
      if (j.status === 'paid') return 'paid';
      const list = jobCards(jobId);
      if (stops.length > list.length) return 'too_many';
      list.forEach((c, i) => { c.stop = stops[i] ?? null; });
      return 'saved';
    },
    async drops(jobId) { return drops.filter((d) => d.job_id === jobId).map((d) => ({ ...d })); },
    async updatePickup(id, pickup) { const j = jobs.get(id); if (!j) return null; j.pickup = { ...pickup }; return strip(j); },
    async markPaid(id) {
      const j = jobs.get(id);
      if (!j) return null;
      if (!j.paid_at) { j.status = 'paid'; j.paid_at = new Date().toISOString(); }
      return strip(j);
    },
    recordDrop(jobId, cardId, req, decide, area) {
      const run = chain.then(async () => {
        const job = jobs.get(jobId);
        const card = cards.get(cardId);
        if (!job || !card || card.job_id !== jobId) return { kind: 'no_card' } as const;
        const existing = counted(cardId);
        if (existing) return { kind: 'recorded', drop: { ...existing }, created: false } as const;
        if (job.status === 'paid') return { kind: 'paid' } as const;
        const placed = req.kind === 'placed' ? req : null;
        const verdict = placed
          ? decide(drops.filter((d) => d.job_id === jobId && d.outcome === 'verified').map((d) => ({ lat: d.lat as number, lng: d.lng as number })))
          : { outcome: 'skipped' as const };
        const drop: DropRow = {
          id: randomUUID(), job_id: jobId, card_id: cardId, source_id: card.source_id, outcome: verdict.outcome,
          lat: placed?.lat ?? null, lng: placed?.lng ?? null, accuracy_m: placed?.accuracy_m ?? null, place_type: placed?.place_type ?? null,
          photo_ref: placed?.photo_ref ?? null, reject_reason: verdict.outcome === 'rejected' ? verdict.reason : null,
          skip_reason: req.kind === 'skipped' ? req.reason : null, created_at: new Date().toISOString(),
        };
        drops.push(drop);
        if (drop.outcome === 'verified' && placed) sources.find((s) => s.id === card.source_id)!.area = area({ lat: placed.lat, lng: placed.lng });
        if (job.status === 'open' && jobCards(jobId).every((c) => counted(c.card_id))) job.status = 'complete';
        return { kind: 'recorded', drop: { ...drop }, created: true } as const;
      });
      chain = run.catch(() => undefined);
      return run;
    },
    async findDrop(jobId, dropId) { const d = drops.find((x) => x.id === dropId && x.job_id === jobId); return d ? { ...d } : null; },
    async photoCandidates(): Promise<PhotoCandidate[]> {
      return drops.filter((d) => d.photo_ref && jobs.get(d.job_id)?.paid_at)
        .map((d) => ({ drop_id: d.id, photo_ref: d.photo_ref as string, paid_at: jobs.get(d.job_id)!.paid_at }));
    },
    async markPhotoPurged(dropId) { const d = drops.find((x) => x.id === dropId); if (d) { Object.assign(d, { photo_ref: null, lat: null, lng: null, accuracy_m: null }); jobs.get(d.job_id)!.pickup.name = null; } },
  };
  /** Test hook: move a job's paid_at (the retention clock). */
  const setPaidAt = (id: string, iso: string): void => { const j = jobs.get(id)!; j.paid_at = iso; j.status = 'paid'; };
  return { store, sources, drops, setPaidAt };
}

export const fakeSource = (n: number, slug = `flyer-p${String(n).padStart(2, '0')}-test`): MemorySource => ({
  id: `0f1e0000-0000-4000-8000-${String(n).padStart(12, '0')}`, slug, name: `Flyer P${String(n).padStart(2, '0')} - Test board`, code: `c${String(n).padStart(5, '0')}`, area: null,
});
