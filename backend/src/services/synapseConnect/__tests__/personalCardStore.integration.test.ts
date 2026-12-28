/**
 * SC6.5 integration tier: sequelizePersonalCardStore against real Postgres. What the memory store cannot prove: the card
 * is read by its token alone, the switch writes only to a live, sent card, and setting it twice is the same end state.
 *
 * Running it: CI's integration tier gives this suite its own database. Locally:
 *   DATABASE_URL=postgres://postgres:pw@localhost:55455/postgres npx jest personalCardStore.integration
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates tables and rows.
 */
import { QueryTypes } from 'sequelize';
import { preparedReview } from './memoryReviewStore';

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[personalCardStore.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the card reads are guarded unless it ran.');
}

const SOURCE = '0f1e0000-0000-4000-8000-0000000000b5';

describeIfDb('sequelizePersonalCardStore against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let svc: typeof import('../personalCardService');
  let seq = 0;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    svc = await import('../personalCardService');
    const { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } = await import('../../../db/ensureSynapseConnectSchema');
    await sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    for (const q of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) await sequelize.query(q);
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, 'personal-breakfast', 'pc01', 'the Plano Builders Breakfast', 'event', gen_random_uuid(), false, true, NOW(), NOW())`, { replacements: { id: SOURCE } });
  });
  afterAll(async () => { await sequelize.close(); });

  /** A contact with a card; sent and live unless told otherwise. Returns its token. */
  async function card(opts: { sent?: boolean; lapsed?: boolean } = {}): Promise<string> {
    seq += 1;
    const id = `c0de0000-0000-4000-8000-${String(500 + seq).padStart(12, '0')}`;
    const token = `C${'T'.repeat(17)}${String(seq).padStart(4, '0')}`;
    const r = preparedReview();
    await sequelize.query(
      `INSERT INTO connect_contacts (id, capture_id, field_lead_source_id, capture_method, correlation_id, name, company, email, industry_id, interests, status)
       VALUES (:id, :cap, :src, 'manual', gen_random_uuid(), :name, :company, :email, 'construction', '["training"]', 'sent')`,
      { replacements: { id, cap: `cap-pc-${seq}`, src: SOURCE, name: r.name, company: r.company, email: `jordan${seq}@brightline.example` } });
    await sequelize.query(
      `INSERT INTO connect_cards (contact_id, token, recipient, research, followup_subject, followup_body, revision, approved_revision, sent_at, expires_at)
       VALUES (:id, :token, CAST(:recipient AS JSONB), CAST(:research AS JSONB), 's', 'b', 1, 1, :sent, :exp)`,
      { replacements: { id, token, recipient: JSON.stringify(r.card!.recipient), research: JSON.stringify({ statements: r.card!.statements }),
        sent: opts.sent === false ? null : new Date(), exp: opts.lapsed ? new Date(Date.now() - 60_000) : new Date(Date.now() + 86_400_000) } });
    return token;
  }
  const share = async (token: string) => ((await sequelize.query('SELECT share_engagement FROM connect_cards WHERE token = :token',
    { replacements: { token }, type: QueryTypes.SELECT })) as Array<{ share_engagement: boolean }>)[0].share_engagement;
  const deps = () => svc.defaultPersonalCardDeps();

  it('reads the recipient card by token, with sharing on by default and a blueprint per opportunity; nothing else', async () => {
    const token = await card();
    const v = await svc.readPersonalCard(token, deps());
    expect(v).not.toBeNull();
    expect(v!.card).toEqual(preparedReview().card!.recipient);
    expect(v!.share).toBe(true);
    expect(v!.blueprints).toHaveLength(v!.card.opportunities.length);
    expect(JSON.stringify(v)).not.toMatch(/spreadsheets|jordan\d*@|statements/);
  });

  it('an unsent, a lapsed and an unknown card are all gone', async () => {
    expect(await svc.readPersonalCard(await card({ sent: false }), deps())).toBeNull();
    expect(await svc.readPersonalCard(await card({ lapsed: true }), deps())).toBeNull();
    expect(await svc.readPersonalCard('Z'.repeat(22), deps())).toBeNull();
  });

  it('the switch writes only to a live, sent card, and twice is the same end state', async () => {
    const token = await card();
    expect(await svc.setPersonalCardShare(token, false, deps())).toBe(false);
    expect(await svc.setPersonalCardShare(token, false, deps())).toBe(false);
    expect(await share(token)).toBe(false);
    expect((await svc.readPersonalCard(token, deps()))!.share).toBe(false); // the page reads the stored choice back
    expect(await svc.setPersonalCardShare(token, true, deps())).toBe(true);
    expect(await share(token)).toBe(true);
    const unsent = await card({ sent: false });
    expect(await svc.setPersonalCardShare(unsent, false, deps())).toBeNull();
    expect(await svc.sequelizePersonalCardStore.setShare(unsent, false)).toBe(false);
    expect(await share(unsent)).toBe(true);
    const lapsed = await card({ lapsed: true });
    expect(await svc.sequelizePersonalCardStore.setShare(lapsed, false)).toBe(false);
  });
});
