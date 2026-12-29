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
    // One statement: the edit, refused while a send holds the card (that send could be an interrupted one, and a retry to
    // a new address would be a second email), and the approval withdrawal commit together or not at all.
    const sql = `WITH edited AS (${set}
         AND NOT EXISTS (SELECT 1 FROM connect_cards h WHERE h.contact_id = :id AND h.sent_at IS NULL AND h.send_claim IS NOT NULL)
         RETURNING id),
       withdrawn AS (
         UPDATE connect_cards SET approved_revision = NULL, approved_by = NULL, approved_at = NULL, updated_at = NOW()
         -- send_claim IS NULL again here: under READ COMMITTED a claim that commits just after the edit's check is seen
         -- on this row's re-check, so a card a send has just taken keeps its approval.
         WHERE contact_id IN (SELECT id FROM edited) AND sent_at IS NULL AND send_claim IS NULL AND approved_revision IS NOT NULL
         RETURNING contact_id)
       SELECT (SELECT COUNT(*) FROM edited)::int AS edited, (SELECT COUNT(*) FROM withdrawn)::int AS withdrawn`;
    try {
      const rows = await sequelize.query<{ edited: number; withdrawn: number }>(sql, { replacements: { ...values, id }, type: QueryTypes.SELECT });
      const r = rows[0];
      if (!r || Number(r.edited) === 0) return 'held';
      if (Number(r.withdrawn) > 0) return 'withdrawn';
      return true;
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
