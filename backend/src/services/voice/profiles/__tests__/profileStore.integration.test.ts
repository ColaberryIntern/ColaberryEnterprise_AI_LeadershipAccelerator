/**
 * VS3.1 profile store against a REAL Postgres (the CI integration tier): idempotent profile and
 * version creation, version numbering under concurrency, the four-eyes lifecycle, one published
 * version per profile, and no content mutation path.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts profileStore.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[profileStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('voice profile store against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let S: typeof import('../profileStore');
  const T = '95555555-5555-4555-8555-555555555555';
  const content = (prompt: string) => ({
    prompt, first_message: null, disclosure: "This is Colaberry's AI assistant. I'm an AI, not a person.",
    kb_refs: ['admissions_knowledge'], tool_permissions: ['next_open_strategy_slots'], engine: 'conversation_relay',
    engine_config: { promptShell: true }, voice_id: null, language: 'en-US',
    safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 6 }, max_call_seconds: 180,
  });
  let profileId = '';

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    S = await import('../profileStore');
    await sequelize.query(`DELETE FROM voice_agent_versions WHERE tenant_id = '${T}'`);
    await sequelize.query(`DELETE FROM voice_agent_profiles WHERE tenant_id = '${T}'`);
  });
  afterAll(async () => {
    await sequelize.query(`UPDATE voice_agent_profiles SET active_version_id = NULL WHERE tenant_id = '${T}'`);
    await sequelize.query(`DELETE FROM voice_agent_versions WHERE tenant_id = '${T}'`);
    await sequelize.query(`DELETE FROM voice_agent_profiles WHERE tenant_id = '${T}'`);
    await sequelize.close();
  });

  it('AB1.1 create: an agent key is one agent in ANY direction; a repeat writes nothing (real Postgres)', async () => {
    const { createAgent: create, firstDraftContent } = await import('../../studio/agentCreate');
    const createAgent = (b: Parameters<typeof firstDraftContent>[0], who: string, s: typeof S) => create(b, who, s, firstDraftContent(b));
    const { LEGACY_TENANT_ID } = await import('../../gateway/legacyFacade');
    const key = `ab11-int-${Date.now().toString(36)}`;
    const body = { name: 'Admissions follow-up', agentKey: key, brandSlug: 'colaberry', direction: 'outbound' as const, prompt: 'You follow up with people who asked about the program.', engine: 'conversation_relay' as const };
    try {
      const first = await createAgent(body, 'admin-1', S);
      expect(first.status).toBe(201);
      const repeat = await createAgent({ ...body, prompt: 'A different prompt, still long enough to pass.' }, 'admin-1', S);
      expect(repeat.status).toBe(200);
      const otherDirection = await createAgent({ ...body, name: 'Something else', direction: 'inbound' }, 'admin-2', S);
      expect(otherDirection).toMatchObject({ status: 409, body: { error: 'AgentKeyTaken' } });
      const [[n]] = await sequelize.query(`SELECT (SELECT COUNT(*)::int FROM voice_agent_profiles WHERE tenant_id = '${LEGACY_TENANT_ID}' AND agent_key = '${key}') AS profiles,
        (SELECT COUNT(*)::int FROM voice_agent_versions v JOIN voice_agent_profiles p ON p.id = v.profile_id WHERE p.agent_key = '${key}') AS versions`) as [Array<{ profiles: number; versions: number }>, unknown];
      expect(n).toEqual({ profiles: 1, versions: 1 });
    } finally {
      await sequelize.query(`DELETE FROM voice_agent_versions WHERE profile_id IN (SELECT id FROM voice_agent_profiles WHERE agent_key = '${key}')`);
      await sequelize.query(`DELETE FROM voice_agent_profiles WHERE agent_key = '${key}'`);
    }
  });

  it('AB1.4 clone: an independent agent with exactly one draft; the source is untouched; a repeat writes nothing (real Postgres)', async () => {
    const { firstDraftContent, createAgent: create } = await import('../../studio/agentCreate');
    const { cloneAgent } = await import('../../studio/agentClone');
    const Q = await import('../../studio/studioQueries');
    const stamp = Date.now().toString(36);
    const srcBody = { name: 'Clone source', agentKey: `ab14-src-${stamp}`, brandSlug: 'colaberry', direction: 'outbound' as const, prompt: 'You follow up with people who asked about the program.', engine: 'conversation_relay' as const };
    const copyKey = `ab14-copy-${stamp}`;
    const keys = `('${srcBody.agentKey}','${copyKey}')`;
    try {
      const src = await create(srcBody, 'author@x', S, firstDraftContent(srcBody));
      if (src.status !== 201) throw new Error('source not created');
      await S.changeVersionStatus(src.body.version.id, 'approve', 'approver@x');
      await S.changeVersionStatus(src.body.version.id, 'publish', 'approver@x');
      const deps = { ...S, getProfile: Q.getProfile, listVersions: Q.listVersions };
      const copy = await cloneAgent(src.body.profile.id, { name: 'Clone copy', agentKey: copyKey }, 'cloner@x', deps);
      expect(copy.status).toBe(201);
      const again = await cloneAgent(src.body.profile.id, { name: 'Clone copy', agentKey: copyKey }, 'cloner@x', deps);
      expect(again.status).toBe(200);
      const [rows] = await sequelize.query(`SELECT p.agent_key, p.active_version_id, v.status, v.author, v.prompt, v.content_hash FROM voice_agent_profiles p JOIN voice_agent_versions v ON v.profile_id = p.id WHERE p.agent_key IN ${keys} ORDER BY p.agent_key`) as [Array<Record<string, string | null>>, unknown];
      const copied = rows.filter((r) => r.agent_key === copyKey);
      const source = rows.filter((r) => r.agent_key === srcBody.agentKey);
      expect(copied).toHaveLength(1); // one draft, no second on repeat
      expect(copied[0]).toMatchObject({ status: 'draft', author: 'cloner@x', active_version_id: null, prompt: srcBody.prompt });
      expect(copied[0].content_hash).toBe(source[0].content_hash); // same content
      expect(source).toHaveLength(1);
      expect(source[0]).toMatchObject({ status: 'published', author: 'author@x' }); // source untouched
    } finally {
      await sequelize.query(`UPDATE voice_agent_profiles SET active_version_id = NULL WHERE agent_key IN ${keys}`);
      await sequelize.query(`DELETE FROM voice_agent_versions WHERE profile_id IN (SELECT id FROM voice_agent_profiles WHERE agent_key IN ${keys})`);
      await sequelize.query(`DELETE FROM voice_agent_profiles WHERE agent_key IN ${keys}`);
    }
  });

  it('ensureProfile is idempotent', async () => {
    const p = { tenantId: T, brandSlug: 'colaberry', agentKey: 'edu-cory-outbound', name: 'Edu: Cory - Outbound', direction: 'outbound' as const };
    const a = await S.ensureProfile(p);
    const b = await S.ensureProfile(p);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.profile.id).toBe(a.profile.id);
    profileId = a.profile.id;
  });

  it('same content returns the same version; changed content gets the next number', async () => {
    const v1 = await S.createDraftVersion(profileId, content('{prompt}'), 'seed:test');
    const again = await S.createDraftVersion(profileId, content('{prompt}'), 'seed:test');
    const v2 = await S.createDraftVersion(profileId, content('{prompt} v2'), 'seed:test');
    expect(v1.created).toBe(true);
    expect(again).toEqual({ version: expect.objectContaining({ id: v1.version.id }), created: false });
    expect(v2.version.version).toBe(v1.version.version + 1);
    expect(v2.version.content_hash).not.toBe(v1.version.content_hash);
  });

  it('20 concurrent saves of distinct content get 20 distinct consecutive numbers', async () => {
    const res = await Promise.all(Array.from({ length: 20 }, (_, i) => S.createDraftVersion(profileId, content(`{prompt} c${i}`), 'seed:test')));
    const nums = res.map((r) => r.version.version).sort((a, b) => a - b);
    expect(new Set(nums).size).toBe(20);
    expect(nums[19] - nums[0]).toBe(19);
  });

  it('20 concurrent saves of the SAME content create exactly one version', async () => {
    const res = await Promise.all(Array.from({ length: 20 }, () => S.createDraftVersion(profileId, content('{prompt} same'), 'seed:test')));
    expect(res.filter((r) => r.created).length).toBe(1);
    expect(new Set(res.map((r) => r.version.id)).size).toBe(1);
  });

  it('invalid content writes nothing', async () => {
    const [[before]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM voice_agent_versions WHERE tenant_id = '${T}'`) as [Array<{ n: number }>, unknown];
    await expect(S.createDraftVersion(profileId, { ...content('x'), disclosure: 'Hello from Colaberry!' }, 'seed:test')).rejects.toMatchObject({ errorClass: 'ValidationError' });
    const [[after]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM voice_agent_versions WHERE tenant_id = '${T}'`) as [Array<{ n: number }>, unknown];
    expect(after.n).toBe(before.n);
  });

  it('four eyes, then publish; a second publish retires the first; only one published at a time', async () => {
    const a = (await S.createDraftVersion(profileId, content('{prompt} pub-a'), 'seed:test')).version;
    const b = (await S.createDraftVersion(profileId, content('{prompt} pub-b'), 'seed:test')).version;
    await expect(S.changeVersionStatus(a.id, 'approve', 'seed:test')).rejects.toMatchObject({ errorClass: 'LifecycleError' });
    await expect(S.changeVersionStatus(a.id, 'publish', 'ali@x')).rejects.toMatchObject({ errorClass: 'LifecycleError' });
    await S.changeVersionStatus(a.id, 'approve', 'ali@x');
    await S.changeVersionStatus(b.id, 'approve', 'ali@x');
    await S.changeVersionStatus(a.id, 'publish', 'ali@x');
    expect((await S.activeVersion(profileId))?.id).toBe(a.id);
    await Promise.all([S.changeVersionStatus(b.id, 'publish', 'ali@x')]);
    const [rows] = await sequelize.query(`SELECT id, status FROM voice_agent_versions WHERE profile_id = '${profileId}' AND status = 'published'`) as [Array<{ id: string }>, unknown];
    expect(rows.map((r) => r.id)).toEqual([b.id]);
    expect((await S.activeVersion(profileId))?.id).toBe(b.id);
    const [[old]] = await sequelize.query(`SELECT status, prompt FROM voice_agent_versions WHERE id = '${a.id}'`) as [Array<{ status: string; prompt: string }>, unknown];
    expect(old).toEqual({ status: 'retired', prompt: '{prompt} pub-a' });
  });

  it('retiring the published version clears the active pointer; unknown ids are NotFound', async () => {
    const active = await S.activeVersion(profileId);
    await S.changeVersionStatus(active!.id, 'retire', 'ali@x');
    expect(await S.activeVersion(profileId)).toBeNull();
    await expect(S.changeVersionStatus('96666666-6666-4666-8666-666666666666', 'approve', 'ali@x')).rejects.toMatchObject({ errorClass: 'NotFound' });
    await expect(S.createDraftVersion('96666666-6666-4666-8666-666666666666', content('x'), 'a')).rejects.toMatchObject({ errorClass: 'NotFound' });
  });

  it('AB1.2: the call settings survive draft -> approve (second admin) -> publish unchanged; a wrong-engine voice writes nothing', async () => {
    const settings = { voice_id: 'Rel4yVoiceOne01', language: 'es-US', max_call_seconds: 420, kb_refs: [] as string[] };
    const draft = (await S.createDraftVersion(profileId, { ...content('{prompt} ab12'), ...settings }, 'author@x')).version;
    await S.changeVersionStatus(draft.id, 'approve', 'approver@x');
    await S.changeVersionStatus(draft.id, 'publish', 'approver@x');
    const live = await S.activeVersion(profileId);
    expect(live).toMatchObject({ id: draft.id, voice_id: 'Rel4yVoiceOne01', language: 'es-US', max_call_seconds: 420, kb_refs: [] });
    const [[before]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM voice_agent_versions WHERE tenant_id = '${T}'`) as [Array<{ n: number }>, unknown];
    await expect(S.createDraftVersion(profileId, { ...content('{prompt} ab12 bad'), voice_id: 'cedar' }, 'author@x')).rejects.toMatchObject({ errorClass: 'ValidationError' });
    const [[after]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM voice_agent_versions WHERE tenant_id = '${T}'`) as [Array<{ n: number }>, unknown];
    expect(after.n).toBe(before.n);
  });

  it('AB3.3: call variables are saved with the version (in engine_config) and come back exactly', async () => {
    const vars = [{ name: 'first_name', default: 'there' }, { name: 'cohort', default: 'January' }];
    const v = (await S.createDraftVersion(profileId, { ...content('{prompt} ab33 {first_name}'), engine_config: { promptShell: true, variables: vars } }, 'author@x')).version;
    const [[row]] = await sequelize.query(`SELECT engine_config FROM voice_agent_versions WHERE id = '${v.id}'`) as [Array<{ engine_config: { variables?: unknown } }>, unknown];
    expect(row.engine_config.variables).toEqual(vars);
  });

    it('the store exposes no content-update function (immutability by construction)', () => {
    // findProfileByKey and versionCount (AB1.1) only read.
    expect(Object.keys(S).sort()).toEqual(['ProfileStoreError', 'activeVersion', 'changeVersionStatus', 'createDraftVersion', 'ensureProfile', 'findProfileByKey', 'versionCount']);
  });
});
