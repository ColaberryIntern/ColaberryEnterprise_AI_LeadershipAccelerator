/** Release 5, W4: grid changes drafted from two weeks of results, stored once, applied only when Ali approves. */
import { RANK_FIELDS } from './fixtures/rankWorld';
import { NO_NUMBERS, type Published, type Snapshot } from '../performanceStore';
import type { ClickRow } from '../resultsStore';
import type { ProgramView } from '../programStore';
import type { EvalRows } from '../whatsWorking';
import { currentValue, draftProposals, editedGrid, type ProposalDraft } from '../gridProposals';
import { decideProposal, type ChangeKey, type ProposalStore, type ProposalTx, type StoredProposal } from '../gridProposalStore';
import { DISMISS_DAYS, runGridProposals, type ProposalJobDeps } from '../gridProposalsJob';

const BRAND = 'b0000000-0000-4000-8000-000000000001';
const OTHER = 'b0000000-0000-4000-8000-000000000002';
const W = '2027-02-01';
const MONDAY_6AM = new Date('2027-02-08T12:00:00Z'); // Monday Feb 8, 6:00 AM Central: W = last Monday = Feb 1
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const program = (fields: Record<string, unknown> = RANK_FIELDS, brand_id = BRAND): ProgramView =>
  clone({ id: `p-${brand_id}`, tenant_id: 't', brand_id, updated_at: '', fields: { ...fields, enabled: true } });

type Spec = { format: string; score: number; slot?: string; at?: string };
/** Posts scored by tracked clicks only (3 points a click), each with a snapshot so none is no_file. */
function rows(specs: Spec[]): EvalRows {
  const published: Published[] = specs.map((s, i) => ({
    subject: { kind: 'post', id: id(i + 1) }, title: `P${i}`, url: null, external_id: null, published_at: s.at ?? '2027-01-20T18:00:00.000Z',
    pillar: null, format: s.format, post_kind: null, source: null, slot: s.slot ?? null,
  }));
  const clicks: ClickRow[] = specs.flatMap((s, i) => Array.from({ length: s.score / 3 }, (_, k) => ({
    id: `c${i}-${k}`, kind: 'offer_post' as const, ref: id(i + 1), at: s.at ? '2027-02-04T18:00:00.000Z' : '2027-01-21T18:00:00.000Z',
  })));
  const snapshots: Snapshot[] = specs.map((_, i) => ({ id: `s${i}`, subject: { kind: 'post', id: id(i + 1) }, source: 'import', captured_on: '2027-01-25', period_days: 0, numbers: NO_NUMBERS }));
  return { published, clicks, signups: [], snapshots };
}
const five = (format: string, score: number, extra: Partial<Spec> = {}): Spec[] => Array.from({ length: 5 }, () => ({ format, score, ...extra }));
const TWO_WEEKS = rows([...five('text', 3), ...five('document', 30)]);

