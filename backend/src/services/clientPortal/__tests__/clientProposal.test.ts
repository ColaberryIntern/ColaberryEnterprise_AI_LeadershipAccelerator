/**
 * EP2.2 Proposal room, service level (database mocked):
 *  - the client screen reads only through the wall, shows the current version, lists only shared documents, threads
 *    questions with replies, and says who may accept (admin, once);
 *  - accepting: 404 unpublished, 409 an older or changed version, one record on a double accept (ON CONFLICT);
 *  - questions: only on a section the proposal has, idempotent on client_key;
 *  - staff: a version number is MAX+1 in one insert, a concurrent duplicate is a 409, documents must be this
 *    company's shared files, publishing shares its documents in the same transaction, an accepted version cannot be
 *    unpublished, and internal notes go to the staff-only table.
 */
import { UniqueConstraintError } from 'sequelize';

const mockQuery = jest.fn();
const mockTx = jest.fn();
const mockClientRead = jest.fn();
const mockClientFindOne = jest.fn();
const mockStaffRead = jest.fn();
const mockRoster = jest.fn();
const mockStaffNames = jest.fn();
const mockProposalFindOne = jest.fn();
const mockAcceptFindOne = jest.fn();
const mockCommentFindOne = jest.fn();
const mockFileUpdate = jest.fn();
const mockNoteFindOne = jest.fn();
jest.mock('../../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => mockQuery(...a), transaction: (fn: (t: unknown) => unknown) => { mockTx(); return fn('tx'); } },
}));
jest.mock('../../../models', () => ({
  ClientProposal: { name: 'ClientProposal', findOne: (...a: unknown[]) => mockProposalFindOne(...a) },
  ClientProposalComment: { name: 'ClientProposalComment', findOne: (...a: unknown[]) => mockCommentFindOne(...a) },
  ClientProposalAcceptance: { name: 'ClientProposalAcceptance', findOne: (...a: unknown[]) => mockAcceptFindOne(...a) },
  ClientProposalNote: { name: 'ClientProposalNote', findOne: (...a: unknown[]) => mockNoteFindOne(...a) },
  ClientFile: { name: 'ClientFile', update: (...a: unknown[]) => mockFileUpdate(...a) },
}));
jest.mock('../clientPortalReads', () => ({
  clientRead: (...a: unknown[]) => mockClientRead(...a),
  clientFindOne: (...a: unknown[]) => mockClientFindOne(...a),
  staffRead: (...a: unknown[]) => mockStaffRead(...a),
  companyRoster: (...a: unknown[]) => mockRoster(...a),
  staffDisplayNames: (...a: unknown[]) => mockStaffNames(...a),
}));

/* eslint-disable import/first */
import { threads, currentVersion, documentsOf, ProposalRefused } from '../proposalShared';
import { clientProposalScreen } from '../clientProposal';
import { addClientComment, acceptProposal, acceptSchema } from '../clientProposalWrites';
import { createProposal, setProposalVisibility, replyToComment, addInternalNote, createProposalSchema } from '../staffProposals';
/* eslint-enable import/first */

const ORG = 'org-a';
const F1 = '11111111-1111-4111-8111-111111111111';
const F2 = '22222222-2222-4222-8222-222222222222';
const row = (v: Record<string, unknown>) => ({ ...v, get: (k: string) => v[k], update: jest.fn() });
const proposal = (over: Record<string, unknown> = {}) => row({
  id: 'p3', version: 3, title: 'AI estimating pilot', summary: null, sections: ['Scope', 'Payment milestones'],
  documents: [{ fileId: F1, label: 'Technical proposal' }, { fileId: F2, label: 'Commercial proposal' }], created_at: new Date('2026-11-20T00:00:00Z'), ...over,
});
const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as ProposalRefused; } throw new Error('expected a refusal'); };

beforeEach(() => {
  jest.clearAllMocks();
  mockRoster.mockResolvedValue([{ enrollmentId: 'jordan', name: 'Jordan Lee' }]);
  mockStaffNames.mockResolvedValue(new Map([['william', 'William']]));
  mockQuery.mockResolvedValue([]);
});

