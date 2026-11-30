/**
 * AB3.2 knowledge base against a REAL Postgres (the CI integration tier). The ticket's acceptance:
 * an entry added in the console is used on the next test call, and an agent without the source cannot read it.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts knowledgeStore.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[knowledgeStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('voice knowledge base against Postgres (AB3.2)', () => {
  let sequelize: import('sequelize').Sequelize;
  let K: typeof import('../knowledgeStore');
  const SRC = 'ab32_policies';
  const OTHER = 'ab32_other';
  const cleanup = async () => {
    await sequelize.query(`DELETE FROM voice_knowledge_entries WHERE source_key IN ('${SRC}', '${OTHER}')`);
    await sequelize.query(`DELETE FROM voice_knowledge_sources WHERE source_key IN ('${SRC}', '${OTHER}')`);
    await sequelize.query("DELETE FROM audit_logs WHERE entity_type = 'voice_knowledge' AND new_values->>'actor' = 'ab32-it'");
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    await (await import('../../../../models/AuditLog')).default.sync();
    K = await import('../knowledgeStore');
    await cleanup();
  });
  afterAll(async () => { await cleanup(); await sequelize.close(); });

  it('an entry added now is what the next call finds; another source is never read; retired entries are gone', async () => {
    const S = K.knowledgeStore;
    expect(await S.createSource({ key: SRC, name: 'Policies', brandSlug: 'colaberry' }, 'ab32-it')).toEqual({ created: true });
    expect(await S.createSource({ key: SRC, name: 'Policies', brandSlug: 'colaberry' }, 'ab32-it')).toEqual({ created: false }); // repeat
    await S.createSource({ key: OTHER, name: 'Other', brandSlug: 'colaberry' }, 'ab32-it');
    const { id } = await S.addEntry(SRC, { title: 'Refund window', content: 'A full refund is available within 14 days of enrolling.' }, 'ab32-it');
    await S.addEntry(OTHER, { title: 'Refund secret', content: 'Internal note about refunds that only the other agent may read.' }, 'ab32-it');

    // Idempotent add: a retried add writes nothing and returns the same entry; a different answer under the
    // same title (any case) is reported, not duplicated; an edit cannot make two active entries share a title.
    expect(await S.addEntry(SRC, { title: 'Refund window', content: 'A full refund is available within 14 days of enrolling.' }, 'ab32-it')).toEqual({ id, created: false, sameContent: true });
    expect(await S.addEntry(SRC, { title: 'REFUND WINDOW', content: 'Something else.' }, 'ab32-it')).toEqual({ id, created: false, sameContent: false });
    const { id: second } = await S.addEntry(SRC, { title: 'Payment plans', content: 'Monthly payment plans are available.' }, 'ab32-it');
    expect(await S.changeEntry(SRC, second, { title: 'refund window' }, 'ab32-it')).toBe('title_taken');
    expect(await S.changeEntry(SRC, second, { status: 'retired' }, 'ab32-it')).toBe(true);
    const [[{ n }]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM voice_knowledge_entries WHERE source_key = '${SRC}' AND lower(title) = 'refund window'`) as [Array<{ n: number }>, unknown];
    expect(n).toBe(1);

    // The PRODUCTION call paths (version test call and an assigned inbound number) hand the version's sources
    // to the knowledge tool: deleting either wiring line fails here.
    const { productionTestLabDeps } = await import('../../testlab/testLabService');
    const { productionAssignedAgentDeps } = await import('../../inbound/assignedAgent');
    for (const deps of [productionTestLabDeps(), productionAssignedAgentDeps()]) {
      const tools = deps.knowledgeTools?.([SRC]) ?? [];
      expect(tools.map((x) => x.def.name)).toEqual(['agent_knowledge']);
      expect(await tools[0].run({ question: 'refund window' })).toContain('within 14 days');
    }

    // The call path: the version lists SRC, so the tool built at call start searches SRC only.
    const { productionKnowledgeTools } = await import('../agentKnowledgeTool');
    const [tool] = productionKnowledgeTools([SRC]);
    const answer = await tool.run({ question: 'what is the refund window' }) as string;
    expect(answer).toContain('A full refund is available within 14 days');
    expect(answer).not.toContain('Internal note');

    expect(await S.search([OTHER], 'refund window', 3)).toEqual([expect.objectContaining({ title: 'Refund secret' })]);
    expect(await S.search([], 'refund window', 3)).toEqual([]); // no sources, nothing

    expect(await S.changeEntry(SRC, id, { status: 'retired' }, 'ab32-it')).toBe(true);
    expect(await S.search([SRC], 'refund window', 3)).toEqual([]);
    expect(await S.changeEntry(OTHER, id, { title: 'moved' }, 'ab32-it')).toBe(false); // an entry belongs to its own source

    const [rows] = await sequelize.query("SELECT action FROM audit_logs WHERE entity_type = 'voice_knowledge' AND new_values->>'actor' = 'ab32-it' ORDER BY created_at") as [Array<{ action: string }>, unknown];
    expect(rows.map((r) => r.action)).toEqual(['voice_knowledge_source_created', 'voice_knowledge_source_created', 'voice_knowledge_entry_added', 'voice_knowledge_entry_added', 'voice_knowledge_entry_added', 'voice_knowledge_entry_retired', 'voice_knowledge_entry_retired']);
    expect((await S.listSources()).find((s) => s.source_key === SRC)).toMatchObject({ name: 'Policies', entries: 0 });
    expect(await S.sourceKeys()).toEqual(expect.objectContaining({ size: expect.any(Number) }));
  });

  it('the database refuses a source named admissions_knowledge (that one is Maya\'s)', async () => {
    await expect(sequelize.query("INSERT INTO voice_knowledge_sources (tenant_id, source_key, name, brand_slug, created_by) VALUES (gen_random_uuid(), 'admissions_knowledge', 'x', 'colaberry', 'ab32-it')")).rejects.toThrow();
  });
});
