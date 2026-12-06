/** MK1.2 repository: validation, truncation, the dedupe upsert shape, listing filters, and the atomic transition. */
const query = jest.fn();
const transaction = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a), transaction: (...a: unknown[]) => transaction(...a) } }));

import {
  normalizeNew, capDescription, upsertOpportunity, getOpportunity, listOpportunities, transitionOpportunity, toOpportunity, transitionKey, saveScore,
  OpportunityValidationError, OpportunityNotFoundError, MAX_DESCRIPTION, type NewOpportunity,
} from '../opportunityRepo';
import { IllegalTransitionError } from '../opportunityStatus';

const base: NewOpportunity = { source: 'upwork', sourceJobId: ' job-1 ', title: '  Build an AI intake agent ' };
const row = (over: Record<string, unknown> = {}) => ({
  id: 'o1', source: 'upwork', source_job_id: 'job-1', title: 't', status: 'new', budget_min: '1000.00', budget_max: null,
  skills: null, matched_service_ids: null, bc_list_id: '123', created_at: new Date(0), updated_at: new Date(0),
  content_fetched_at: new Date(), content_purged_at: null, ...over, // fresh text by default (MK1.4 masks anything past 24 h)
});
const person = { kind: 'person' as const, email: 'approver@example.com' };
const system = { kind: 'system' as const, name: 'scorer' };

beforeEach(() => {
  query.mockReset(); transaction.mockReset();
  transaction.mockImplementation(async (fn: (t: unknown) => unknown) => fn('TX'));
});

describe('normalizeNew', () => {
  it('trims ids and titles and defaults budgetType', () => {
    const n = normalizeNew({ ...base, skills: [' llm ', '', 'rag'] });
    expect(n).toMatchObject({ sourceJobId: 'job-1', title: 'Build an AI intake agent', budgetType: 'unknown', skills: ['llm', 'rag'] });
  });
  it.each([
    [{ source: 'craigslist' }, 'source'], [{ sourceJobId: '  ' }, 'sourceJobId'], [{ sourceJobId: 'x'.repeat(201) }, 'sourceJobId'],
    [{ title: ' ' }, 'title'], [{ budgetType: 'weekly' }, 'budgetType'], [{ budgetMin: -1 }, 'budgetMin'],
    [{ budgetMax: Number.NaN }, 'budgetMax'], [{ proposalsCount: -3 }, 'proposalsCount'],
  ])('rejects %p', (over, field) => {
    expect(() => normalizeNew({ ...base, ...(over as Partial<NewOpportunity>) })).toThrow(OpportunityValidationError);
    expect(() => normalizeNew({ ...base, ...(over as Partial<NewOpportunity>) })).toThrow(field);
  });
  it('accepts 0 budgets and 0 proposals (boundary)', () => {
    expect(() => normalizeNew({ ...base, budgetMin: 0, budgetMax: 0, proposalsCount: 0 })).not.toThrow();
  });
});

describe('capDescription', () => {
  it('passes null and short text through, and keeps exactly MAX_DESCRIPTION unchanged', () => {
    expect(capDescription(null)).toBeNull();
    expect(capDescription('hi')).toBe('hi');
    const exact = 'a'.repeat(MAX_DESCRIPTION);
    expect(capDescription(exact)).toBe(exact);
  });
  it('truncates one character over to MAX_DESCRIPTION with a marker naming the original length', () => {
    const out = capDescription('a'.repeat(MAX_DESCRIPTION + 1))!;
    expect(out.length).toBe(MAX_DESCRIPTION);
    expect(out).toMatch(/\[truncated: the original description was 50001 characters\]$/);
  });
});

