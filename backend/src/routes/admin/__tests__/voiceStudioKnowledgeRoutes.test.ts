import express from 'express';
import request from 'supertest';

// Same header stand-ins as voiceStudioConsoleRoutes.test.ts: x-test-admin = any admin, x-test-full = a full admin.
jest.mock('../../../middlewares/authMiddleware', () => ({
  requireAdmin: (req: { headers: Record<string, string>; admin?: unknown }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (!req.headers['x-test-admin']) { res.status(401).json({ error: 'Unauthorized' }); return; }
    req.admin = { sub: req.headers['x-test-admin'], role: 'admin' };
    next();
  },
  requireFullAdmin: (req: { headers: Record<string, string> }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (req.headers['x-test-full'] !== 'yes') { res.status(403).json({ error: 'Forbidden' }); return; }
    next();
  },
}));

import { buildVoiceStudioKnowledgeRouter, TRY_LIMIT } from '../voiceStudioKnowledgeRoutes';
import { MAX_NOTES } from '../../../services/voice/profiles/knowledgeTool';
import { buildVoiceStudioConsoleRouter, type ConsoleDeps } from '../voiceStudioConsoleRoutes';

const E = '44444444-4444-4444-8444-444444444444';
const P = '/api/admin/voice-studio/knowledge/sources';
const IMP = '55555555-5555-4555-8555-555555555555';

function make(enabled = true) {
  const store = {
    listSources: jest.fn(async () => [{ source_key: 'policies', name: 'Policies', brand_slug: 'colaberry', entries: 2 }]),
    sourceKeys: jest.fn(async () => new Set(['policies'])),
    createSource: jest.fn(async () => ({ created: true })),
    listEntries: jest.fn(async () => []),
    addEntry: jest.fn(async () => ({ id: E, created: true, sameContent: true })),
    changeEntry: jest.fn(async () => true),
    search: jest.fn(),
  };
  const imports = {
    start: jest.fn(async () => ({ id: IMP, started: true })),
    latest: jest.fn(async () => null),
    apply: jest.fn(async () => ({ added: 2, changed: 1, unchanged: 0 })),
  };
  const runImport = jest.fn();
  const a = express();
  a.use(express.json());
  a.use(buildVoiceStudioKnowledgeRouter(() => ({ enabled: () => enabled, store: () => store as never, imports: () => imports as never, runImport })));
  a.use((_req, res) => res.status(404).json({ error: 'fell through' }));
  return { a, store, imports, runImport };
}
const as = (r: request.Test, who: 'full' | 'scoped' | 'none') => (who === 'none' ? r : who === 'scoped' ? r.set('x-test-admin', 'a1') : r.set('x-test-admin', 'a1').set('x-test-full', 'yes'));

describe('Voice Studio knowledge routes (AB3.2)', () => {
  it('do not exist while the console is off', async () => {
    expect((await as(request(make(false).a).get(P), 'full')).body).toEqual({ error: 'fell through' });
  });

  it('any admin reads; only a full admin writes; no login is 401', async () => {
    const { a, store } = make();
    expect((await as(request(a).get(P), 'scoped')).body.sources).toHaveLength(1);
    expect((await as(request(a).post(P), 'scoped').send({ key: 'faq', name: 'FAQ' })).status).toBe(403);
    expect((await as(request(a).post(`${P}/policies/entries`), 'scoped').send({ title: 'Refunds', content: 'Full refund in 14 days.' })).status).toBe(403);
    expect((await as(request(a).get(P), 'none')).status).toBe(401);
    expect(store.createSource).not.toHaveBeenCalled();
    expect(store.addEntry).not.toHaveBeenCalled();
  });

  it('creates a source and adds, edits and retires entries as the acting admin', async () => {
    const { a, store } = make();
    expect((await as(request(a).post(P), 'full').send({ key: 'faq', name: 'FAQ' })).status).toBe(201);
    expect(store.createSource).toHaveBeenCalledWith({ key: 'faq', name: 'FAQ', brandSlug: 'colaberry' }, 'a1');
    expect((await as(request(a).post(`${P}/policies/entries`), 'full').send({ title: 'Refunds', content: 'Full refund within 14 days.' })).body).toEqual({ id: E, created: true });
    // A retried add returns the existing entry (200); another answer under a taken title is 409, not a duplicate.
    store.addEntry.mockResolvedValueOnce({ id: E, created: false, sameContent: true });
    const again = await as(request(a).post(`${P}/policies/entries`), 'full').send({ title: 'Refunds', content: 'Full refund within 14 days.' });
    expect([again.status, again.body]).toEqual([200, { id: E, created: false }]);
    store.addEntry.mockResolvedValueOnce({ id: E, created: false, sameContent: false });
    const clash = await as(request(a).post(`${P}/policies/entries`), 'full').send({ title: 'Refunds', content: 'Something else.' });
    expect([clash.status, clash.body]).toEqual([409, { error: 'EntryTitleTaken', id: E }]);
    store.changeEntry.mockResolvedValueOnce('title_taken' as never);
    expect((await as(request(a).post(`${P}/policies/entries/${E}`), 'full').send({ title: 'Refunds' })).status).toBe(409);
    expect((await as(request(a).post(`${P}/policies/entries/${E}`), 'full').send({ status: 'retired' })).body).toEqual({ changed: true });
    expect(store.changeEntry).toHaveBeenCalledWith('policies', E, { status: 'retired' }, 'a1');
  });

  it.each([
    ['a source named admissions_knowledge (Maya\'s)', P, { key: 'admissions_knowledge', name: 'Maya' }],
    ['a badly formed key', P, { key: 'Bad Key', name: 'Bad' }],
    ['an entry with no content', `${P}/policies/entries`, { title: 'Refunds', content: '' }],
    ['an extra field', `${P}/policies/entries`, { title: 'Refunds', content: 'Full refund in 14 days.', status: 'active' }],
    ['an empty change', `${P}/policies/entries/${E}`, {}],
    ['a bad entry id', `${P}/policies/entries/not-a-uuid`, { status: 'retired' }],
  ])('%s is 400', async (_n, path, body) => {
    const { a, store } = make();
    expect((await as(request(a).post(path), 'full').send(body)).status).toBe(400);
    expect(store.createSource).not.toHaveBeenCalled();
    expect(store.addEntry).not.toHaveBeenCalled();
    expect(store.changeEntry).not.toHaveBeenCalled();
  });

  it('a source that does not exist is 404 for entries; an unknown entry is 404', async () => {
    const { a, store } = make();
    expect((await as(request(a).post(`${P}/missing/entries`), 'full').send({ title: 'Refunds', content: 'Full refund within 14 days.' })).status).toBe(404);
    expect((await as(request(a).get(`${P}/missing/entries`), 'full')).status).toBe(404);
    store.changeEntry.mockResolvedValueOnce(false);
    expect((await as(request(a).post(`${P}/policies/entries/${E}`), 'full').send({ status: 'retired' })).status).toBe(404);
  });
});

