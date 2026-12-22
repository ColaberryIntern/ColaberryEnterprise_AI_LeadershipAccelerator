/**
 * Page funnel drop-off per landing page: visits, scroll, CTA, modal, booked.
 *
 * Moved out of routes/admin/visitorAnalyticsRoutes.ts (RV2.3) so the Revenue "Leaky page" rule and
 * the Funnel page read ONE definition. The output is unchanged; the day window is now a bound
 * parameter instead of text spliced into the SQL.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

export interface PageFunnelRow {
  page_path: string;
  visitors: number;
  pageviews: number;
  scrolled: number; scrolled_pct: number;
  clicked: number; clicked_pct: number;
  cta_clicked: number; cta_clicked_pct: number;
  modal_opened: number; modal_opened_pct: number;
  booked: number; booked_pct: number;
  heartbeats: number;
}

interface RawPageRow {
  page_path: string; visitors: string | number; pageviews: string | number; scrolled_visitors: string | number;
  clicked_visitors: string | number; cta_click_visitors: string | number; modal_open_visitors: string | number; heartbeats: string | number;
}
interface RawBookingRow { page_origin: string; bookings: string | number }

/** Clamp the window the way the route always has: 1 to 90 days, default 7. */
export function funnelDays(raw: unknown): number {
  return Math.max(1, Math.min(90, parseInt(String(raw), 10) || 7));
}

/** Pure: join bookings onto the page rows. Percentages are whole numbers, as the Funnel page shows them. */
export function enrichPageFunnel(rows: readonly RawPageRow[], bookings: readonly RawBookingRow[]): PageFunnelRow[] {
  const bookingsByPath: Record<string, number> = {};
  for (const b of bookings) bookingsByPath[b.page_origin] = Number(b.bookings);
  return rows.map((r) => {
    const visitors = Number(r.visitors) || 0;
    const scrolled = Number(r.scrolled_visitors) || 0;
    const clicked = Number(r.clicked_visitors) || 0;
    const ctaClicked = Number(r.cta_click_visitors) || 0;
    const modal = Number(r.modal_open_visitors) || 0;
    const booked = bookingsByPath[r.page_path] || 0;
    const pct = (n: number) => (visitors > 0 ? Math.round((n / visitors) * 100) : 0);
    return {
      page_path: r.page_path,
      visitors,
      pageviews: Number(r.pageviews) || 0,
      scrolled, scrolled_pct: pct(scrolled),
      clicked, clicked_pct: pct(clicked),
      cta_clicked: ctaClicked, cta_clicked_pct: pct(ctaClicked),
      modal_opened: modal, modal_opened_pct: pct(modal),
      booked, booked_pct: pct(booked),
      heartbeats: Number(r.heartbeats) || 0,
    };
  });
}

/** The top 30 public pages by visitors in the last `days` days, highest first. */
export async function getPageFunnel(days: number): Promise<PageFunnelRow[]> {
  const rows = await sequelize.query<RawPageRow>(
    `SELECT
       page_path,
       COUNT(DISTINCT visitor_id) FILTER (WHERE event_type = 'pageview') AS visitors,
       COUNT(*) FILTER (WHERE event_type = 'pageview') AS pageviews,
       COUNT(DISTINCT visitor_id) FILTER (WHERE event_type = 'scroll') AS scrolled_visitors,
       COUNT(DISTINCT visitor_id) FILTER (WHERE event_type IN ('cta_click', 'click')) AS clicked_visitors,
       COUNT(DISTINCT visitor_id) FILTER (WHERE event_type = 'cta_click') AS cta_click_visitors,
       COUNT(DISTINCT visitor_id) FILTER (WHERE event_type = 'booking_modal_opened') AS modal_open_visitors,
       COUNT(*) FILTER (WHERE event_type = 'heartbeat') AS heartbeats
     FROM page_events
     WHERE created_at >= NOW() - make_interval(days => :days)
       AND page_path NOT LIKE '/admin%'
       AND page_path NOT LIKE '/portal%'
     GROUP BY page_path
     HAVING COUNT(DISTINCT visitor_id) FILTER (WHERE event_type = 'pageview') > 0
     ORDER BY visitors DESC
     LIMIT 30`,
    { type: QueryTypes.SELECT, replacements: { days } },
  );
  const bookings = await sequelize.query<RawBookingRow>(
    `SELECT page_origin, COUNT(*) AS bookings
       FROM strategy_calls
      WHERE created_at >= NOW() - make_interval(days => :days) AND page_origin IS NOT NULL
      GROUP BY page_origin`,
    { type: QueryTypes.SELECT, replacements: { days } },
  );
  return enrichPageFunnel(rows, bookings);
}
