/**
 * AB2.2 number admin: production storage. Every change and its audit row (audit_logs, entity_type
 * 'voice_number') commit in ONE transaction, so there is never a change without its audit row or an audit
 * row for a change that did not happen. Audit values hold references only, never the phone number.
 */
import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../../config/database';
import { LEGACY_TENANT_ID } from '../gateway/legacyFacade';
import { TEST_TENANT_ID } from '../testlab/testLabService';
import { loadTwilioCredentials } from '../twilio/twilioCredentials';
import { fetchOwnedNumber } from '../twilio/ownedNumber';
import type { NumberAdminDeps, HeldNumber } from './numberAdmin';
import { voiceAudit } from '../ops/voiceAudit';

const audit = (t: Transaction, actor: string, action: string, numberId: string, oldValues: unknown, newValues: object): Promise<void> =>
  voiceAudit({ actor, action, entity: 'voice_number', id: numberId, oldValues, newValues }, t);

const HELD = `SELECT id, number_ref AS "numberRef", (tenant_id = :test) AS "testLine", status, brand_slug AS "brandSlug" FROM voice_numbers`;

export const productionNumberDeps = (): NumberAdminDeps => ({
  readOwned: async (sid) => {
    const c = loadTwilioCredentials();
    if (!c.ok) throw Object.assign(new Error('Twilio credentials invalid'), { name: 'UpstreamUnavailable' });
    return fetchOwnedNumber(c.creds, sid);
  },
  findBySid: async (sid) => (await sequelize.query<HeldNumber>(`${HELD} WHERE provider = 'twilio' AND provider_number_id = :sid`, { replacements: { sid, test: TEST_TENANT_ID }, type: QueryTypes.SELECT }))[0] ?? null,
  refTakenByOther: async (ref, sid) => (await sequelize.query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM voice_numbers WHERE number_ref = :ref AND NOT (provider = 'twilio' AND provider_number_id = :sid)", { replacements: { ref, sid }, type: QueryTypes.SELECT }))[0].n > 0,
  upsertTestNumber: (n, actor) => sequelize.transaction(async (t) => {
    const [row] = await sequelize.query<{ id: string; created: boolean }>(
      `INSERT INTO voice_numbers (tenant_id, provider, provider_number_id, number_ref, e164_restricted, capabilities, ownership, status)
       VALUES (:t, 'twilio', :sid, :ref, :e164, '{"voice": true}'::jsonb, 'owned', 'active')
       ON CONFLICT (provider, provider_number_id) DO UPDATE SET number_ref = EXCLUDED.number_ref, status = 'active', updated_at = NOW()
         WHERE voice_numbers.tenant_id = :t
       RETURNING id, (xmax = 0) AS created`,
      { replacements: { t: TEST_TENANT_ID, sid: n.sid, ref: n.ref, e164: n.e164 }, type: QueryTypes.SELECT, transaction: t });
    if (!row) throw Object.assign(new Error('number belongs to another tenant'), { name: 'ContractViolation' });
    await audit(t, actor, row.created ? 'voice_number_registered' : 'voice_number_reregistered', row.id, null, { numberRef: n.ref, last4: n.e164.slice(-4) });
    return row;
  }),
  getNumber: async (id) => (await sequelize.query<HeldNumber>(`${HELD} WHERE id = :id`, { replacements: { id, test: TEST_TENANT_ID }, type: QueryTypes.SELECT }))[0] ?? null,
  getAgent: async (profileId) => {
    const [a] = await sequelize.query<{ id: string; name: string; brand_slug: string; direction: string; tenant_id: string }>(
      'SELECT id, name, brand_slug, direction, tenant_id FROM voice_agent_profiles WHERE id = :id', { replacements: { id: profileId }, type: QueryTypes.SELECT });
    return a ? { id: a.id, name: a.name, brandSlug: a.brand_slug, direction: a.direction, tenantOk: a.tenant_id === LEGACY_TENANT_ID } : null;
  },
  assign: (numberId, profileId, actor) => sequelize.transaction(async (t) => {
    // One agent per number: the number is taken off whichever agent held it, then given to the new one.
    // The number row is locked first, so two assigns at once run one after the other (never two holders).
    const locked = await sequelize.query("SELECT id FROM voice_numbers WHERE id = :n AND tenant_id = :t AND status = 'active' FOR UPDATE",
      { replacements: { n: numberId, t: TEST_TENANT_ID }, type: QueryTypes.SELECT, transaction: t });
    if (locked.length !== 1) throw Object.assign(new Error('number is not an active Test Lab line'), { name: 'ContractViolation' });
    const prev = await sequelize.query<{ id: string }>('UPDATE voice_agent_profiles SET default_number_id = NULL, updated_at = NOW() WHERE default_number_id = :n RETURNING id',
      { replacements: { n: numberId }, type: QueryTypes.SELECT, transaction: t });
    if (profileId) await sequelize.query('UPDATE voice_agent_profiles SET default_number_id = :n, updated_at = NOW() WHERE id = :p', { replacements: { n: numberId, p: profileId }, transaction: t });
    const previous = prev[0]?.id ?? null;
    if (previous !== profileId) await audit(t, actor, 'voice_number_assigned', numberId, { profileId: previous }, { profileId });
    return { previous };
  }),
  setInbound: (numberId, policy, actor) => sequelize.transaction(async (t) => {
    const [before] = await sequelize.query<{ inbound: unknown }>("SELECT routing_policy->'inbound' AS inbound FROM voice_numbers WHERE id = :id FOR UPDATE", { replacements: { id: numberId }, type: QueryTypes.SELECT, transaction: t });
    const updated = await sequelize.query<{ id: string }>(
      `UPDATE voice_numbers SET routing_policy = COALESCE(routing_policy, '{}'::jsonb) || jsonb_build_object('inbound', CAST(:policy AS jsonb)), updated_at = NOW()
        WHERE id = :id AND tenant_id = :t AND status = 'active' RETURNING id`,
      { replacements: { id: numberId, t: TEST_TENANT_ID, policy: JSON.stringify(policy) }, type: QueryTypes.SELECT, transaction: t });
    // Nothing changed (the line left the Test Lab or went inactive since it was read): no audit row for it.
    if (updated.length !== 1) throw Object.assign(new Error('number is not an active Test Lab line'), { name: 'ContractViolation' });
    await audit(t, actor, 'voice_number_inbound', numberId, { inbound: before?.inbound ?? null }, { inbound: policy });
  }),
});
