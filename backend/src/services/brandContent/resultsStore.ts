import { QueryTypes } from 'sequelize';
import type { BrandLinkKind } from './brandUtm';
import type { ContentAttribution } from './contentTouches';

/** The rows behind Results and the Monday scorecard (BE7.3). Every number is a count of these rows, by id. */
const db = async () => (await import('../../config/database')).sequelize;

/** One person's click (bots left out) on one of the brand's links. */
export interface ClickRow { id: string; kind: BrandLinkKind; ref: string; at: string }
/** One person who signed up, what brought them, and their booked call if there is one. */
export interface SignupRow { lead_id: number; signed_up_at: string; attribution: ContentAttribution | null; booked: string | null }
export interface SlotRow {
  id: string; local_date: string; slot_key: string; scheduled_for: string; state: string; reason: string | null; pillar: string; format: string;
  item_id: string | null; item_status: string | null; human_approved: boolean; title: string | null;
}

export interface ResultsStore {
  clicks(brandId: string): Promise<ClickRow[]>;
  signups(brandId: string): Promise<SignupRow[]>;
  /** The plan's slots from one day to another, both included. */
  slots(brandId: string, from: string, to: string): Promise<SlotRow[]>;
}

const iso = (v: unknown): string => new Date(v as string).toISOString();

export const sequelizeResultsStore: ResultsStore = {
  async clicks(brandId) {
    const rows = await (await db()).query<{ id: string; kind: BrandLinkKind; ref: string; at: Date | string }>(
      `SELECT c.id::text AS id, l.metadata->>'kind' AS kind, l.metadata->>'ref' AS ref, c.occurred_at AS at
         FROM tracked_links l JOIN link_clicks c ON c.tracked_link_id = l.id
        WHERE l.brand_id = :brandId AND l.metadata->>'source' = 'brand_content' AND c.is_bot = false
        ORDER BY c.occurred_at, c.id`,
      { replacements: { brandId }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({ ...r, at: iso(r.at) }));
  },

  // A booked call is the meeting booked at the end of the business door, or a strategy call that was not cancelled, made after
  // this person first came to the brand: a call they had before is not this brand's.
  async signups(brandId) {
    const rows = await (await db()).query<{ lead_id: number; signed_up_at: string; attribution: ContentAttribution | null; booked: string | null }>(
      `SELECT c.lead_id, c.metadata->>'signed_up_at' AS signed_up_at, c.metadata->'content_attribution' AS attribution,
              COALESCE(
                (SELECT 'meeting:' || i.id FROM enterprise_intakes i WHERE i.lead_id = c.lead_id AND i.meeting_start >= c.created_at ORDER BY i.meeting_start LIMIT 1),
                (SELECT 'call:' || s.id FROM strategy_calls s WHERE s.lead_id = c.lead_id AND s.status <> 'cancelled' AND s.created_at >= c.created_at ORDER BY s.created_at LIMIT 1)
              ) AS booked
         FROM lead_tenant_contexts c
        WHERE c.brand_id = :brandId AND c.metadata->>'signed_up_at' IS NOT NULL
        ORDER BY c.metadata->>'signed_up_at', c.lead_id`,
      { replacements: { brandId }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({ ...r, signed_up_at: iso(r.signed_up_at) }));
  },

  async slots(brandId, from, to) {
    const rows = await (await db()).query<Record<string, unknown>>(
      `SELECT s.id::text AS id, s.local_date::text AS local_date, s.slot_key, s.scheduled_for, s.state, s.reason, s.pillar, s.format,
              ci.id::text AS item_id, ci.status AS item_status, COALESCE(ci.human_approved, false) AS human_approved, ci.title
         FROM content_plan_slots s LEFT JOIN content_items ci ON ci.id = s.content_item_id
        WHERE s.brand_id = :brandId AND s.local_date BETWEEN :from AND :to
        ORDER BY s.scheduled_for`,
      { replacements: { brandId, from, to }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({ ...(r as unknown as SlotRow), scheduled_for: iso(r.scheduled_for) }));
  },
};