describe('draftProposals (pure)', () => {
  it('two weeks running: one proposal for the trailing format, in the slot that holds it, to the beating format', () => {
    const [p, ...rest] = draftProposals(program(), TWO_WEEKS, W);
    expect(rest).toEqual([]);
    expect(p).toMatchObject({ brand_id: BRAND, week_start: W, slot_key: 'wed.am', field: 'format', from_value: 'text', to_value: 'document' });
    expect(p.reason).toBe('Format "text" trailed two weeks running (median score 3, 5 posts) while "document" beat the brand (median 30, 5 posts). Change wed.am from text to document.');
    expect(p.evidence).toMatchObject({ week: W, before_week: '2027-01-25', brand_median: 16.5, slot: { key: 'wed.am', position: 5, score: null, posts: [] } });
    expect(p.evidence.trailing.post_ids).toHaveLength(5);
  });

  it('one week only gives none', () => {
    // Half the posts went out in week W, so the week before has 5 posts in all: too few to judge.
    const r = rows([...five('text', 3), ...five('document', 30)].map((s, i) => (i % 2 ? { ...s, at: '2027-02-03T18:00:00.000Z' } : s)));
    expect(draftProposals(program(), r, W)).toEqual([]);
  });

  it('the lowest-scoring slot holding the value is chosen; scored slots before empty ones; ties by grid order', () => {
    const video = [...[3, 3, 3].map((score) => ({ format: 'video', score, slot: 'thu.pm' })), ...[6, 6].map((score) => ({ format: 'video', score, slot: 'tue.pm' }))];
    expect(draftProposals(program(), rows([...video, ...five('document', 30)]), W).map((p) => p.slot_key)).toEqual(['thu.pm']);
    const flat = rows([...five('video', 3), ...five('document', 30)]);
    expect(draftProposals(program(), flat, W).map((p) => p.slot_key)).toEqual(['mon.pm']); // no slot has posts: grid order
  });

  it('only values from the program\'s own lists, and nothing without a beating group', () => {
    const noDocument = { ...RANK_FIELDS, slot_grid: { ...RANK_FIELDS.slot_grid, slots: RANK_FIELDS.slot_grid.slots.filter((s) => s.format !== 'document') } };
    expect(draftProposals(program(noDocument), TWO_WEEKS, W)).toEqual([]);
    expect(draftProposals(program(), rows([...five('text', 6), ...five('document', 9)]), W)).toEqual([]); // brand median 7.5: both level
  });

  it('a kind of post is never proposed: it is not a grid field', () => {
    const r = rows([...five('text', 3), ...five('document', 30)]);
    r.published.forEach((p, i) => { p.post_kind = i < 5 ? 'other' : 'role_shift'; p.format = null; });
    expect(draftProposals(program(), r, W)).toEqual([]);
  });

  it('editedGrid changes exactly one field of one slot', () => {
    const before = program();
    const after = editedGrid(before, 'wed.am', 'format', 'document') as { slots: Array<Record<string, unknown>> };
    const was = (before.fields.slot_grid as { slots: object[] }).slots;
    expect(after.slots.flatMap((s, i) => (JSON.stringify(s) === JSON.stringify(was[i]) ? [] : [i]))).toEqual([4]);
    expect(after.slots[4]).toEqual({ ...was[4], format: 'document' });
    expect(after).toMatchObject({ slot_times_local: RANK_FIELDS.slot_grid.slot_times_local });
    expect(editedGrid(before, 'xyz.am', 'format', 'document')).toBeNull();
    expect(currentValue(before, 'wed.am', 'format')).toBe('text');
  });
});

/** An in-memory store with the database's rules: unique per change and week, and a transaction that rolls back on throw. */
function world(start: ProgramView = program()) {
  let db = { programs: [start, program(RANK_FIELDS, OTHER)], proposals: [] as StoredProposal[], edits: [] as Array<{ programId: string; edit: unknown }> };
  let n = 0;
  let failMark = false;
  const reads = { insert: 0, dismissedSince: 0 };
  const sameChange = (p: ChangeKey, k: ChangeKey) => p.brand_id === k.brand_id && p.slot_key === k.slot_key && p.field === k.field && p.from_value === k.from_value && p.to_value === k.to_value;
  const store: ProposalStore = {
    async insert(d: ProposalDraft) {
      reads.insert += 1;
      if (db.proposals.some((p) => sameChange(p, d) && p.week_start === d.week_start)) return false;
      n += 1;
      db.proposals.push({ ...d, id: id(900 + n), state: 'pending', decided_by: null, decided_at: null, created_at: new Date().toISOString() });
      return true;
    },
    async dismissedSince(k, since) { reads.dismissedSince += 1; return db.proposals.some((p) => sameChange(p, k) && p.state === 'dismissed' && !!p.decided_at && Date.parse(p.decided_at) > since.getTime()); },
    async pending(b) { return db.proposals.filter((p) => p.brand_id === b && p.state === 'pending'); },
    async transaction(fn) {
      const saved = clone(db);
      const tx: ProposalTx = {
        async lockProposal(b, pid) { return clone(db.proposals.find((p) => p.id === pid && p.brand_id === b) ?? null); }, // a copy, like a row read
        async lockProgram(b) { return clone(db.programs.find((p) => p.brand_id === b) ?? null); },
        async applyEdit(programId, edit) {
          db.edits.push({ programId, edit });
          const p = db.programs.find((x) => x.id === programId)!;
          p.fields = { ...p.fields, ...(edit as Record<string, unknown>) };
          return { changed: Object.keys(edit) };
        },
        async markDecided(pid, state, actor, at) {
          if (failMark) throw Object.assign(new Error('connection reset'), { name: 'SequelizeConnectionError' });
          Object.assign(db.proposals.find((p) => p.id === pid)!, { state, decided_by: actor, decided_at: at.toISOString() });
        },
      };
      try { return await fn(tx); } catch (e) { db = saved; throw e; }
    },
  };
  return { store, reads, get db() { return db; }, failNextMark: () => { failMark = true; }, editGrid: (f: (p: ProgramView) => void) => f(db.programs[0]) };
}