describe('EP2.2 pure pieces', () => {
  it('threads: tops in time order with their replies; an orphan reply is dropped', () => {
    const t = threads([
      { id: 'r1', parentId: 'c1', section: 'Scope', body: 'Yes, in v3.', byClient: false, author: 'William', at: '2026-11-20T02:00:00Z' },
      { id: 'c1', parentId: null, section: 'Scope', body: 'Can payment 2 move?', byClient: true, author: 'Jordan Lee', at: '2026-11-20T01:00:00Z' },
      { id: 'x', parentId: 'gone', section: 'Scope', body: 'orphan', byClient: true, author: 'J', at: '2026-11-20T03:00:00Z' },
    ]);
    expect(t).toHaveLength(1);
    expect(t[0].replies.map((r) => r.author)).toEqual(['William']);
    expect(currentVersion([1, 3, 2])).toBe(3);
    expect(currentVersion([])).toBeNull();
    expect(documentsOf([{ fileId: F1, label: 'ok' }, { fileId: 1 }, null])).toEqual([{ fileId: F1, label: 'ok' }]);
  });
});

describe('EP2.2 the client screen', () => {
  it('walled reads only; current version; only shared documents listed; admin may accept once', async () => {
    mockClientRead
      .mockResolvedValueOnce([proposal(), proposal({ id: 'p2', version: 2, created_at: new Date('2026-11-17T00:00:00Z') })])
      .mockResolvedValueOnce([row({ id: F1, original_name: 'technical-v3.pdf' })]) // F2 not shared: drops out
      .mockResolvedValueOnce([row({ id: 'c1', parent_id: null, section: 'Scope', body: 'Q', author_enrollment_id: 'jordan', author_admin_id: null, created_at: new Date('2026-11-20T01:00:00Z') }),
        row({ id: 'r1', parent_id: 'c1', section: 'Scope', body: 'A', author_enrollment_id: null, author_admin_id: 'william', created_at: new Date('2026-11-20T02:00:00Z') })]);
    mockClientFindOne.mockResolvedValueOnce(null);
    const out = await clientProposalScreen(ORG, 'admin');
    expect(mockClientRead.mock.calls.map((c) => [c[0].name, c[1]])).toEqual([['ClientProposal', ORG], ['ClientFile', ORG], ['ClientProposalComment', ORG]]);
    expect(mockClientRead.mock.calls[1][2]).toEqual({ id: [F1, F2] });
    // Questions from EVERY published version (a v2 question must not vanish once v3 is out).
    expect(mockClientRead.mock.calls[2][2]).toEqual({ proposal_id: ['p3', 'p2'] });
    expect(out.proposal!.version).toBe(3);
    expect(out.proposal!.documents).toEqual([{ fileId: F1, label: 'Technical proposal', name: 'technical-v3.pdf' }]);
    expect(out.proposal!.comments[0]).toMatchObject({ author: 'Jordan Lee', replies: [{ author: 'William', body: 'A' }] });
    expect(out.history.map((h) => h.version)).toEqual([3, 2]);
    expect([out.canAccept, out.canComment]).toEqual([true, true]);
  });

  it('an ADMIN cannot accept a version that is already accepted (canAccept false)', async () => {
    mockClientRead.mockResolvedValueOnce([proposal({ documents: [] })]).mockResolvedValueOnce([]);
    mockClientFindOne.mockResolvedValueOnce(row({ signer_name: 'Jordan Lee', signer_title: 'COO', accepted_at: new Date('2026-11-21T00:00:00Z') }));
    const out = await clientProposalScreen(ORG, 'admin');
    expect([out.canAccept, out.canComment]).toEqual([false, true]);
  });

  it('questions asked on an earlier version stay visible, labelled with it, newest version first', async () => {
    const q = (id: string, pid: string, body: string, at: string) => row({ id, proposal_id: pid, parent_id: null, section: 'Scope', body, author_enrollment_id: 'jordan', author_admin_id: null, created_at: new Date(at) });
    mockClientRead
      .mockResolvedValueOnce([proposal({ documents: [] }), proposal({ id: 'p2', version: 2, documents: [] })])
      .mockResolvedValueOnce([q('c2', 'p2', 'old', '2026-11-17T01:00:00Z'), q('c3', 'p3', 'new', '2026-11-20T01:00:00Z')]);
    mockClientFindOne.mockResolvedValueOnce(null);
    const out = await clientProposalScreen(ORG, 'admin');
    expect(out.proposal!.comments.map((c) => [c.body, c.version])).toEqual([['new', 3], ['old', 2]]);
  });

  it('already accepted: nobody can accept again; a viewer cannot comment; nothing published: empty', async () => {
    mockClientRead.mockResolvedValueOnce([proposal({ documents: [] })]).mockResolvedValueOnce([]);
    mockClientFindOne.mockResolvedValueOnce(row({ signer_name: 'Jordan Lee', signer_title: 'COO', accepted_at: new Date('2026-11-21T00:00:00Z') }));
    const out = await clientProposalScreen(ORG, 'viewer');
    expect(out.proposal!.acceptance).toMatchObject({ signerName: 'Jordan Lee', signerTitle: 'COO' });
    expect([out.canAccept, out.canComment]).toEqual([false, false]);
    mockClientRead.mockResolvedValueOnce([]);
    expect(await clientProposalScreen(ORG, 'admin')).toEqual({ proposal: null, history: [], canComment: false, canAccept: false });
  });
});