describe('Voice Studio knowledge: try a caller question', () => {
  it('any admin sees what the agent lookup finds in THIS source, with the same note limit as a call', async () => {
    const { a, store } = make();
    store.search.mockResolvedValue([{ id: E, title: 'Oil change', content: 'Save $20 on any oil change.', updated_at: 'x' }]);
    const r = await as(request(a).get(`${P}/policies/try`).query({ q: 'How much is an oil change?' }), 'scoped');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ matches: [{ id: E, title: 'Oil change', content: 'Save $20 on any oil change.' }] });
    expect(store.search).toHaveBeenCalledWith(['policies'], 'How much is an oil change?', TRY_LIMIT);
    expect(TRY_LIMIT).toBe(MAX_NOTES);
  });

  it('nothing found is an empty list; a bad question is 400, an unknown source 404, no login 401', async () => {
    const { a, store } = make();
    store.search.mockResolvedValue([]);
    expect((await as(request(a).get(`${P}/policies/try`).query({ q: 'tow truck' }), 'scoped')).body).toEqual({ matches: [] });
    expect((await as(request(a).get(`${P}/policies/try`).query({ q: 'hi' }), 'scoped')).status).toBe(400);
    expect((await as(request(a).get(`${P}/policies/try`), 'scoped')).status).toBe(400);
    expect((await as(request(a).get(`${P}/policies/try`).query({ q: 'x'.repeat(301) }), 'scoped')).status).toBe(400);
    expect((await as(request(a).get(`${P}/ghost/try`).query({ q: 'oil change' }), 'scoped')).status).toBe(404);
    expect((await as(request(a).get(`${P}/policies/try`).query({ q: 'oil change' }), 'none')).status).toBe(401);
    expect(store.search).toHaveBeenCalledTimes(1);
  });
});

