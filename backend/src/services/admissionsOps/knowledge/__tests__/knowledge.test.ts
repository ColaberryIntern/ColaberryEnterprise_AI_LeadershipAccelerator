// AO5.4 knowledge: the current approved version wins; drafts, future dates and superseded versions never answer;
// no match is "not known"; versions are added, never edited; a saved finding is kept once.
const docs: Array<Record<string, unknown>> = [];
const findings: Array<Record<string, unknown>> = [];
jest.mock('../../../../models/AdmissionsOpsKnowledgeDocument', () => ({
  __esModule: true,
  default: {
    findOne: jest.fn(async ({ where }: { where: { doc_key: string } }) => docs.filter((d) => d.doc_key === where.doc_key).sort((a, b) => (a.version as number) - (b.version as number))[0] ?? null),
    findAll: jest.fn(async ({ where }: { where?: { doc_key?: string } } = {}) => docs.filter((d) => !where?.doc_key || d.doc_key === where.doc_key).sort((a, b) => (b.version as number) - (a.version as number))),
    max: jest.fn(async (_c: string, { where }: { where: { doc_key: string } }) => { const v = docs.filter((d) => d.doc_key === where.doc_key).map((d) => d.version as number); return v.length ? Math.max(...v) : null; }),
    create: jest.fn(async (r: Record<string, unknown>) => { docs.push(r); return r; }),
  },
}));
jest.mock('../../../../models/AdmissionsOpsSavedFinding', () => ({
  __esModule: true,
  default: {
    findOrCreate: jest.fn(async ({ where, defaults }: { where: { finding_key: string }; defaults: Record<string, unknown> }) => {
      const hit = findings.find((f) => f.finding_key === where.finding_key);
      if (hit) return [hit, false];
      const row = { id: `f-${findings.length + 1}`, created_at: new Date(), ...defaults };
      findings.push(row);
      return [row, true];
    }),
    findAll: jest.fn(async () => findings),
  },
}));

import { currentDocuments, currentVersion, docKeyOf, retrieve, type DocVersion } from '../knowledgeRules';
import { DocumentInput, VersionConflict, addVersion, findingKey, saveFinding } from '../knowledgeStore';

const v = (version: number, status: string, effective_on: string, over: Partial<DocVersion> = {}): DocVersion => ({ doc_key: 'withdrawals', kind: 'policy', title: 'Withdrawals and cancellations',
  area: 'Payment and contract', version, effective_on, status, body: `Version ${version}: a withdrawal request must be in writing.`, channel: null, created_by: 'a', ...over });
const TODAY = '2026-12-02';
beforeEach(() => { docs.length = 0; findings.length = 0; });

describe('AO5.4 the current approved version wins', () => {
  it('the highest approved version already in effect is current', () => {
    expect(currentVersion([v(1, 'approved', '2026-01-01'), v(2, 'approved', '2026-06-01'), v(3, 'approved', '2026-11-01')], TODAY)?.version).toBe(3);
  });
  it('a superseded version is never returned as current, whatever the order it was stored in', () => {
    expect(currentVersion([v(3, 'approved', '2026-11-01'), v(1, 'approved', '2026-01-01'), v(2, 'approved', '2026-06-01')], TODAY)?.version).toBe(3);
  });
  it('a future effective date is not current yet: the earlier version answers until that day', () => {
    const vs = [v(1, 'approved', '2026-01-01'), v(2, 'approved', '2026-12-15')];
    expect(currentVersion(vs, TODAY)?.version).toBe(1);
    expect(currentVersion(vs, '2026-12-15')?.version).toBe(2);
  });
  it('a draft or one under review is never current and does not displace the approved one', () => {
    expect(currentVersion([v(1, 'approved', '2026-01-01'), v(2, 'draft', '2026-01-02'), v(3, 'under_review', '2026-01-03')], TODAY)?.version).toBe(1);
    expect(currentVersion([v(1, 'draft', '2026-01-01')], TODAY)).toBeNull();
  });
  it('a newer retired version withdraws the document: not known; an older retired one changes nothing; a future retirement waits', () => {
    expect(currentVersion([v(2, 'approved', '2026-06-01'), v(3, 'retired', '2026-11-01')], TODAY)).toBeNull();
    expect(retrieve([v(2, 'approved', '2026-06-01'), v(3, 'retired', '2026-11-01')], 'withdrawal writing', TODAY)).toEqual({ known: false, answer: 'not known' });
    expect(currentVersion([v(1, 'retired', '2026-01-01'), v(2, 'approved', '2026-06-01')], TODAY)?.version).toBe(2);
    expect(currentVersion([v(2, 'approved', '2026-06-01'), v(3, 'retired', '2026-12-15')], TODAY)?.version).toBe(2);
  });
  it('one current version per document; a document with none is left out', () => {
    const all = [v(1, 'approved', '2026-01-01'), v(1, 'draft', '2026-01-01', { doc_key: 'metrics', title: 'Metric definitions' })];
    expect(currentDocuments(all, TODAY).map((d) => d.doc_key)).toEqual(['withdrawals']);
  });
});