describe('upsertOpportunity', () => {
  it('inserts with ON CONFLICT that refreshes only proposals_count and updated_at while the text is live', async () => {
    query.mockResolvedValueOnce([[{ ...row(), inserted: true }]]);
    const r = await upsertOpportunity({ ...base, skills: ['llm'], client: { payment_verified: true }, proposalsCount: 5 });
    expect(r.inserted).toBe(true);
    const [sql, opts] = query.mock.calls[0];
    expect(sql).toMatch(/ON CONFLICT \(source, source_job_id\) DO UPDATE/);
    const set = sql.split('DO UPDATE')[1].split('RETURNING')[0];
    expect(set).toMatch(/ELSE COALESCE\(EXCLUDED\.proposals_count, m\.proposals_count\) END/);
    expect(set).toMatch(/updated_at = now\(\)/);
    expect(set).not.toMatch(/status|score|band|bc_list|pulled_by/);
    // MK1.4: text columns change ONLY when the stored text has expired; a live row keeps its own text.
    for (const col of ['title', 'description', 'client', 'skills', 'raw', 'budget_min', 'posted_at']) {
      expect(set).toMatch(new RegExp(`${col} = CASE WHEN \\(m\\.content_purged_at IS NOT NULL[\\s\\S]*?THEN EXCLUDED\\.${col} ELSE m\\.${col} END`));
    }
    expect(set).toMatch(/make_interval\(hours => 24\)/);
    expect(set).toMatch(/content_fetched_at = CASE WHEN [\s\S]*? THEN now\(\) ELSE m\.content_fetched_at END/);
    expect(set).toMatch(/content_purged_at = CASE WHEN [\s\S]*? THEN NULL ELSE m\.content_purged_at END/);
    expect(sql).toMatch(/pulled_by, content_fetched_at\)/);
    expect(opts.bind.slice(0, 2)).toEqual(['upwork', 'job-1']);
    expect(opts.bind[8]).toBe('{"payment_verified":true}');
  });
  it('reports a repeat as not inserted (idempotent: same row comes back)', async () => {
    query.mockResolvedValue([[{ ...row(), inserted: false }]]);
    const a = await upsertOpportunity(base); const b = await upsertOpportunity(base);
    expect(a.inserted).toBe(false);
    expect(b.opportunity.id).toBe(a.opportunity.id);
  });
  it('boundary: empty skills and a null budget bind as an empty array and nulls', async () => {
    query.mockResolvedValueOnce([[{ ...row({ budget_min: null }), inserted: true }]]);
    const r = await upsertOpportunity({ ...base, skills: [], budgetMin: null, budgetMax: null });
    const bind = query.mock.calls[0][1].bind;
    expect(bind[6]).toBeNull(); expect(bind[7]).toBeNull(); expect(bind[9]).toEqual([]);
    expect(r.opportunity).toMatchObject({ budgetMin: null, skills: [] });
  });
  it('never reaches the database with invalid input', async () => {
    await expect(upsertOpportunity({ ...base, title: '' })).rejects.toThrow(OpportunityValidationError);
    expect(query).not.toHaveBeenCalled();
  });
  it('propagates a database error', async () => {
    query.mockRejectedValueOnce(new Error('connection reset'));
    await expect(upsertOpportunity(base)).rejects.toThrow('connection reset');
  });
});

describe('reads: MK1.4 masking past 24 hours', () => {
  const NOW = new Date('2026-12-06T12:00:00Z');
  const ago = (ms: number) => new Date(NOW.getTime() - ms);
  const H = 3_600_000;
  const full = { description: 'secret job text', client: { country: 'US' }, skills: ['llm'], proposals_count: 7, posted_at: ago(H), raw: { a: 1 }, score: 80, band: 'go', status: 'scored' };
  it('23 h 59 m old: text shown, contentExpired false', () => {
    const o = toOpportunity(row({ ...full, content_fetched_at: ago(24 * H - 60_000) }), NOW);
    expect(o).toMatchObject({ contentExpired: false, title: 't', description: 'secret job text', budgetMin: 1000, skills: ['llm'] });
  });
  it('exactly 24 h old: masked (title placeholder, text gone), score/band/status kept', () => {
    const o = toOpportunity(row({ ...full, content_fetched_at: ago(24 * H) }), NOW);
    expect(o).toMatchObject({ contentExpired: true, title: 'Upwork job job-1', description: null, budgetMin: null, budgetMax: null, client: null, skills: [], proposalsCount: null, postedAt: null });
    expect(o).toMatchObject({ score: 80, band: 'go', status: 'scored', sourceJobId: 'job-1', bcListId: '123' });
  });
  it('purged rows are masked even if the clock was just reset', () => {
    expect(toOpportunity(row({ ...full, content_purged_at: NOW }), NOW).contentExpired).toBe(true);
  });
  it('no content_fetched_at falls back to created_at (fresh: shown; old: masked)', () => {
    expect(toOpportunity(row({ ...full, content_fetched_at: null, created_at: ago(H) }), NOW).contentExpired).toBe(false);
    expect(toOpportunity(row({ ...full, content_fetched_at: null, created_at: ago(25 * H) }), NOW).description).toBeNull();
  });
});