describe('Voice Studio website import routes', () => {
  it('a full admin starts an import: normalized address, 202, the read starts once', async () => {
    const { a, imports, runImport } = make();
    const r = await as(request(a).post(`${P}/policies/imports`), 'full').send({ url: 'mavis.com' });
    expect([r.status, r.body]).toEqual([202, { importId: IMP, started: true }]);
    expect(imports.start).toHaveBeenCalledWith('policies', 'https://mavis.com/', 'a1');
    expect(runImport).toHaveBeenCalledWith(IMP, 'https://mavis.com/');
  });

  it('pressing Import again while a read is running returns that run and starts no second read', async () => {
    const { a, imports, runImport } = make();
    imports.start.mockResolvedValueOnce({ id: IMP, started: false });
    const r = await as(request(a).post(`${P}/policies/imports`), 'full').send({ url: 'https://www.mavis.com/' });
    expect([r.status, r.body]).toEqual([202, { importId: IMP, started: false }]);
    expect(runImport).not.toHaveBeenCalled();
  });

  it.each([
    ['a private address', { url: 'http://127.0.0.1/' }],
    ['a local name', { url: 'printer.local' }],
    ['a non-web scheme', { url: 'file:///etc/passwd' }],
    ['credentials in the address', { url: 'https://user:pw@mavis.com/' }],
    ['an extra field', { url: 'mavis.com', depth: 9 }],
    ['no address', {}],
  ])('%s is 400 and nothing starts', async (_n, body) => {
    const { a, imports, runImport } = make();
    expect((await as(request(a).post(`${P}/policies/imports`), 'full').send(body)).status).toBe(400);
    expect(imports.start).not.toHaveBeenCalled();
    expect(runImport).not.toHaveBeenCalled();
  });

  it('only a full admin imports or applies; any admin reads the latest; a missing source is 404', async () => {
    const { a, imports } = make();
    expect((await as(request(a).post(`${P}/policies/imports`), 'scoped').send({ url: 'mavis.com' })).status).toBe(403);
    expect((await as(request(a).post(`${P}/policies/imports/${IMP}/apply`), 'scoped').send({ draftIds: ['0123456789abcdef'] })).status).toBe(403);
    expect((await as(request(a).get(`${P}/policies/imports/latest`), 'scoped')).body).toEqual({ import: null });
    expect((await as(request(a).post(`${P}/missing/imports`), 'full').send({ url: 'mavis.com' })).status).toBe(404);
    expect((await as(request(a).get(`${P}/missing/imports/latest`), 'full')).status).toBe(404);
    expect(imports.start).not.toHaveBeenCalled();
    expect(imports.apply).not.toHaveBeenCalled();
  });

  it('applies the ticked drafts as the acting admin; a run that is not ready is 409; bad ids are 400', async () => {
    const { a, imports } = make();
    const ok = await as(request(a).post(`${P}/policies/imports/${IMP}/apply`), 'full').send({ draftIds: ['0123456789abcdef'] });
    expect(ok.body).toEqual({ added: 2, changed: 1, unchanged: 0 });
    expect(imports.apply).toHaveBeenCalledWith('policies', IMP, ['0123456789abcdef'], 'a1');
    imports.apply.mockResolvedValueOnce('not_ready' as never);
    expect((await as(request(a).post(`${P}/policies/imports/${IMP}/apply`), 'full').send({ draftIds: ['0123456789abcdef'] })).status).toBe(409);
    expect((await as(request(a).post(`${P}/policies/imports/${IMP}/apply`), 'full').send({ draftIds: [] })).status).toBe(400);
    expect((await as(request(a).post(`${P}/policies/imports/${IMP}/apply`), 'full').send({ draftIds: ['DROP TABLE'] })).status).toBe(400);
    expect((await as(request(a).post(`${P}/policies/imports/not-a-uuid/apply`), 'full').send({ draftIds: ['0123456789abcdef'] })).status).toBe(400);
  });
});

describe('AB3.2: a draft may only list knowledge sources that exist', () => {
  const PID = '11111111-1111-4111-8111-111111111111';
  const content = (kb: string[]) => ({ prompt: '{prompt}', first_message: null, disclosure: "This is Colaberry's AI assistant. I'm an AI, not a person.", kb_refs: kb, tool_permissions: [], engine: 'conversation_relay',
    engine_config: { promptShell: true }, voice_id: null, language: 'en-US', safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 6 }, max_call_seconds: 180 });
  const console = () => {
    const deps = { enabled: () => true, config: () => ({}) as never, knowledgeKeys: async () => new Set(['policies']),
      queries: { loadOverviewRows: jest.fn(), listAgentCards: jest.fn(), listVersions: jest.fn(), getProfile: jest.fn(async () => ({ id: PID, agent_key: 'k', brand_slug: 'colaberry' })) },
      store: { createDraftVersion: jest.fn(async () => ({ version: { id: 'v' }, created: true })), changeVersionStatus: jest.fn(), ensureProfile: jest.fn(), findProfileByKey: jest.fn(), versionCount: jest.fn() } } as unknown as ConsoleDeps;
    const a = express(); a.use(express.json()); a.use(buildVoiceStudioConsoleRouter(() => deps));
    return { a, deps };
  };

  it('saving a draft that names a missing source is 400 and writes nothing; admissions_knowledge and existing sources pass', async () => {
    const { a, deps } = console();
    const bad = await request(a).post(`/api/admin/voice-studio/agents/${PID}/versions`).set('x-test-admin', 'a1').send({ content: content(['policies', 'ghost']) });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe('kb_refs: no knowledge source named ghost');
    expect(deps.store.createDraftVersion).not.toHaveBeenCalled();
    expect((await request(a).post(`/api/admin/voice-studio/agents/${PID}/versions`).set('x-test-admin', 'a1').send({ content: content(['admissions_knowledge', 'policies']) })).status).toBe(201);
    const v = await request(a).post(`/api/admin/voice-studio/agents/${PID}/validate`).set('x-test-admin', 'a1').send({ content: content(['ghost']) });
    expect(v.body).toEqual({ valid: false, issues: ['kb_refs: no knowledge source named ghost'] });
  });
});
