/**
 * AB3.1 custom tool storage against a REAL Postgres (the CI integration tier): the signing secret is returned
 * once and never by a list, audit rows never hold it, the call path reads only active tools of the right
 * agent, and the database refuses an http endpoint or a timeout past the broker's 8 s.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts customToolStore.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[customToolStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('voice custom tools against Postgres (AB3.1)', () => {
  let sequelize: import('sequelize').Sequelize;
  let S: typeof import('../customToolStore');
  const keys = "('ab31-agent-a','ab31-agent-b')";
  const cleanup = async () => {
    await sequelize.query(`DELETE FROM voice_custom_tools WHERE profile_id IN (SELECT id FROM voice_agent_profiles WHERE agent_key IN ${keys})`);
    await sequelize.query(`DELETE FROM voice_agent_versions WHERE profile_id IN (SELECT id FROM voice_agent_profiles WHERE agent_key IN ${keys})`);
    await sequelize.query(`DELETE FROM voice_agent_profiles WHERE agent_key IN ${keys}`);
    await sequelize.query("DELETE FROM audit_logs WHERE entity_type = 'voice_tool' AND new_values->>'actor' = 'ab31-it'");
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    await (await import('../../../../models/AuditLog')).default.sync();
    S = await import('../customToolStore');
    await cleanup();
  });
  afterAll(async () => { await cleanup(); await sequelize.close(); });

  it('the secret is returned once, never listed or audited; the call path sees only active tools of that agent', async () => {
    const P = await import('../../profiles/profileStore');
    const { LEGACY_TENANT_ID } = await import('../../gateway/legacyFacade');
    const a = (await P.ensureProfile({ tenantId: LEGACY_TENANT_ID, brandSlug: 'colaberry', agentKey: 'ab31-agent-a', name: 'A', direction: 'inbound' })).profile;
    const b = (await P.ensureProfile({ tenantId: LEGACY_TENANT_ID, brandSlug: 'colaberry', agentKey: 'ab31-agent-b', name: 'B', direction: 'inbound' })).profile;
    // The same KEY in another direction is a separate agent: it must never load agent A's tools (attempt 2: by profile).
    const aOut = (await P.ensureProfile({ tenantId: LEGACY_TENANT_ID, brandSlug: 'colaberry', agentKey: 'ab31-agent-a', name: 'A', direction: 'outbound' })).profile;
    const { firstDraftContent } = await import('../../studio/agentCreate');
    const draft = (key: string) => firstDraftContent({ name: key, agentKey: key, brandSlug: 'colaberry', direction: 'inbound', prompt: 'You answer questions for this agent. Be brief.', engine: 'conversation_relay' });
    const versionA = (await P.createDraftVersion(a.id, draft('ab31-agent-a'), 'author@x')).version.id;
    const versionAOut = (await P.createDraftVersion(aOut.id, draft('ab31-agent-a'), 'author@x')).version.id;
    const def = { name: 'check_order', description: 'Look up an order status by its id.', inputSchema: { type: 'object' as const, properties: { order_id: { type: 'string' as const } }, required: ['order_id'] }, endpointUrl: 'https://hooks.example.com/order', timeoutMs: 3000, mode: 'read_only' as const };
    const made = await S.customToolStore.create(a.id, def, 'ab31-it');
    expect(made).toMatchObject({ created: true, signingSecret: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await S.customToolStore.create(a.id, def, 'ab31-it')).toEqual({ created: false }); // name taken for this agent
    expect((await S.customToolStore.create(b.id, def, 'ab31-it')).created).toBe(true); // another agent may reuse the name

    const listed = await S.customToolStore.list(a.id);
    expect(listed).toHaveLength(1);
    expect(Object.keys(listed[0])).not.toContain('signing_secret');
    const forCall = await S.customToolStore.forVersion(versionA);
    expect(await S.customToolStore.forVersion(versionAOut)).toEqual([]); // same key, other direction: not its tools
    expect(forCall).toEqual([expect.objectContaining({ name: 'check_order', signing_secret: (made as { signingSecret: string }).signingSecret })]);

    const [audit] = await sequelize.query("SELECT new_values FROM audit_logs WHERE entity_type = 'voice_tool' AND new_values->>'actor' = 'ab31-it'") as [Array<{ new_values: Record<string, unknown> }>, unknown];
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain((made as { signingSecret: string }).signingSecret);
    expect(audit[0].new_values).toMatchObject({ host: 'hooks.example.com', mode: 'read_only' });

    expect(await S.customToolStore.setStatus(a.id, (made as { id: string }).id, 'disabled', 'ab31-it')).toBe(true);
    expect(await S.customToolStore.forVersion(versionA)).toEqual([]);
    expect(await S.customToolStore.setStatus(b.id, (made as { id: string }).id, 'active', 'ab31-it')).toBe(false); // not that agent's tool
  });

  it('the database refuses an http endpoint and a timeout past 8 s', async () => {
    const [[p]] = await sequelize.query("SELECT id FROM voice_agent_profiles WHERE agent_key = 'ab31-agent-a'") as [Array<{ id: string }>, unknown];
    const ins = (url: string, ms: number) => sequelize.query(`INSERT INTO voice_custom_tools (tenant_id, profile_id, name, description, input_schema, endpoint_url, timeout_ms, signing_secret, created_by)
      VALUES (gen_random_uuid(), '${p.id}', 'x_tool', 'desc', '{}'::jsonb, '${url}', ${ms}, 's', 'ab31-it')`);
    await expect(ins('http://hooks.example.com/x', 3000)).rejects.toThrow();
    await expect(ins('https://hooks.example.com/x', 9000)).rejects.toThrow();
  });
});
