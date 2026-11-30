/**
 * AB2.2 number admin storage against a REAL Postgres (the CI integration tier): every change writes its
 * audit row in the same transaction, a repeat writes nothing new, one agent answers a number, a number
 * held by another tenant is never re-homed, and the inbound call path finds the assigned PUBLISHED version.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts numberStore.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[numberStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('voice number admin against Postgres (AB2.2)', () => {
  let sequelize: import('sequelize').Sequelize;
  let D: import('../numberAdmin').NumberAdminDeps;
  let TEST: string;
  let LEGACY: string;
  const SID = 'PN' + 'd'.repeat(32);
  const OTHER_SID = 'PN' + 'e'.repeat(32);
  const keys = "('ab22-inbound-a','ab22-inbound-b')";
  const audits = async () => (await sequelize.query(`SELECT action FROM audit_logs WHERE entity_type = 'voice_number' AND new_values->>'actor' = 'ab22-it' ORDER BY created_at, action`) as [Array<{ action: string }>, unknown])[0].map((r) => r.action);
  const cleanup = async () => {
    await sequelize.query(`UPDATE voice_agent_profiles SET default_number_id = NULL, active_version_id = NULL WHERE agent_key IN ${keys}`);
    await sequelize.query(`DELETE FROM voice_agent_versions WHERE profile_id IN (SELECT id FROM voice_agent_profiles WHERE agent_key IN ${keys})`);
    await sequelize.query(`DELETE FROM voice_agent_profiles WHERE agent_key IN ${keys}`);
    await sequelize.query(`DELETE FROM voice_numbers WHERE provider_number_id IN ('${SID}', '${OTHER_SID}')`);
    await sequelize.query("DELETE FROM audit_logs WHERE entity_type = 'voice_number' AND new_values->>'actor' = 'ab22-it'");
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    await (await import('../../../../models/AuditLog')).default.sync();
    D = (await import('../numberStore')).productionNumberDeps();
    TEST = (await import('../../testlab/testLabService')).TEST_TENANT_ID;
    LEGACY = (await import('../../gateway/legacyFacade')).LEGACY_TENANT_ID;
    await cleanup();
  });
  afterAll(async () => { await cleanup(); await sequelize.close(); });

  it('register: a Test Lab row plus its audit row; a repeat updates, never duplicates; another tenant\'s number is never re-homed', async () => {
    const first = await D.upsertTestNumber({ sid: SID, ref: 'ab22-line', e164: '+15555550142' }, 'ab22-it');
    expect(first.created).toBe(true);
    const again = await D.upsertTestNumber({ sid: SID, ref: 'ab22-line', e164: '+15555550142' }, 'ab22-it');
    expect(again).toEqual({ id: first.id, created: false });
    expect(await D.findBySid(SID)).toMatchObject({ id: first.id, numberRef: 'ab22-line', testLine: true, status: 'active' });
    const [[a]] = await sequelize.query(`SELECT new_values FROM audit_logs WHERE entity_id = '${first.id}' AND action = 'voice_number_registered'`) as [Array<{ new_values: Record<string, unknown> }>, unknown];
    expect(a.new_values).toEqual({ numberRef: 'ab22-line', last4: '0142', actor: 'ab22-it' }); // never the full number
    await sequelize.query(`INSERT INTO voice_numbers (tenant_id, provider, provider_number_id, number_ref, e164_restricted, capabilities, ownership, status)
      VALUES ('${LEGACY}', 'twilio', '${OTHER_SID}', 'cory-line', '+15555550143', '{}'::jsonb, 'owned', 'active')`);
    await expect(D.upsertTestNumber({ sid: OTHER_SID, ref: 'stolen', e164: '+15555550143' }, 'ab22-it')).rejects.toMatchObject({ name: 'ContractViolation' });
    const [[other]] = await sequelize.query(`SELECT tenant_id, number_ref FROM voice_numbers WHERE provider_number_id = '${OTHER_SID}'`) as [Array<{ tenant_id: string; number_ref: string }>, unknown];
    expect(other).toEqual({ tenant_id: LEGACY, number_ref: 'cory-line' });
    expect(await D.refTakenByOther('cory-line', SID)).toBe(true);
    expect(await audits()).toEqual(['voice_number_registered', 'voice_number_reregistered']);
  });

  it('assign: one agent per number; moving it audits once; a repeat writes no audit; inbound finds the PUBLISHED version', async () => {
    const S = await import('../../profiles/profileStore');
    const { firstDraftContent } = await import('../../studio/agentCreate');
    const num = (await D.findBySid(SID))!;
    const mk = async (key: string) => {
      const { profile } = await S.ensureProfile({ tenantId: LEGACY, brandSlug: 'colaberry', agentKey: key, name: key, direction: 'inbound' });
      const body = { name: key, agentKey: key, brandSlug: 'colaberry', direction: 'inbound' as const, prompt: `You answer calls for ${key}. Be brief and kind.`, engine: 'conversation_relay' as const };
      const { version } = await S.createDraftVersion(profile.id, firstDraftContent(body), 'author@x');
      await S.changeVersionStatus(version.id, 'approve', 'approver@x');
      await S.changeVersionStatus(version.id, 'publish', 'approver@x');
      return { profileId: profile.id, versionId: version.id };
    };
    const a = await mk('ab22-inbound-a');
    const b = await mk('ab22-inbound-b');
    const before = (await audits()).length;
    expect(await D.assign(num.id, a.profileId, 'ab22-it')).toEqual({ previous: null });
    expect(await D.assign(num.id, a.profileId, 'ab22-it')).toEqual({ previous: a.profileId }); // repeat
    expect(await D.assign(num.id, b.profileId, 'ab22-it')).toEqual({ previous: a.profileId }); // moved
    const [holders] = await sequelize.query(`SELECT agent_key FROM voice_agent_profiles WHERE default_number_id = '${num.id}'`) as [Array<{ agent_key: string }>, unknown];
    expect(holders).toEqual([{ agent_key: 'ab22-inbound-b' }]);
    expect((await audits()).slice(before)).toEqual(['voice_number_assigned', 'voice_number_assigned']); // the repeat wrote none

    const { productionAssignedAgentDeps } = await import('../../inbound/assignedAgent');
    const found = await productionAssignedAgentDeps().loadAssigned(num.id);
    expect(found).toMatchObject({ id: b.versionId, status: 'published', agentKey: 'ab22-inbound-b', brandSlug: 'colaberry' });

    const L = await import('../../studio/labStore');
    const row = (await L.listNumbers()).find((n) => n.id === num.id)!;
    expect(row).toMatchObject({ test_line: true, assigned_profile_id: b.profileId, assigned_agent: 'ab22-inbound-b' });
    expect(Object.keys(row)).not.toContain('e164_restricted');

    expect(await D.assign(num.id, null, 'ab22-it')).toEqual({ previous: b.profileId });
    expect(await productionAssignedAgentDeps().loadAssigned(num.id)).toBeNull();
  });

  it('inbound on/off: writes the policy and an audit row with before and after', async () => {
    const num = (await D.findBySid(SID))!;
    const policy = { enabled: true, engine: 'conversation_relay' as const, hours: 'always' as const, fallback: 'message' as const };
    await D.setInbound(num.id, policy, 'ab22-it');
    await D.setInbound(num.id, { ...policy, enabled: false }, 'ab22-it');
    const [[n]] = await sequelize.query(`SELECT routing_policy->'inbound' AS inbound FROM voice_numbers WHERE id = '${num.id}'`) as [Array<{ inbound: { enabled: boolean } }>, unknown];
    expect(n.inbound.enabled).toBe(false);
    const [rows] = await sequelize.query(`SELECT old_values, new_values FROM audit_logs WHERE entity_id = '${num.id}' AND action = 'voice_number_inbound' ORDER BY created_at`) as [Array<{ old_values: { inbound: unknown }; new_values: { inbound: { enabled: boolean } } }>, unknown];
    expect(rows.map((r) => [r.old_values.inbound === null ? null : (r.old_values.inbound as { enabled: boolean }).enabled, r.new_values.inbound.enabled])).toEqual([[null, true], [true, false]]);
    void TEST;
  });

  it('hardening: a change that matches no active Test Lab line writes nothing, not even an audit row', async () => {
    const [[other]] = await sequelize.query(`SELECT id FROM voice_numbers WHERE provider_number_id = '${OTHER_SID}'`) as [Array<{ id: string }>, unknown];
    const before = (await audits()).length;
    const policy = { enabled: true, engine: 'conversation_relay' as const, hours: 'always' as const, fallback: 'message' as const };
    await expect(D.setInbound(other.id, policy, 'ab22-it')).rejects.toMatchObject({ name: 'ContractViolation' });
    await expect(D.assign(other.id, null, 'ab22-it')).rejects.toMatchObject({ name: 'ContractViolation' });
    expect((await audits()).length).toBe(before);
    const [[p]] = await sequelize.query(`SELECT routing_policy FROM voice_numbers WHERE id = '${other.id}'`) as [Array<{ routing_policy: Record<string, unknown> }>, unknown];
    expect(p.routing_policy).toEqual({}); // the Cory line is untouched
  });

  it('hardening: 10 simultaneous assigns of one line leave exactly one agent holding it', async () => {
    const num = (await D.findBySid(SID))!;
    const [agents] = await sequelize.query(`SELECT id FROM voice_agent_profiles WHERE agent_key IN ${keys}`) as [Array<{ id: string }>, unknown];
    await Promise.all(Array.from({ length: 10 }, (_, i) => D.assign(num.id, agents[i % agents.length].id, 'ab22-it')));
    const [[h]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM voice_agent_profiles WHERE default_number_id = '${num.id}'`) as [Array<{ n: number }>, unknown];
    expect(h.n).toBe(1);
  });
});