describe('AO5.4 retrieval', () => {
  const all = [v(1, 'approved', '2026-01-01', { body: 'Old rule: verbal withdrawal accepted.' }), v(2, 'approved', '2026-06-01'), v(3, 'draft', '2026-07-01', { body: 'Draft: withdrawal by text message.' })];
  it('answers from the current version only, with its version and effective date', () => {
    const r = retrieve(all, 'withdrawal writing', TODAY);
    expect(r).toMatchObject({ known: true, matches: [{ doc_key: 'withdrawals', version: 2, effective_on: '2026-06-01' }] });
  });
  it('words only in a superseded or draft version find nothing: not known', () => {
    expect(retrieve(all, 'verbal', TODAY)).toEqual({ known: false, answer: 'not known' });
    expect(retrieve(all, 'text message', TODAY)).toEqual({ known: false, answer: 'not known' });
    expect(retrieve(all, 'refund forgiveness', TODAY)).toEqual({ known: false, answer: 'not known' });
    expect(retrieve(all, 'a', TODAY)).toEqual({ known: false, answer: 'not known' });
  });
  it('a document key comes from its title', () => { expect(docKeyOf('Withdrawals, cancellations & settlements!')).toBe('withdrawals-cancellations-settlements'); });
});

describe('AO5.4 versions are added, never edited', () => {
  const input = (over: Record<string, unknown> = {}) => DocumentInput.parse({ kind: 'policy', title: 'Withdrawals and cancellations', area: 'Payment and contract', effective_on: '2026-12-01', status: 'draft', body: 'b', ...over });
  it('a new document is version 1; a new version of it is 2; the first is untouched', async () => {
    expect((await addVersion(input(), 'taiwo@example.test')).version).toBe(1);
    expect((await addVersion(input({ doc_key: 'withdrawals-and-cancellations', body: 'b2' }), 'ali@example.test')).version).toBe(2);
    expect(docs.map((d) => [d.version, d.body, d.created_by])).toEqual([[1, 'b', 'taiwo@example.test'], [2, 'b2', 'ali@example.test']]);
  });
  it('a new version keeps the document kind, whatever the input says', async () => {
    await addVersion(input(), 'a');
    expect((await addVersion(input({ doc_key: 'withdrawals-and-cancellations', kind: 'template' }), 'a')).kind).toBe('policy');
  });
  it('adding a second document with the same title is refused: add a version instead', async () => {
    await addVersion(input(), 'a');
    await expect(addVersion(input(), 'a')).rejects.toBeInstanceOf(VersionConflict);
  });
  it('input is checked: unknown kind or status, a fake date, an extra field', () => {
    for (const bad of [{ kind: 'memo' }, { status: 'final' }, { effective_on: '2026-02-31x' }, { sneaky: 1 }]) {
      expect(DocumentInput.safeParse({ kind: 'policy', title: 't', area: 'a', effective_on: '2026-12-01', status: 'draft', body: 'b', ...bad }).success).toBe(false);
    }
  });
});

describe('AO5.4 saved findings are kept once', () => {
  const F = { enterprise_ref: 'e-1', subject_label: 'Renee Okafor', conclusion: 'Contract cancelled by TFC; academics active', open_questions: ['Has TFC charged off?'] };
  it('saving the same finding twice keeps one row; a different conclusion is a new finding', async () => {
    expect(await saveFinding(F, 'taiwo@example.test')).toEqual({ id: 'f-1', created: true });
    expect(await saveFinding({ ...F, conclusion: '  CONTRACT cancelled by TFC; academics active ' }, 'ali@example.test')).toEqual({ id: 'f-1', created: false });
    expect(await saveFinding({ ...F, conclusion: 'Paid, activation never ran' }, 'a')).toMatchObject({ created: true });
    expect(findings).toHaveLength(2);
    expect(findingKey('e-1', 'x')).not.toBe(findingKey('e-2', 'x'));
  });
});
