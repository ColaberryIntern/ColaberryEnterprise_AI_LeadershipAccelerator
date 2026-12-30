import fs from 'fs';
import path from 'path';
import type { BridgeDeps } from '../../synapseConnect/connectLeadBridge';
import type { SessionDeps } from '../../synapseConnect/connectSessionService';
import { memoryStore } from '../../synapseConnect/__tests__/memoryLeadSourceStore';
import { memorySessionStore } from '../../synapseConnect/__tests__/memorySessionStore';
import type { CompleteFn, DemoDeps } from '../packDemo';
import type { DemoRecord, DemoStore, KnowledgeStore, PackEventName } from '../packDemoStore';
import { parsePack, type SolutionPackInput, type SolutionPackRow } from '../packSchema';
import type { PackStore } from '../packStore';
import type { SitePage } from '../../enterpriseIntake/companySiteFetch';

/** In-memory stores and fakes for the Solution Pack tests (SP1.1 to SP1.4). Synthetic data only. */
export const FIXTURE_DIR = path.join(__dirname, '..', '__fixtures__');
export const readFixture = (name: string): unknown => JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8'));
export const draftPack = (over: Partial<SolutionPackInput> = {}): SolutionPackInput => ({ ...parsePack(readFixture('insurance.draft.example.json')), ...over });
export const livePack = (over: Partial<SolutionPackInput> = {}): SolutionPackInput => draftPack({ status: 'live', ...over });

export function memoryPackStore(seed: SolutionPackInput[] = []): PackStore & { rows: SolutionPackRow[]; writes: number } {
  const rows: SolutionPackRow[] = [];
  let n = 0;
  const make = (p: SolutionPackInput): SolutionPackRow => ({ ...JSON.parse(JSON.stringify(p)) as SolutionPackInput, id: `9ac40000-0000-4000-8000-${String(++n).padStart(12, '0')}`, created_at: new Date(1000 + n), updated_at: new Date(1000 + n) });
  for (const p of seed) rows.push(make(p));
  const store = {
    rows,
    writes: 0,
    async findBySlug(slug: string) { return rows.find((r) => r.slug === slug) ?? null; },
    async findById(id: string) { return rows.find((r) => r.id === id) ?? null; },
    async list() { return [...rows]; },
    async insert(p: SolutionPackInput) {
      store.writes++;
      if (rows.some((r) => r.slug === p.slug)) return { conflict: 'slug' as const };
      const row = make(p);
      rows.push(row);
      return { row };
    },
    async update(slug: string, p: SolutionPackInput) {
      store.writes++;
      const i = rows.findIndex((r) => r.slug === slug);
      if (i < 0) return null;
      rows[i] = { ...JSON.parse(JSON.stringify(p)) as SolutionPackInput, id: rows[i].id, created_at: rows[i].created_at, updated_at: new Date(9000 + store.writes) };
      return rows[i];
    },
  };
  return store;
}

export function memoryKnowledgeStore(now: () => Date = () => new Date('2027-01-11T16:00:00Z')): KnowledgeStore & { rows: DemoRecord[]; reads: number; purges: number } {
  const rows: DemoRecord[] = [];
  const store = {
    rows,
    reads: 0,
    purges: 0,
    async saveDemo(row: Omit<DemoRecord, 'created_at'>) {
      const i = rows.findIndex((r) => r.session_id === row.session_id);
      const full = { ...row, created_at: now() };
      if (i >= 0) rows[i] = full; else rows.push(full);
    },
    async findDemo(id: string) { return rows.find((r) => r.session_id === id) ?? null; },
    async recentSiteText(key: string) {
      const hit = rows.filter((r) => r.site_key === key && r.site_text && +now() - +r.created_at < 24 * 3600e3).pop();
      return hit?.site_text ?? null;
    },
    async siteReadsToday() { return rows.filter((r) => r.site_status === 'read').length; },
    async purgeExpired() {
      store.purges++;
      const keep = rows.filter((r) => +now() - +r.created_at < 30 * 24 * 3600e3);
      const gone = rows.length - keep.length;
      rows.splice(0, rows.length, ...keep);
      return gone;
    },
  };
  return store;
}