describe('the Monday job', () => {
  const deps = (w: ReturnType<typeof world>, over: Partial<ProposalJobDeps> = {}): ProposalJobDeps => ({
    enabled: () => true, programs: async () => [w.db.programs[0]], rows: async () => TWO_WEEKS, store: w.store, now: () => MONDAY_6AM, ...over,
  });
  beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => jest.restoreAllMocks());

  it('two ticks write one row', async () => {
    const w = world();
    expect(await runGridProposals(deps(w))).toMatchObject({ outcome: 'ran', brands: [{ week_start: W, drafted: 1, created: 1, existed: 0 }] });
    expect(await runGridProposals(deps(w))).toMatchObject({ outcome: 'ran', brands: [{ drafted: 1, created: 0, existed: 1 }] });
    expect(w.db.proposals).toHaveLength(1);
  });

  it('switch OFF: disabled, and nothing is read', async () => {
    const w = world();
    const programs = jest.fn(async () => [w.db.programs[0]]);
    const read = jest.fn(async () => TWO_WEEKS);
    expect(await runGridProposals(deps(w, { enabled: () => false, programs, rows: read }))).toEqual({ outcome: 'disabled' });
    expect([programs.mock.calls.length, read.mock.calls.length, w.reads.insert, w.reads.dismissedSince]).toEqual([0, 0, 0, 0]);
  });

  it.each([[27, 0, 1], [29, 1, 0]])('a dismissal %d days ago: created %d, held back %d', async (days, created, dismissed) => {
    const w = world();
    // The same change, proposed the week before and dismissed `days` ago.
    const [draft] = draftProposals(program(), TWO_WEEKS, W);
    await w.store.insert({ ...draft, week_start: '2027-01-25' });
    Object.assign(w.db.proposals[0], { state: 'dismissed', decided_at: new Date(MONDAY_6AM.getTime() - days * 86_400_000).toISOString() });
    expect(DISMISS_DAYS).toBe(28);
    expect(await runGridProposals(deps(w))).toMatchObject({ brands: [{ created, dismissed }] });
  });

  it('one brand failing is logged and the next brand still runs', async () => {
    const w = world();
    const other = program(RANK_FIELDS, OTHER);
    const result = await runGridProposals(deps(w, {
      programs: async () => [other, w.db.programs[0]],
      rows: async (b) => { if (b === OTHER) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); return TWO_WEEKS; },
    }));
    expect(result).toMatchObject({ outcome: 'ran', failed: [{ brand_id: OTHER, error_class: 'TimeoutError' }], brands: [{ brand_id: BRAND, created: 1 }] });
  });
});

