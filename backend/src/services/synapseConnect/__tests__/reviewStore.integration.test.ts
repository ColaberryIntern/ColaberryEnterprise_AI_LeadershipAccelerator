/**
 * SC6.3 integration tier: sequelizeReviewStore against real Postgres. What the memory store cannot prove: that an edit or
 * an approval writes only at the revision on screen, only while the contact is ready and the card unsent, that ten taps
 * at once record one approval, and that the table's own check refuses an approval ahead of the revision.
 *
 * Running it: CI's integration tier gives this suite its own database. Locally:
 *   DATABASE_URL=postgres://postgres:pw@localhost:55455/postgres npx jest reviewStore.integration
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates tables and rows.
 */
import { QueryTypes } from 'sequelize';
import { preparedReview } from './memoryReviewStore';

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[reviewStore.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the review writes are guarded unless it ran.');
}

const SOURCE = '0f1e0000-0000-4000-8000-0000000000b2';
const APPROVER = '11111111-1111-4111-8111-111111111111';

describeIfDb('sequelizeReviewStore against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let store: typeof import('../reviewStore').sequelizeReviewStore;
  let seq = 0;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    ({ sequelizeReviewStore: store } = await import('../reviewStore'));
    const { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } = await import('../../../db/ensureSynapseConnectSchema');
    await sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    for (const q of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) await sequelize.query(q);
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, 'review-breakfast', 'rv01', 'the Plano Builders Breakfast', 'event', gen_random_uuid(), false, true, NOW(), NOW())`, { replacements: { id: SOURCE } });
  });
  afterAll(async () => { await sequelize.close(); });

  /** A ready contact with a prepared card, from the same fixture the unit tests use. */
  async function prepared(status = 'ready'): Promise<{ id: string; revision: number; subject: string; body: string }> {
    seq += 1;
    const id = `c0de0000-0000-4000-8000-${String(100 + seq).padStart(12, '0')}`;
    const r = preparedReview();
    const k = r.card!;
    await sequelize.query(
      `INSERT INTO connect_contacts (id, capture_id, field_lead_source_id, capture_method, correlation_id, name, company, email, industry_id, interests, fit, status)
       VALUES (:id, :cap, :src, 'manual', gen_random_uuid(), :name, :company, :email, 'construction', '["training"]', CAST(:fit AS JSONB), :status)`,
      { replacements: { id, cap: `cap-rv-${seq}`, src: SOURCE, name: r.name, company: r.company, email: `jordan${seq}@brightline.example`, fit: JSON.stringify(r.fit), status } });
    await sequelize.query(
      `INSERT INTO connect_cards (contact_id, token, greeting, met_at, recipient, research, content_hash, followup_subject, followup_body, revision, expires_at)
       VALUES (:id, :token, :greeting, :met, CAST(:recipient AS JSONB), CAST(:research AS JSONB), :hash, :subject, :body, :rev, :exp)`,
      { replacements: { id, token: `${k.token.slice(0, 18)}${String(seq).padStart(4, '0')}`, greeting: k.recipient.greeting, met: k.recipient.metAt, recipient: JSON.stringify(k.recipient),
        research: JSON.stringify({ statements: k.statements, website: k.website, reason: null }), hash: k.content_hash, subject: k.subject, body: k.body, rev: k.revision, exp: k.expires_at } });
    return { id, revision: k.revision, subject: k.subject, body: k.body };
  }
  /** The contact's current email: what Ali's screen shows, so approve and claim run for the address on file. */
  const emailOf = async (id: string): Promise<string | null> => (((await sequelize.query('SELECT email FROM connect_contacts WHERE id = :id',
    { replacements: { id }, type: QueryTypes.SELECT })) as Array<{ email: string | null }>)[0]?.email ?? null);
  const approveFor = async (id: string, revision: number, by: string | null): Promise<boolean> => store.approve(id, revision, by, await emailOf(id));
  const claimFor = async (id: string, revision: number, claim: string, stale: number): Promise<boolean> => store.claimSend(id, revision, claim, stale, String(await emailOf(id)));
  const card = async (id: string) => ((await sequelize.query('SELECT revision, approved_revision, approved_by, approved_at, followup_body FROM connect_cards WHERE contact_id = :id',
    { replacements: { id }, type: QueryTypes.SELECT })) as Array<Record<string, unknown>>)[0];

  it('load returns the contact, the fit, the frozen recipient card and the labelled research', async () => {
    const p = await prepared();
    const r = await store.load(p.id);
    expect(r).toMatchObject({ id: p.id, name: 'Jordan Reyes', status: 'ready', card: { revision: 1, approved_revision: null, sent_at: null, subject: p.subject } });
    expect(r!.card!.recipient.firstName).toBe('Jordan');
    expect(r!.card!.statements.map((s) => s.label)).toEqual(['They told you', 'From the card', 'From their website', 'Assumption']);
    expect(r!.fit!.ratings.length).toBeGreaterThan(0);
    expect(await store.load('c0de0000-0000-4000-8000-999999999999')).toBeNull();
  });

  it('saveDraft writes only at the revision on screen; a stale screen writes nothing', async () => {
    const p = await prepared();
    expect(await store.saveDraft(p.id, 1, { subject: p.subject, body: `${p.body}\nLet me know.`, revision: 2, content_hash: 'h'.repeat(64) })).toBe(true);
    expect(await store.saveDraft(p.id, 1, { subject: p.subject, body: 'overwrite', revision: 2, content_hash: 'i'.repeat(64) })).toBe(false);
    expect(await card(p.id)).toMatchObject({ revision: 2, followup_body: `${p.body}\nLet me know.` });
  });

  it('approve records the approver and keeps the first approval time on a repeat; an edit then clears it by moving the revision', async () => {
    const p = await prepared();
    expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
    const first = await card(p.id);
    expect(first).toMatchObject({ approved_revision: 1, approved_by: APPROVER });
    expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
    expect((await card(p.id)).approved_at).toEqual(first.approved_at);
    expect(await store.saveDraft(p.id, 1, { subject: p.subject, body: `${p.body} `, revision: 2, content_hash: 'j'.repeat(64) })).toBe(true);
    expect((await store.load(p.id))!.card).toMatchObject({ revision: 2, approved_revision: 1 });
    expect(await approveFor(p.id, 1, APPROVER)).toBe(false);
  });

  it('ten approve taps at once on one revision: every one sees the same single approval', async () => {
    const p = await prepared();
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => approveFor(p.id, 1, APPROVER)));
    expect(outcomes.every(Boolean)).toBe(true);
    expect(await card(p.id)).toMatchObject({ revision: 1, approved_revision: 1 });
  });

  it('nothing is written while the contact is not ready, or once the card was sent; a non-UUID approver is stored as null', async () => {
    const preparing = await prepared('preparing');
    expect(await store.saveDraft(preparing.id, 1, { subject: 's', body: 'b', revision: 2, content_hash: 'k'.repeat(64) })).toBe(false);
    expect(await approveFor(preparing.id, 1, APPROVER)).toBe(false);
    const sent = await prepared();
    await sequelize.query('UPDATE connect_cards SET sent_at = NOW() WHERE contact_id = :id', { replacements: { id: sent.id } });
    expect(await approveFor(sent.id, 1, APPROVER)).toBe(false);
    expect(await store.saveDraft(sent.id, 1, { subject: 's', body: 'b', revision: 2, content_hash: 'l'.repeat(64) })).toBe(false);
    const p = await prepared();
    expect(await approveFor(p.id, 1, 'not-a-uuid')).toBe(true);
    expect((await card(p.id)).approved_by).toBeNull();
  });

  describe('an edit to who the follow-up goes to withdraws the approval (contact store + editContact)', () => {
    let editContact: typeof import('../contactService').editContact;
    let contactDeps: typeof import('../contactStore').sequelizeContactDeps;
    beforeAll(async () => {
      ({ editContact } = await import('../contactService'));
      const { sequelizeContactDeps } = await import('../contactStore');
      // This suite has no leads table; the lead match is connectContacts.integration's job, not this one's.
      contactDeps = { ...sequelizeContactDeps, leadMatches: async () => [] };
    });

    it('changing the email after approval clears it, and the send cannot be claimed until Ali approves again', async () => {
      const other = await prepared();
      const p = await prepared();
      expect(await approveFor(other.id, 1, APPROVER)).toBe(true);
      expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
      await editContact(p.id, { email: `moved${seq}@elsewhere.example` }, contactDeps);
      expect(await card(p.id)).toMatchObject({ revision: 1, approved_revision: null, approved_by: null, approved_at: null });
      expect(await card(other.id)).toMatchObject({ approved_revision: 1, approved_by: APPROVER });
      expect(await claimFor(p.id, 1, 'claim-after-edit', 10)).toBe(false);
      expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
      expect(await claimFor(p.id, 1, 'claim-after-reapprove', 10)).toBe(true);
    });

    it('changing the name clears it too; an edit that keeps the email and name (a note, a title) keeps the approval', async () => {
      const p = await prepared();
      expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
      const r = await store.load(p.id);
      await editContact(p.id, { private_note: 'Pilot in March.', title: 'Owner', email: r!.email, name: r!.name }, contactDeps);
      expect(await card(p.id)).toMatchObject({ approved_revision: 1 });
      await editContact(p.id, { name: 'Jordan R. Reyes' }, contactDeps);
      expect(await card(p.id)).toMatchObject({ approved_revision: null });
    });

    it('an email clash rolls back both: the contact keeps its email and the approval stays', async () => {
      const a = await prepared();
      const b = await prepared();
      expect(await approveFor(b.id, 1, APPROVER)).toBe(true);
      const taken = (await store.load(a.id))!.email;
      await expect(editContact(b.id, { email: taken }, contactDeps)).rejects.toMatchObject({ status: 409 });
      expect(await card(b.id)).toMatchObject({ approved_revision: 1 });
      expect((await store.load(b.id))!.email).not.toBe(taken);
    });

    it('an approval or a send claim for an address that is no longer the contact\'s is refused', async () => {
      const p = await prepared();
      const shown = await emailOf(p.id);
      await editContact(p.id, { email: `edited${seq}@elsewhere.example` }, contactDeps);
      expect(await store.approve(p.id, 1, APPROVER, shown)).toBe(false);
      expect(await card(p.id)).toMatchObject({ approved_revision: null });
      expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
      expect(await store.claimSend(p.id, 1, 'claim-old-address', 10, String(shown))).toBe(false);
      expect(await claimFor(p.id, 1, 'claim-current-address', 10)).toBe(true);
    });

    it('an email or name edit while a send holds the card (live or interrupted) is refused: nothing changes, so a retry cannot email a second address', async () => {
      const p = await prepared();
      expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
      const before = await emailOf(p.id);
      expect(await claimFor(p.id, 1, 'in-flight', 10)).toBe(true);
      expect(await contactDeps.update(p.id, { email: `mid${seq}@elsewhere.example` }, { revokeApproval: true })).toBe('held');
      await expect(editContact(p.id, { name: 'Jordan R. Reyes' }, contactDeps)).rejects.toMatchObject({ status: 409, errorClass: 'Sending' });
      expect(await emailOf(p.id)).toBe(before);
      expect(await card(p.id)).toMatchObject({ approved_revision: 1, approved_by: APPROVER });
      await editContact(p.id, { title: 'Owner' }, contactDeps);
      await sequelize.query("UPDATE connect_cards SET updated_at = NOW() - interval '60 minutes' WHERE contact_id = :id", { replacements: { id: p.id } });
      await expect(editContact(p.id, { email: `stale${seq}@elsewhere.example` }, contactDeps)).rejects.toMatchObject({ status: 409, errorClass: 'Sending' });
      await sequelize.query('UPDATE connect_cards SET send_claim = NULL WHERE contact_id = :id', { replacements: { id: p.id } });
      await editContact(p.id, { email: `after${seq}@elsewhere.example` }, contactDeps);
      expect(await card(p.id)).toMatchObject({ approved_revision: null });
    });

    // Waits until `n` sessions are blocked on a lock on connect_cards (the row the edit, the claim and approve all lock).
    const lockWaiters = async (n: number): Promise<boolean> => {
      for (let i = 0; i < 100; i += 1) {
        const w = await sequelize.query(
          `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%connect_cards%'`,
          { type: QueryTypes.SELECT });
        if (w.length >= n) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    };
    const holdingCard = async (id: string, sql: string, run: () => Promise<void>): Promise<void> => {
      const tx = await sequelize.transaction();
      try {
        await sequelize.query(sql, { replacements: { id }, transaction: tx });
        await run();
        await tx.commit();
      } catch (err) {
        await tx.rollback().catch(() => undefined);
        throw err;
      }
    };

    it('a send claim taken just before an edit wins: the edit waits for it, then is refused, so a retry cannot email a second address', async () => {
      const p = await prepared();
      expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
      const before = await emailOf(p.id);
      let edit: Promise<boolean | 'withdrawn' | 'held'> | null = null;
      // The claim is still uncommitted when the edit starts; the edit's row lock waits for it and then sees it.
      await holdingCard(p.id, "UPDATE connect_cards SET send_claim = 'racing-claim', updated_at = NOW() WHERE contact_id = :id", async () => {
        edit = contactDeps.update(p.id, { email: `race${seq}@elsewhere.example` }, { revokeApproval: true });
        expect(await lockWaiters(1)).toBe(true);
      });
      expect(await edit).toBe('held');
      expect(await emailOf(p.id)).toBe(before);
      expect(await card(p.id)).toMatchObject({ approved_revision: 1, approved_by: APPROVER });
    });

    it('an edit that locks the card before a send claim wins: the approval is withdrawn and the claim then takes nothing', async () => {
      const p = await prepared();
      expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
      const shown = String(await emailOf(p.id));
      let edit: Promise<boolean | 'withdrawn' | 'held'> | null = null;
      let claim: Promise<boolean> | null = null;
      // A third session holds the row so the edit queues first and the claim second.
      await holdingCard(p.id, 'SELECT contact_id FROM connect_cards WHERE contact_id = :id FOR UPDATE', async () => {
        edit = contactDeps.update(p.id, { email: `first${seq}@elsewhere.example` }, { revokeApproval: true });
        expect(await lockWaiters(1)).toBe(true);
        claim = store.claimSend(p.id, 1, 'late-claim', 10, shown);
        expect(await lockWaiters(2)).toBe(true);
      });
      expect(await edit).toBe('withdrawn');
      expect(await claim).toBe(false);
      expect(await card(p.id)).toMatchObject({ approved_revision: null });
      const k = (await sequelize.query('SELECT send_claim FROM connect_cards WHERE contact_id = :id', { replacements: { id: p.id }, type: QueryTypes.SELECT }))[0] as { send_claim: string | null };
      expect(k.send_claim).toBeNull();
    });

    it('an approval for the old address that waits behind an edit is refused once the edit commits', async () => {
      const p = await prepared();
      const shown = await emailOf(p.id);
      let edit: Promise<boolean | 'withdrawn' | 'held'> | null = null;
      let approval: Promise<boolean> | null = null;
      await holdingCard(p.id, 'SELECT contact_id FROM connect_cards WHERE contact_id = :id FOR UPDATE', async () => {
        edit = contactDeps.update(p.id, { email: `newer${seq}@elsewhere.example` }, { revokeApproval: true });
        expect(await lockWaiters(1)).toBe(true);
        approval = store.approve(p.id, 1, APPROVER, shown);
        expect(await lockWaiters(2)).toBe(true);
      });
      expect(await edit).toBe(true);
      expect(await approval).toBe(false);
      expect(await card(p.id)).toMatchObject({ approved_revision: null });
    });

    it('the store says withdrawn only when an approval was actually withdrawn', async () => {
      const unapproved = await prepared();
      expect(await contactDeps.update(unapproved.id, { email: `u${seq}@elsewhere.example` }, { revokeApproval: true })).toBe(true);
      const approved = await prepared();
      expect(await approveFor(approved.id, 1, APPROVER)).toBe(true);
      expect(await contactDeps.update(approved.id, { email: `a${seq}@elsewhere.example` }, { revokeApproval: true })).toBe('withdrawn');
      expect(await contactDeps.update(approved.id, { title: 'Owner' })).toBe(true);
    });

    it('a card already sent keeps its record of approval when the contact is edited later', async () => {
      const p = await prepared();
      expect(await approveFor(p.id, 1, APPROVER)).toBe(true);
      await sequelize.query('UPDATE connect_cards SET sent_at = NOW() WHERE contact_id = :id', { replacements: { id: p.id } });
      await editContact(p.id, { email: `later${seq}@elsewhere.example` }, contactDeps);
      expect(await card(p.id)).toMatchObject({ approved_revision: 1, approved_by: APPROVER });
    });
  });

  it('the table itself refuses an approval ahead of the revision', async () => {
    const p = await prepared();
    await expect(sequelize.query('UPDATE connect_cards SET approved_revision = 5 WHERE contact_id = :id', { replacements: { id: p.id } })).rejects.toThrow(/connect_cards_revision_check/);
  });
});
