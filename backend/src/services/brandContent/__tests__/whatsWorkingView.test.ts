/** Release 5, W6: what's working as the Results screens show it (pure view + its reader). */
import { RANK_FIELDS } from './fixtures/rankWorld';
import { NO_NUMBERS, type Published, type Snapshot } from '../performanceStore';
import type { ClickRow } from '../resultsStore';
import type { ProgramView } from '../programStore';
import type { StoredProposal } from '../gridProposalStore';
import type { EvalRows } from '../whatsWorking';
import { pendingView, readWhatsWorking, whatsWorkingView } from '../whatsWorkingView';

const BRAND = 'b0000000-0000-4000-8000-000000000001';
const W = '2027-02-01';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const program = (): ProgramView => JSON.parse(JSON.stringify({ id: 'p', tenant_id: 't', brand_id: BRAND, updated_at: '', fields: { ...RANK_FIELDS, enabled: true } }));

type Spec = { format: string; score: number; kind?: string };
function rows(specs: Spec[]): EvalRows {
  const published: Published[] = specs.map((s, i) => ({
    subject: { kind: 'post', id: id(i + 1) }, title: `P${i}`, url: null, external_id: null, published_at: '2027-01-20T18:00:00.000Z',
    pillar: null, format: s.format, post_kind: s.kind ?? null, source: null, slot: null,
  }));
  const clicks: ClickRow[] = specs.flatMap((s, i) => Array.from({ length: s.score / 3 }, (_, k) => ({ id: `c${i}-${k}`, kind: 'offer_post' as const, ref: id(i + 1), at: '2027-01-21T18:00:00.000Z' })));
  const snapshots: Snapshot[] = specs.map((_, i) => ({ id: `s${i}`, subject: { kind: 'post', id: id(i + 1) }, source: 'import', captured_on: '2027-01-25', period_days: 0, numbers: NO_NUMBERS }));
  return { published, clicks, signups: [], snapshots };
}
const five = (format: string, score: number, kind?: string): Spec[] => Array.from({ length: 5 }, () => ({ format, score, kind }));
const proposal = (o: Partial<StoredProposal> = {}): StoredProposal => ({
  id: id(900), brand_id: BRAND, week_start: W, slot_key: 'wed.am', field: 'format', from_value: 'text', to_value: 'document',
  reason: 'Format "text" trailed two weeks running.', evidence: {} as StoredProposal['evidence'], state: 'pending', decided_by: null, decided_at: null, created_at: '', ...o,
});

describe('whatsWorkingView (pure)', () => {
  it('every kind, pillar and format with its verdict and post count: beats first, then trails; (pillar, source) never shown', () => {
    const v = whatsWorkingView(rows([...five('text', 3, 'role_shift'), ...five('document', 30)]), W, [], program());
    if (!v.available) throw new Error('expected available');
    expect([v.window_posts, v.too_few, v.brand_median, v.min_posts]).toEqual([10, false, 16.5, 10]);
    expect(v.groups.map((g) => [g.dimension, g.value, g.verdict, g.posts])).toEqual([
      ['format', 'document', 'beats', 5], ['post_kind', 'role_shift', 'trails', 5], ['format', 'text', 'trails', 5], // equal medians: by label
    ]);
    expect(v.groups[0].label).toBe('Document posts (format)');
    expect(v.groups[1].label).toBe('Role Shift posts');
    expect(v.groups.some((g) => (g.dimension as string) === 'pillar_source')).toBe(false);
  });

  it('too few posts says so with the real count, and the groups read too_few', () => {
    const v = whatsWorkingView(rows([...five('text', 3), { format: 'document', score: 30 }]), W, [], program());
    if (!v.available) throw new Error('expected available');
    expect([v.window_posts, v.too_few]).toEqual([6, true]);
    expect(new Set(v.groups.map((g) => g.verdict))).toEqual(new Set(['too_few']));
  });

  it('a pending change still on the grid is live; one whose slot moved on is expired', () => {
    expect(pendingView(proposal(), program()).expired).toBe(false);
    expect(pendingView(proposal({ from_value: 'video' }), program())).toMatchObject({ expired: true, slot_key: 'wed.am', to_value: 'document' });
  });

  it('evaluate failing: not available with a stable error class, and the pending list still shows', () => {
    const bad = { published: null, clicks: [], signups: [], snapshots: [] } as unknown as EvalRows;
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const v = whatsWorkingView(bad, W, [proposal()], program());
    expect(v).toMatchObject({ available: false, week: W, error_class: 'TypeError' });
    expect(v.pending).toHaveLength(1);
    expect(err).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(err.mock.calls[0][0]))).toMatchObject({ level: 'error', event: 'brand_whats_working_evaluate_failed', outcome: 'failure', error_class: 'TypeError', context: { where: 'results', week: W } });
    err.mockRestore();
  });
});

describe('readWhatsWorking', () => {
  it('reads with the week of the latest finished Monday, for this brand only', async () => {
    const reads = { rows: jest.fn().mockResolvedValue(rows([])), pending: jest.fn().mockResolvedValue([proposal()]), today: () => '2027-02-10' };
    const v = await readWhatsWorking(program(), reads);
    expect(v.week).toBe(W);
    expect(reads.rows).toHaveBeenCalledWith(BRAND);
    expect(reads.pending).toHaveBeenCalledWith(BRAND);
    expect(v.pending.map((p) => p.id)).toEqual([id(900)]);
  });

  it('a failed read is thrown to the route (its 500), never a half answer', async () => {
    const reads = { rows: jest.fn().mockRejectedValue(new Error('db down')), pending: jest.fn().mockResolvedValue([]), today: () => '2027-02-10' };
    await expect(readWhatsWorking(program(), reads)).rejects.toThrow('db down');
  });
});