describe('EP2.2 accepting', () => {
  const body = { signerName: 'Jordan Lee', signerTitle: 'COO', version: 3 };
  const published = (versions = [3, 2]) => { mockClientFindOne.mockResolvedValueOnce(proposal()); mockClientRead.mockResolvedValueOnce(versions.map((version) => row({ version }))); };

  it('records name, title and version once; a second accept returns the first record', async () => {
    published();
    mockQuery.mockResolvedValueOnce([{ id: 'a1' }]);
    mockAcceptFindOne.mockResolvedValue(row({ version: 3, accepted_at: new Date('2026-11-21T00:00:00Z') }));
    expect(await acceptProposal(ORG, 'jordan', 'p3', body)).toEqual({ created: true, version: 3, acceptedAt: '2026-11-21T00:00:00.000Z' });
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/ON CONFLICT \(proposal_id\) DO NOTHING/);
    expect(opts.replacements).toMatchObject({ orgId: ORG, proposalId: 'p3', version: 3, signerName: 'Jordan Lee', signerTitle: 'COO', me: 'jordan' });
    published();
    mockQuery.mockResolvedValueOnce([]);
    expect((await acceptProposal(ORG, 'jordan', 'p3', body)).created).toBe(false);
    expect(mockAcceptFindOne.mock.calls[0][0]).toEqual({ where: { proposal_id: 'p3', org_id: ORG } });
  });

  it('refuses: unpublished 404, an older version 409, a version that changed since loading 409; nothing written', async () => {
    mockClientFindOne.mockResolvedValueOnce(null);
    expect((await refusal(acceptProposal(ORG, 'jordan', 'p3', body))).status).toBe(404);
    published([4, 3]);
    expect((await refusal(acceptProposal(ORG, 'jordan', 'p3', body))).status).toBe(409);
    published();
    expect((await refusal(acceptProposal(ORG, 'jordan', 'p3', { ...body, version: 2 }))).status).toBe(409);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(acceptSchema.safeParse({ ...body, signerName: ' ' }).success).toBe(false);
    expect(acceptSchema.safeParse({ ...body, orgId: 'x' }).success).toBe(false);
  });
});

describe('EP2.2 questions on a section', () => {
  it('only on a section the proposal has; idempotent on client_key; for the session person', async () => {
    mockClientFindOne.mockResolvedValueOnce(proposal());
    expect((await refusal(addClientComment(ORG, 'jordan', 'p3', { section: 'Pricing floor', body: 'x', clientKey: 'k1' }))).status).toBe(400);
    mockClientFindOne.mockResolvedValueOnce(proposal());
    mockQuery.mockResolvedValueOnce([{ id: 'c1' }]);
    expect(await addClientComment(ORG, 'jordan', 'p3', { section: 'Scope', body: 'Can payment 2 move?', clientKey: 'k1' })).toEqual({ created: true });
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    expect(mockQuery.mock.calls[0][1].replacements).toMatchObject({ orgId: ORG, me: 'jordan', section: 'Scope' });
    mockClientFindOne.mockResolvedValueOnce(null);
    expect((await refusal(addClientComment(ORG, 'jordan', 'other', { section: 'Scope', body: 'x', clientKey: 'k2' }))).status).toBe(404);
  });
});