export function memoryDemoStore(): DemoStore & { turns: Map<string, number>; events: { session: string; seq: number; name: PackEventName }[]; leads: Map<string, number>; calls: number } {
  const turns = new Map<string, number>();
  const events: { session: string; seq: number; name: PackEventName }[] = [];
  const leads = new Map<string, number>();
  const store = {
    turns, events, leads, calls: 0,
    async claimTurn(id: string, max: number) {
      const used = turns.get(id) ?? 0;
      if (used >= max) return null;
      turns.set(id, used + 1);
      return used + 1;
    },
    async recordEvent(session: string, seq: number, name: PackEventName) {
      if (events.some((e) => e.session === session && e.seq === seq)) return false;
      events.push({ session, seq, name });
      return true;
    },
    async callsToday() { return store.calls; },
    async linkLead(id: string, lead: number) { if (!leads.has(id)) leads.set(id, lead); return leads.get(id) ?? null; },
    async leadOf(id: string) { return leads.get(id) ?? null; },
  };
  return store;
}

/** A fake bridge: one lead per email, every create recorded. */
export function fakeBridge(): BridgeDeps & { created: Record<string, unknown>[] } {
  const created: Record<string, unknown>[] = [];
  const byEmail = new Map<string, number>();
  return {
    created,
    async findByEmail(email) { const id = byEmail.get(email); return id ? { id } : null; },
    async findByPhone() { return null; },
    async createLead(input) {
      created.push(input as unknown as Record<string, unknown>);
      const id = 700 + created.length;
      byEmail.set(String((input as { email?: string }).email), id);
      return { lead: { id }, isDuplicate: false };
    },
    async entryPointFor() { return null; },
    async logActivity() { return undefined; },
    async activityExists() { return false; },
  };
}

export interface World {
  sessions: SessionDeps;
  sessionRows: ReturnType<typeof memorySessionStore>;
  sources: ReturnType<typeof memoryStore>;
  packs: ReturnType<typeof memoryPackStore>;
  knowledge: ReturnType<typeof memoryKnowledgeStore>;
  store: ReturnType<typeof memoryDemoStore>;
  model: { calls: { system: string; user: string; temperature?: number }[]; next: (string | Error | 'hang')[] };
  pages: Map<string, SitePage>;
  demo: DemoDeps;
}

export const reply = (text: string, urgent = false): string => JSON.stringify({ reply: text, urgent });

export function world(seed: SolutionPackInput[] = [livePack()]): World {
  const sources = memoryStore();
  const sessionRows = memorySessionStore();
  const sessions: SessionDeps = { sessions: sessionRows, sources: { store: sources, now: () => new Date('2027-01-11T16:00:00Z'), code: () => 'unused' } };
  const packs = memoryPackStore(seed);
  const knowledge = memoryKnowledgeStore();
  const store = memoryDemoStore();
  const model: World['model'] = { calls: [], next: [] };
  const pages = new Map<string, SitePage>();
  const complete: CompleteFn = async (req, signal) => {
    model.calls.push({ system: req.system, user: req.user, temperature: req.temperature });
    const next = model.next.shift() ?? reply('Happy to help. What is your name?');
    if (next instanceof Error) throw next;
    if (next === 'hang') return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    return next;
  };
  const demo: DemoDeps = {
    store, knowledge, sessions, complete,
    fetchPage: async (url) => pages.get(url) ?? null,
    spentToday: async () => 0, capUsd: 5, dailyCalls: 100, siteReadsPerDay: 50,
    model: 'gpt-4o-mini', timeoutMs: 50, now: () => new Date('2027-01-11T16:00:00Z'),
  };
  return { sessions, sessionRows, sources, packs, knowledge, store, model, pages, demo };
}
