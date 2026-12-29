import crypto from 'crypto';
import { QueryTypes, UniqueConstraintError } from 'sequelize';
import { sequelize } from '../../config/database';
import { bridgeToLead } from './connectLeadBridge';
import { getCurrentSource } from './leadSourceService';
import { sequelizeLeadSourceStore } from './leadSourceStore';
import type { ContactDeps, ContactRow, Duplicates, MatchKey } from './contactService';

/**
 * Postgres deps for contactService (SC5.4). Raw SQL against connect_contacts and leads, typed at each call site
 * (CLAUDE.md: raw SQL only where no model call fits; here ON CONFLICT DO NOTHING and lower()/digit matching).
 * Parameters are always bound (replacements), never interpolated.
 */

const COLS = `id, capture_id, field_lead_source_id, capture_method, correlation_id, name, title, company, email, phone, website,
  city, status, lead_id, lead_refused_reason, duplicate_of, private_note, created_at`;
const UPDATABLE = new Set(['name', 'title', 'company', 'email', 'phone', 'website', 'city', 'status', 'lead_id', 'lead_refused_reason', 'duplicate_of', 'private_note']);
const MATCH_LIMIT = 5;

/** Digits only, last 10 (a US number with or without the country code). Pure. */
export const phoneDigits = (p: string | null): string => (p ?? '').replace(/\D/g, '').slice(-10);

async function one(sql: string, replacements: Record<string, unknown>): Promise<ContactRow | null> {
  const rows = await sequelize.query<ContactRow>(sql, { type: QueryTypes.SELECT, replacements });
  return rows[0] ?? null;
}

async function toSource(id: string | null, adminId: string | null) {
  const s = id ? await sequelizeLeadSourceStore.findById(id) : await getCurrentSource(adminId);
  if (!s) throw new Error(`connect contact: field lead source ${id} not found`);
  return { id: s.id, slug: s.slug, lead_source_id: s.lead_source_id };
}

/** WHERE clause and values for one match key against a table whose columns are name, company, email, phone. Pure. */
export function matchWhere(key: MatchKey, c: Pick<ContactRow, 'email' | 'phone' | 'name' | 'company'>): { sql: string; values: Record<string, unknown> } {
  if (key === 'email') return { sql: 'lower(email) = :email', values: { email: (c.email ?? '').toLowerCase() } };
  if (key === 'phone') return { sql: `right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = :phone`, values: { phone: phoneDigits(c.phone) } };
  return { sql: 'lower(trim(name)) = :name AND lower(trim(company)) = :company', values: { name: (c.name ?? '').trim().toLowerCase(), company: (c.company ?? '').trim().toLowerCase() } };
}

export const sequelizeContactDeps: ContactDeps = {
  activeSource: (adminId) => toSource(null, adminId),
  sourceById: (id) => toSource(id, null),
  insertIfNew: async (r) => {
    await sequelize.query(
      `INSERT INTO connect_contacts (id, capture_id, field_lead_source_id, capture_method, correlation_id, name, title, company, email,
         phone, website, city, private_note, extraction, photo_path, audio_path, created_by, created_at, updated_at)
       VALUES (gen_random_uuid(), :capture_id, :field_lead_source_id, :capture_method, :correlation_id, :name, :title, :company, :email,
         :phone, :website, :city, :private_note, CAST(:extraction AS jsonb), :photo_path, :audio_path, :created_by, NOW(), NOW())
       ON CONFLICT DO NOTHING`,
      { replacements: { ...r, extraction: r.extraction ? JSON.stringify(r.extraction) : null } },
    );
  },
  byCaptureId: (captureId) => one(`SELECT ${COLS} FROM connect_contacts WHERE capture_id = :captureId`, { captureId }),
  bySourceEmail: (sourceId, email) => one(`SELECT ${COLS} FROM connect_contacts WHERE field_lead_source_id = :sourceId AND lower(email) = lower(:email)`, { sourceId, email }),
  byId: (id) => one(`SELECT ${COLS} FROM connect_contacts WHERE id = :id`, { id }),
  update: async (id, values, opts) => {
    const keys = Object.keys(values).filter((k) => UPDATABLE.has(k));
    if (!keys.length) return true;
    const set = `UPDATE connect_contacts SET ${keys.map((k) => `${k} = :${k}`).join(', ')}, updated_at = NOW() WHERE id = :id`;
    if (!opts?.revokeApproval) {
      try {
        await sequelize.query(set, { replacements: { ...values, id } });
        return true;
      } catch (err) {
        if (err instanceof UniqueConstraintError) return false;
        throw err;
      }
    }
    // One transaction, card row locked first. A send claim takes the same row lock (claimSend's UPDATE), so either
    // the claim got there first and this edit is refused ('held': the send may be interrupted, and a retry to a new
    // address would be a second email), or this edit holds the lock, withdraws the approval and commits before the
    // claim's re-check, which then finds no approval and claims nothing.
    try {
      return await sequelize.transaction(async (t) => {
        const cards = await sequelize.query<{ send_claim: string | null }>(
          `SELECT send_claim FROM connect_cards WHERE contact_id = :id AND sent_at IS NULL FOR UPDATE`,
          { replacements: { id }, type: QueryTypes.SELECT, transaction: t });
        if (cards.some((c) => c.send_claim != null)) return 'held' as const;
        await sequelize.query(set, { replacements: { ...values, id }, transaction: t });
        const withdrawn = await sequelize.query<{ contact_id: string }>(
          `UPDATE connect_cards SET approved_revision = NULL, approved_by = NULL, approved_at = NULL, updated_at = NOW()
           WHERE contact_id = :id AND sent_at IS NULL AND approved_revision IS NOT NULL RETURNING contact_id`,
          { replacements: { id }, type: QueryTypes.SELECT, transaction: t });
        return withdrawn.length > 0 ? ('withdrawn' as const) : true;
      });
    } catch (err) {
      if (err instanceof UniqueConstraintError) return false;
      throw err;
    }
  },
  leadMatches: async (key, c) => {
    const w = matchWhere(key, c);
    return sequelize.query<Duplicates['leads'][number]>(`SELECT id, name, email, company FROM leads WHERE ${w.sql} ORDER BY id LIMIT ${MATCH_LIMIT}`,
      { type: QueryTypes.SELECT, replacements: w.values });
  },
  contactMatches: async (key, c) => {
    const w = matchWhere(key, c);
    return sequelize.query<Duplicates['contacts'][number]>(
      `SELECT id, name, email, company FROM connect_contacts WHERE ${w.sql} AND id <> :self AND duplicate_of IS NULL ORDER BY created_at LIMIT ${MATCH_LIMIT}`,
      { type: QueryTypes.SELECT, replacements: { ...w.values, self: c.id } });
  },
  bridge: (input) => bridgeToLead(input),
  newCorrelationId: () => crypto.randomUUID(),
};
