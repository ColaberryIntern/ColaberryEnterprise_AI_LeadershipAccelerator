import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middlewares/authMiddleware';

const router = Router();

// Lightweight ping for uptime monitors (UptimeRobot, Pingdom, etc.)
// Returns 200 if backend is running, 503 if DB is down
router.get('/health', async (_req: Request, res: Response) => {
  try {
    const { sequelize } = require('../config/database');
    await sequelize.query('SELECT 1');
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'error', timestamp: new Date().toISOString(), detail: 'database unreachable' });
  }
});

// Full system health report, for the admin dashboard.
//
// Admin-only (2026-12-11). It used to answer anyone: the report names every
// internal check, its detail text and the system's weak spots, which is a map for
// an attacker, and routes/README.md already documented it as "admin bearer token"
// while nothing enforced it. Uptime monitors use the public `/health` above, which
// stays open. Prod nginx logs over the prior 72h showed no non-admin caller.
router.get('/health/full', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const { runFullSystemHealthCheck } = require('../services/systemHealthService');
    const report = await runFullSystemHealthCheck();
    const statusCode = report.overall_status === 'critical' ? 503 : 200;
    res.status(statusCode).json(report);
  } catch (err: any) {
    // Logged in full here; the response stays generic so a failing check can never
    // echo a driver message, hostname or credential back to the caller.
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'error', service: 'backend',
      event: 'health_full_report_failed', outcome: 'failure',
      error_class: err?.name || 'Error', context: { message: String(err?.message || err) },
    }));
    res.status(500).json({ error: 'health report failed' });
  }
});

export default router;
