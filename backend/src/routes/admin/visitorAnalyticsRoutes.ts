import { Router, Request, Response } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { funnelDays, getPageFunnel } from '../../services/visitorAnalytics/pageFunnelService';

const router = Router();

// ── Dashboard Summary ─────────────────────────────────────────────────────────

router.get('/api/admin/visitor-analytics/dashboard', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { getVisitorDashboard } = await import('../../services/visitorAnalyticsService');
    const days = Math.max(1, parseInt(req.query.days as string, 10) || 30);
    const data = await getVisitorDashboard(days);
    res.json(data);
  } catch (err: any) {
    console.error('[VisitorAnalytics] Dashboard error:', err.message);
    res.status(500).json({ error: 'Failed to load visitor dashboard' });
  }
});

// ── Conversion Funnel ─────────────────────────────────────────────────────────

router.get('/api/admin/visitor-analytics/funnel', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { getConversionFunnel } = await import('../../services/visitorAnalyticsService');
    const days = Math.max(1, parseInt(req.query.days as string, 10) || 30);
    const data = await getConversionFunnel(days);
    res.json(data);
  } catch (err: any) {
    console.error('[VisitorAnalytics] Funnel error:', err.message);
    res.status(500).json({ error: 'Failed to load conversion funnel' });
  }
});

// ── Top Pages ─────────────────────────────────────────────────────────────────

router.get('/api/admin/visitor-analytics/pages', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { getTopPages } = await import('../../services/visitorAnalyticsService');
    const days = Math.max(1, parseInt(req.query.days as string, 10) || 30);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 20));
    const includeBots = req.query.includeBots === 'true';
    const data = await getTopPages(days, limit, includeBots);
    res.json(data);
  } catch (err: any) {
    console.error('[VisitorAnalytics] Top pages error:', err.message);
    res.status(500).json({ error: 'Failed to load top pages' });
  }
});

// ── Traffic Sources ───────────────────────────────────────────────────────────

/**
 * The Analytics tab has always had a "Traffic Sources" panel and there has never
 * been an endpoint behind it — `fetchAnalytics` read `trafficSources` off the
 * `/visitors/trend` response, which returns a flat array of daily counts and has
 * no such key. The panel therefore rendered its empty state permanently.
 */
router.get('/api/admin/visitor-analytics/traffic-sources', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { getTrafficSources } = await import('../../services/visitorAnalyticsService');
    const includeBots = req.query.includeBots === 'true';
    const data = await getTrafficSources(undefined, includeBots);
    res.json(data);
  } catch (err: any) {
    console.error('[VisitorAnalytics] Traffic sources error:', err.message);
    res.status(500).json({ error: 'Failed to load traffic sources' });
  }
});

// ── Visitor KPIs (reach → acquisition → engagement → conversion) ──────────────

router.get('/api/admin/visitor-analytics/kpis', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { getVisitorKpis } = await import('../../services/visitorKpiService');
    const days = Math.max(1, Math.min(365, parseInt(req.query.days as string, 10) || 30));
    const includeBots = req.query.includeBots === 'true';
    const data = await getVisitorKpis(days, includeBots);
    res.json(data);
  } catch (err: any) {
    console.error('[VisitorAnalytics] KPI error:', err.message);
    res.status(500).json({ error: 'Failed to load visitor KPIs' });
  }
});

// ── Flow Sankey (traffic source → site entered → outcome) ─────────────────────

router.get('/api/admin/visitor-analytics/flow-sankey', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { getVisitorFlowSankey } = await import('../../services/visitorFlowSankeyService');
    const days = Math.max(1, Math.min(365, parseInt(req.query.days as string, 10) || 30));
    const includeBots = req.query.includeBots === 'true';
    const data = await getVisitorFlowSankey(days, includeBots);
    res.json(data);
  } catch (err: any) {
    console.error('[VisitorAnalytics] Flow sankey error:', err.message);
    res.status(500).json({ error: 'Failed to load visitor flow' });
  }
});

// ── Sites Breakdown (per-site traffic for cross-site visibility) ──────────────

router.get('/api/admin/visitor-analytics/sites', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { getSitesBreakdown } = await import('../../services/visitorAnalyticsService');
    const days = Math.max(1, parseInt(req.query.days as string, 10) || 30);
    const data = await getSitesBreakdown(days);
    res.json(data);
  } catch (err: any) {
    console.error('[VisitorAnalytics] Sites breakdown error:', err.message);
    res.status(500).json({ error: 'Failed to load sites breakdown' });
  }
});

// ── Device Breakdown ──────────────────────────────────────────────────────────

router.get('/api/admin/visitor-analytics/devices', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { getDeviceBreakdown } = await import('../../services/visitorAnalyticsService');
    const days = Math.max(1, parseInt(req.query.days as string, 10) || 30);
    const data = await getDeviceBreakdown(days);
    res.json(data);
  } catch (err: any) {
    console.error('[VisitorAnalytics] Device breakdown error:', err.message);
    res.status(500).json({ error: 'Failed to load device breakdown' });
  }
});

// ── Page Funnel Drop-off (per landing page: visits → scroll → CTA → modal → book) ──

router.get('/api/admin/visitor-analytics/page-funnel', requireAdmin, async (req: Request, res: Response) => {
  // RV2.3: the SQL lives in services/visitorAnalytics/pageFunnelService.ts, shared with the Revenue Leaky page rule.
  try {
    const days = funnelDays(req.query.days);
    res.json({ days, pages: await getPageFunnel(days) });
  } catch (err: any) {
    console.error('[VisitorAnalytics] Page funnel error:', err.message);
    res.status(500).json({ error: 'Failed to load page funnel' });
  }
});

export default router;