describe('decideProposal', () => {
  async function seeded() {
    const w = world();
    await runGridProposals({ enabled: () => true, programs: async () => [w.db.programs[0]], rows: async () => TWO_WEEKS, store: w.store, now: () => MONDAY_6AM });
    return { w, pid: w.db.proposals[0].id };
  }
  beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); });
  afterEach(() => jest.restoreAllMocks());

  it('approve applies one edit that changes exactly one slot field, and records who', async () => {
    const { w, pid } = await seeded();
    const before = clone(w.db.programs[0]);
    expect(await decideProposal(BRAND, pid, 'approve', 'ali', w.store, () => MONDAY_6AM)).toEqual({ id: pid, state: 'approved', changed: true });
    expect(w.db.edits).toHaveLength(1);
    const was = (before.fields.slot_grid as { slots: object[] }).slots;
    const now = (w.db.programs[0].fields.slot_grid as { slots: object[] }).slots;
    expect(now.filter((s, i) => JSON.stringify(s) !== JSON.stringify(was[i]))).toEqual([{ ...was[4], format: 'document' }]);
    expect(w.db.proposals[0]).toMatchObject({ state: 'approved', decided_by: 'ali', decided_at: MONDAY_6AM.toISOString() });
  });

  it('approve twice is a no-op the second time', async () => {
    const { w, pid } = await seeded();
    await decideProposal(BRAND, pid, 'approve', 'ali', w.store);
    expect(await decideProposal(BRAND, pid, 'approve', 'ali', w.store)).toEqual({ id: pid, state: 'approved', changed: false });
    expect(w.db.edits).toHaveLength(1);
  });

  it('a grid changed underneath is 409 Expired and nothing is written', async () => {
    const { w, pid } = await seeded();
    w.editGrid((p) => { (p.fields.slot_grid as { slots: Array<{ format: string }> }).slots[4].format = 'poll_or_text'; });
    await expect(decideProposal(BRAND, pid, 'approve', 'ali', w.store)).rejects.toMatchObject({ status: 409, errorClass: 'Expired' });
    expect([w.db.edits.length, w.db.proposals[0].state]).toEqual([0, 'pending']);
  });

  it('a database error after the edit rolls everything back: still pending, grid unchanged', async () => {
    const { w, pid } = await seeded();
    const before = clone(w.db.programs[0]);
    w.failNextMark();
    await expect(decideProposal(BRAND, pid, 'approve', 'ali', w.store)).rejects.toMatchObject({ name: 'SequelizeConnectionError' });
    expect([w.db.proposals[0].state, w.db.edits.length]).toEqual(['pending', 0]);
    expect(w.db.programs[0]).toEqual(before);
  });

  it('dismiss marks it dismissed, twice is a no-op, and the grid is untouched; the other way after a decision is 409', async () => {
    const { w, pid } = await seeded();
    expect(await decideProposal(BRAND, pid, 'dismiss', 'ali', w.store)).toEqual({ id: pid, state: 'dismissed', changed: true });
    expect(await decideProposal(BRAND, pid, 'dismiss', 'ali', w.store)).toEqual({ id: pid, state: 'dismissed', changed: false });
    expect(w.db.edits).toEqual([]);
    await expect(decideProposal(BRAND, pid, 'approve', 'ali', w.store)).rejects.toMatchObject({ status: 409, errorClass: 'Conflict' });
  });

  it('another brand\'s proposal or an unknown id is 404 and nothing changes', async () => {
    const { w, pid } = await seeded();
    await expect(decideProposal(OTHER, pid, 'approve', 'ali', w.store)).rejects.toMatchObject({ status: 404, errorClass: 'NotFound' });
    await expect(decideProposal(BRAND, id(1), 'dismiss', 'ali', w.store)).rejects.toMatchObject({ status: 404 });
    expect([w.db.proposals[0].state, w.db.edits.length]).toEqual(['pending', 0]);
  });
});