describe('reads', () => {
  it('toOpportunity normalizes NUMERIC strings, null arrays and the BIGINT list id', () => {
    const o = toOpportunity(row());
    expect(o).toMatchObject({ budgetMin: 1000, budgetMax: null, skills: [], matchedServiceIds: [], bcListId: '123', budgetType: 'unknown' });
  });
  it('getOpportunity returns null for an unknown id', async () => {
    query.mockResolvedValueOnce([[]]);
    await expect(getOpportunity('nope')).resolves.toBeNull();
  });
  it('listOpportunities binds filters and clamps the limit', async () => {
    query.mockResolvedValueOnce([[row()]]);
    await listOpportunities({ statuses: ['new', 'scored'], bands: ['go'], limit: 10_000 });
    const [sql, opts] = query.mock.calls[0];
    expect(sql).toMatch(/status = ANY\(\$1::text\[\]\) AND band = ANY\(\$2::text\[\]\)/);
    expect(opts.bind).toEqual([['new', 'scored'], ['go'], 500]);
  });
  it('listOpportunities with no filters has no WHERE and a default limit', async () => {
    query.mockResolvedValueOnce([[]]);
    await listOpportunities();
    expect(query.mock.calls[0][0]).not.toMatch(/WHERE/);
    expect(query.mock.calls[0][1].bind).toEqual([200]);
  });
});

describe('transitionOpportunity', () => {
  it('locks the row, updates the status and writes one event, in one transaction', async () => {
    query.mockResolvedValueOnce([[{ status: 'scored' }]]).mockResolvedValueOnce([[{ n: 0 }]]).mockResolvedValue([[]]);
    await expect(transitionOpportunity('o1', 'opened', person, 'looks good')).resolves.toEqual({ from: 'scored', to: 'opened', same: false });
    expect(query.mock.calls[0][0]).toMatch(/FOR UPDATE/);
    expect(query.mock.calls[1][0]).toMatch(/SELECT count\(\*\)/);
    expect(query.mock.calls[2][0]).toMatch(/UPDATE marketplace_opportunities SET status/);
    expect(query.mock.calls[3][0]).toMatch(/ON CONFLICT \(opportunity_id, transition_key\) DO NOTHING/);
    expect(query.mock.calls[3][1].bind).toEqual(['o1', 'scored', 'opened', 'person', 'approver@example.com', 'looks good', 'scored->opened#1']);
    for (const c of query.mock.calls) expect(c[1].transaction).toBe('TX');
  });
  it('a rework loop takes the next key: the second drafting->draft_ready is #2', async () => {
    query.mockResolvedValueOnce([[{ status: 'drafting' }]]).mockResolvedValueOnce([[{ n: 1 }]]).mockResolvedValue([[]]);
    await transitionOpportunity('o1', 'draft_ready', { kind: 'system', name: 'drafter' });
    expect(query.mock.calls[3][1].bind[6]).toBe('drafting->draft_ready#2');
  });
  it('transitionKey format', () => {
    expect(transitionKey('new', 'scored', 1)).toBe('new->scored#1');
  });
  it('same status is a no-op: no update, no event', async () => {
    query.mockResolvedValueOnce([[{ status: 'opened' }]]);
    await expect(transitionOpportunity('o1', 'opened', person)).resolves.toMatchObject({ same: true });
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('the system cannot submit: refused before any write', async () => {
    query.mockResolvedValueOnce([[{ status: 'draft_ready' }]]);
    await expect(transitionOpportunity('o1', 'submitted', system)).rejects.toThrow(IllegalTransitionError);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('an unknown target is refused without opening a transaction', async () => {
    await expect(transitionOpportunity('o1', 'bogus', person)).rejects.toThrow(IllegalTransitionError);
    expect(transaction).not.toHaveBeenCalled();
  });
  it('an unknown id is OpportunityNotFoundError', async () => {
    query.mockResolvedValueOnce([[]]);
    await expect(transitionOpportunity('nope', 'opened', person)).rejects.toThrow(OpportunityNotFoundError);
  });
  it('a failed event insert rejects (the transaction rolls the status back)', async () => {
    query.mockResolvedValueOnce([[{ status: 'scored' }]]).mockResolvedValueOnce([[{ n: 0 }]]).mockResolvedValueOnce([[]]).mockRejectedValueOnce(new Error('insert failed'));
    await expect(transitionOpportunity('o1', 'opened', person)).rejects.toThrow('insert failed');
  });
});

describe('saveScore (MK1.5)', () => {
  const fields = { score: 72, band: 'go', breakdown: [{ factor: 'budget', points: 20 }], matchedServiceIds: ['s1'], matchedCaseStudyIds: [] };
  it('writes score, band, breakdown and matches (never the status)', async () => {
    query.mockResolvedValueOnce([[{ id: 'o1' }]]);
    await saveScore('o1', fields);
    const [sql, opts] = query.mock.calls[0];
    expect(sql).toMatch(/UPDATE marketplace_opportunities/);
    expect(sql).not.toMatch(/status/);
    expect(opts.bind).toEqual(['o1', 72, 'go', JSON.stringify(fields.breakdown), ['s1'], []]);
  });
  it('an unknown id is OpportunityNotFoundError', async () => {
    query.mockResolvedValueOnce([[]]);
    await expect(saveScore('nope', fields)).rejects.toThrow(OpportunityNotFoundError);
  });
});