describe('EP2.2 staff side', () => {
  const input = createProposalSchema.parse({ title: 'Pilot', sections: ['Scope'], documents: [{ fileId: F1, label: 'Technical' }], clientKey: 'v-1' });

  it('the version is MAX+1 inside one insert; documents must be this company\'s shared files', async () => {
    mockStaffRead.mockResolvedValueOnce([row({ id: F1 })]);
    mockQuery.mockResolvedValueOnce([{ id: 'p1', version: 1 }]);
    expect(await createProposal(ORG, 'william', input)).toEqual({ created: true, id: 'p1', version: 1 });
    expect(mockStaffRead.mock.calls[0].slice(1, 3)).toEqual([ORG, { id: [F1], direction: 'to_client' }]);
    expect(mockQuery.mock.calls[0][0]).toMatch(/COALESCE\(MAX\(version\), 0\) \+ 1[\s\S]*WHERE org_id = :orgId/);
    // The replay guard itself (verifier: a mocked fallback alone let its removal survive).
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    expect(mockQuery.mock.calls[0][1].replacements.clientKey).toBe('v-1');
    mockStaffRead.mockResolvedValueOnce([]);
    expect((await refusal(createProposal(ORG, 'william', input))).status).toBe(400);
  });

  it('the same client_key returns the first version; a concurrent duplicate version is a clear 409', async () => {
    mockStaffRead.mockResolvedValue([row({ id: F1 })]);
    mockQuery.mockResolvedValueOnce([]);
    mockProposalFindOne.mockResolvedValueOnce(proposal({ id: 'p1', version: 1 }));
    expect(await createProposal(ORG, 'william', input)).toEqual({ created: false, id: 'p1', version: 1 });
    mockQuery.mockRejectedValueOnce(new UniqueConstraintError({}));
    expect((await refusal(createProposal(ORG, 'william', input))).status).toBe(409);
  });

  it('publishing shares its documents in the same transaction; an accepted version cannot be unpublished', async () => {
    const p = proposal();
    mockProposalFindOne.mockResolvedValueOnce(p);
    await setProposalVisibility(ORG, 'p3', true);
    expect(p.update).toHaveBeenCalledWith(expect.objectContaining({ client_visible: true }), { transaction: 'tx' });
    expect(mockFileUpdate.mock.calls[0][1]).toEqual({ where: { id: [F1, F2], org_id: ORG }, transaction: 'tx' });
    mockProposalFindOne.mockResolvedValueOnce(proposal());
    mockAcceptFindOne.mockResolvedValueOnce(row({}));
    expect((await refusal(setProposalVisibility(ORG, 'p3', false))).status).toBe(409);
    mockProposalFindOne.mockResolvedValueOnce(null);
    expect((await refusal(setProposalVisibility(ORG, 'other', true))).status).toBe(404);
  });

  it('a reply answers a top-level question on this proposal; internal notes go to the staff-only table', async () => {
    mockCommentFindOne.mockResolvedValueOnce(null);
    expect((await refusal(replyToComment(ORG, 'p3', 'william', { parentId: F1, body: 'Yes', clientKey: 'r-1' }))).status).toBe(404);
    expect(mockCommentFindOne.mock.calls[0][0]).toEqual({ where: { id: F1, proposal_id: 'p3', org_id: ORG, parent_id: null } });
    mockCommentFindOne.mockResolvedValueOnce(row({ section: 'Payment milestones' }));
    mockQuery.mockResolvedValueOnce([{ id: 'r1' }]);
    expect(await replyToComment(ORG, 'p3', 'william', { parentId: F1, body: 'Yes, updated in v3.', clientKey: 'r-1' })).toEqual({ id: 'r1', created: true });
    expect(mockQuery.mock.calls[0][1].replacements).toMatchObject({ section: 'Payment milestones', adminId: 'william', clientKey: 'r-1' });
    mockProposalFindOne.mockResolvedValueOnce(proposal());
    mockQuery.mockResolvedValueOnce([{ id: 'n1' }]);
    await addInternalNote(ORG, 'p3', 'william', { body: 'Floor is 90k', clientKey: 'n-1' });
    expect(mockQuery.mock.calls[1][0]).toMatch(/^INSERT INTO client_proposal_notes /);
    expect(mockQuery.mock.calls[1][0]).not.toMatch(/client_visible/);
  });

  it('a reply or a note sent twice with the same key inserts once and returns the first id (no duplicate the client sees)', async () => {
    mockCommentFindOne.mockResolvedValueOnce(row({ section: 'Scope' })).mockResolvedValueOnce(row({ id: 'r1' }));
    mockQuery.mockResolvedValueOnce([]); // the second POST: ON CONFLICT DO NOTHING inserted nothing
    expect(await replyToComment(ORG, 'p3', 'william', { parentId: F1, body: 'Yes', clientKey: 'r-1' })).toEqual({ id: 'r1', created: false });
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    expect(mockCommentFindOne.mock.calls[1][0]).toEqual({ where: { org_id: ORG, client_key: 'r-1' } });
    mockProposalFindOne.mockResolvedValueOnce(proposal());
    mockQuery.mockResolvedValueOnce([]);
    mockNoteFindOne.mockResolvedValueOnce(row({ id: 'n1' }));
    expect(await addInternalNote(ORG, 'p3', 'william', { body: 'Floor is 90k', clientKey: 'n-1' })).toEqual({ id: 'n1', created: false });
    expect(mockQuery.mock.calls[1][0]).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    expect(mockNoteFindOne.mock.calls[0][0]).toEqual({ where: { org_id: ORG, client_key: 'n-1' } });
  });
});
