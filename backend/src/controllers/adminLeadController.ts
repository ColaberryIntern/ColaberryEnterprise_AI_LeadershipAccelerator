import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import {
  updateLeadSchema,
  leadFilterSchema,
  apolloImportSchema,
  leadViewPreferenceSchema,
} from '../schemas/leadAdminSchema';
import { redactForLogs } from '../utils/piiRedaction';
import { withGhlContactUrl, withGhlContactUrls } from '../services/leads/ghlLinkDecorator';
import {
  listLeads,
  getLeadDetail,
  updateLead,
  getLeadStats,
  generateLeadCsv,
  LEAD_EXPORT_MAX_ROWS,
  getPipelineStats,
  createLeadAdmin,
  batchUpdateLeads,
  getLeadSourceGroups,
} from '../services/leadService';
import {
  importApolloContacts,
  listApolloLists,
  ApolloImportError,
} from '../services/leads/apolloContactImportService';
import {
  resolveWebsiteFilter,
  getLeadViewPreference,
  saveLeadViewPreference,
  clearLeadViewPreference,
} from '../services/leads/leadViewPreferenceService';
import { defaultWebsiteKeysForRole } from '../services/leads/leadSourceGroups';
import { logStageChange } from '../services/activityService';
import { getTemperatureHistory, classifyLeadManual } from '../services/leadClassificationService';
import StrategyCall from '../models/StrategyCall';
import StrategyCallIntelligence from '../models/StrategyCallIntelligence';
import Lead from '../models/Lead';
import { CampaignLead, Activity } from '../models';
import { syncNewLeadToGhl } from '../services/ghlService';
import { withoutFieldSourceWhenOff } from './adminLeadFieldSourceController';

export async function handleAdminListLeads(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const filters = withoutFieldSourceWhenOff(leadFilterSchema.parse(req.query));
    // A sales rep opens on business-account sources, or on whatever they locked
    // for themselves; an explicit ?website= always wins for this one request.
    const websites = await resolveWebsiteFilter(
      req.admin?.sub,
      req.admin?.role,
      filters.website
    );
    const result = await listLeads({
      ...filters,
      website: websites && websites.length ? websites.join(',') : undefined,
    });
    // The CRM deep link is resolved server-side, in one batch for the page: which GHL
    // sub-account holds a person is a server fact, and the UI must not guess it.
    const leads = await withGhlContactUrls(result.leads);
    res.json({ ...result, leads, appliedWebsites: websites ?? [] });
  } catch (error) {
    if (error instanceof ZodError) {
      res.status(400).json({ error: 'Invalid query parameters' });
      return;
    }
    next(error);
  }
}

/**
 * Website/origin groups with counts, for the Leads page filter. Sales-visible:
 * a rep cannot choose which sites to work without first seeing the list.
 */
export async function handleAdminGetLeadSourceGroups(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const groups = await getLeadSourceGroups();
    res.json({ groups });
  } catch (error) {
    next(error);
  }
}

/**
 * The Apollo lists available to import from, so a rep can pick a real target
 * list ("Nate - Ai4 Targets") instead of pulling the whole account.
 */
export async function handleAdminGetApolloLists(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    res.json({ lists: await listApolloLists() });
  } catch (error) {
    if (error instanceof ApolloImportError) {
      res.status(502).json({ error: error.message, error_class: error.errorClass });
      return;
    }
    next(error);
  }
}

/**
 * Pull saved Apollo contacts into the lead queue.
 *
 * Safe for a sales rep to call: the underlying client can only reach
 * account-scoped reads over contacts we already own, so this cannot spend
 * Apollo credits. Bounded per call and idempotent on apollo_id, so a double
 * click costs nothing and creates nothing twice.
 */
export async function handleAdminApolloImport(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = apolloImportSchema.parse(req.body ?? {});
    const result = await importApolloContacts(input);
    res.json({ result });
  } catch (error) {
    if (error instanceof ZodError) {
      res.status(400).json({
        error: 'Validation failed',
        details: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      });
      return;
    }
    if (error instanceof ApolloImportError) {
      res.status(502).json({ error: error.message, error_class: error.errorClass });
      return;
    }
    next(error);
  }
}

/**
 * The caller's saved lead-list settings, plus the default they would fall back
 * to. The UI needs both so it can show a rep what "locked" would replace.
 */
export async function handleAdminGetLeadViewPreference(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const adminId = req.admin?.sub;
    if (!adminId) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const saved = await getLeadViewPreference(adminId);
    res.json({
      preference: saved ?? { websites: [], locked: false },
      roleDefault: defaultWebsiteKeysForRole(req.admin?.role) ?? [],
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Save (and optionally lock) the caller's website selection. Writes only the
 * caller's own row - the identity comes from the verified JWT, never the body.
 */
export async function handleAdminSaveLeadViewPreference(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const adminId = req.admin?.sub;
    if (!adminId) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const data = leadViewPreferenceSchema.parse(req.body ?? {});
    if (data.locked === false && (!data.websites || data.websites.length === 0)) {
      await clearLeadViewPreference(adminId);
      res.json({ preference: { websites: [], locked: false } });
      return;
    }
    const preference = await saveLeadViewPreference(
      adminId,
      data.websites ?? [],
      data.locked ?? false
    );
    res.json({ preference });
  } catch (error) {
    if (error instanceof ZodError) {
      res.status(400).json({
        error: 'Validation failed',
        details: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      });
      return;
    }
    next(error);
  }
}

export async function handleAdminGetLeadStats(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const stats = await getLeadStats();
    res.json({ stats });
  } catch (error) {
    next(error);
  }
}

export async function handleAdminGetLead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }
    const result = await getLeadDetail(id);
    if (!result) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }

    let visitorData = null;
    if (result.lead.visitor_id) {
      try {
        const { Visitor, VisitorSession, IntentScore, BehavioralSignal } = require('../models');
        const visitor = await Visitor.findByPk(result.lead.visitor_id);
        if (visitor) {
          const [recentSessions, intentScore, recentSignals] = await Promise.all([
            VisitorSession.findAll({
              where: { visitor_id: visitor.id },
              order: [['started_at', 'DESC']],
              limit: 10,
            }),
            IntentScore.findOne({ where: { visitor_id: visitor.id } }),
            BehavioralSignal.findAll({
              where: { visitor_id: visitor.id },
              order: [['detected_at', 'DESC']],
              limit: 15,
              attributes: ['id', 'signal_type', 'signal_strength', 'detected_at'],
            }),
          ]);
          visitorData = {
            id: visitor.id,
            total_sessions: visitor.total_sessions,
            total_pageviews: visitor.total_pageviews,
            first_seen_at: visitor.first_seen_at,
            last_seen_at: visitor.last_seen_at,
            device_type: visitor.device_type,
            city: visitor.city,
            country: visitor.country,
            referrer_domain: visitor.referrer_domain,
            recent_sessions: recentSessions,
            intent_score: intentScore?.score ?? null,
            intent_level: intentScore?.intent_level ?? null,
            signals: recentSignals,
          };
        }
      } catch (err) {
        console.error('[AdminLead] Failed to load visitor data:', err);
      }
    }

    const lead = await withGhlContactUrl(result.lead);
    res.json({ ...result, lead, visitor: visitorData });
  } catch (error) {
    next(error);
  }
}

export async function handleAdminUpdateLead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }
    const data = updateLeadSchema.parse(req.body);
    const lead = await updateLead(id, data);
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }
    res.json({ lead });
  } catch (error) {
    if (error instanceof ZodError) {
      res.status(400).json({
        error: 'Validation failed',
        details: error.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        })),
      });
      return;
    }
    next(error);
  }
}

const VALID_PIPELINE_STAGES = [
  'new_lead', 'contacted', 'meeting_scheduled', 'proposal_sent', 'negotiation', 'enrolled', 'lost',
];

export async function handleAdminUpdatePipelineStage(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }

    const { pipeline_stage } = req.body;
    if (!pipeline_stage || !VALID_PIPELINE_STAGES.includes(pipeline_stage)) {
      res.status(400).json({ error: 'Invalid pipeline stage' });
      return;
    }

    const lead = await updateLead(id, { pipeline_stage });
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }

    const adminUserId = req.admin?.sub || null;
    const oldStage = req.body.from_stage || 'unknown';
    if (adminUserId) {
      await logStageChange(id, adminUserId, oldStage, pipeline_stage);
    }

    res.json({ lead });
  } catch (error) {
    next(error);
  }
}

export async function handleAdminGetPipelineStats(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const stats = await getPipelineStats();
    res.json({ stats });
  } catch (error) {
    next(error);
  }
}

/**
 * CSV of the current view. Parses the query exactly as handleAdminListLeads
 * does - same schema, same website resolution - so the file matches the table
 * the operator was looking at when they clicked Export.
 */
export async function handleAdminExportLeads(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const filters = withoutFieldSourceWhenOff(leadFilterSchema.parse(req.query));
    const websites = await resolveWebsiteFilter(
      req.admin?.sub,
      req.admin?.role,
      filters.website
    );
    const { csv, rowCount, truncated } = await generateLeadCsv({
      ...filters,
      website: websites && websites.length ? websites.join(',') : undefined,
    });

    // Truncation has to be visible to whoever opens the file. Response headers
    // are not, on a browser download, so it goes in the filename too.
    const filename = truncated
      ? `leads-export-partial-first-${rowCount}.csv`
      : 'leads-export.csv';
    if (truncated) {
      console.warn(
        `[AdminLead] Export hit the ${LEAD_EXPORT_MAX_ROWS}-row cap; returned the newest ${rowCount}.`
      );
    }

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Export-Row-Count', String(rowCount));
    res.setHeader('X-Export-Truncated', String(truncated));
    res.send(csv);
  } catch (error) {
    if (error instanceof ZodError) {
      res.status(400).json({ error: 'Invalid query parameters' });
      return;
    }
    next(error);
  }
}

export async function handleAdminCreateLead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { name, email, company, title, phone, role, source, notes } = req.body;

    if (!name || !email) {
      res.status(400).json({ error: 'Name and email are required' });
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      res.status(400).json({ error: 'Invalid email address' });
      return;
    }

    const result = await createLeadAdmin({ name, email, company, title, phone, role, source, notes });

    if (result.isDuplicate) {
      const field = (result as any).duplicateField === 'phone' ? 'phone number' : 'email';
      res.status(409).json({ error: `A lead with this ${field} already exists`, lead: result.lead });
      return;
    }

    // Auto-sync new lead to GHL (fire-and-forget)
    syncNewLeadToGhl(result.lead).catch((err) =>
      console.error('[AdminLead] GHL sync error:', err)
    );

    res.status(201).json({ lead: result.lead });
  } catch (error) {
    next(error);
  }
}

const VALID_STATUSES = ['new', 'contacted', 'qualified', 'enrolled', 'lost'];

export async function handleAdminBatchUpdate(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { ids, pipeline_stage, status } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: 'ids must be a non-empty array' });
      return;
    }

    if (ids.length > 100) {
      res.status(400).json({ error: 'Maximum 100 leads per batch update' });
      return;
    }

    if (pipeline_stage && !VALID_PIPELINE_STAGES.includes(pipeline_stage)) {
      res.status(400).json({ error: 'Invalid pipeline stage' });
      return;
    }

    if (status && !VALID_STATUSES.includes(status)) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }

    if (!pipeline_stage && !status) {
      res.status(400).json({ error: 'At least one update field (pipeline_stage or status) is required' });
      return;
    }

    const result = await batchUpdateLeads(ids, { pipeline_stage, status });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

// ── Lead Temperature ────────────────────────────────────────────────

export async function handleGetTemperatureHistory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }
    const history = await getTemperatureHistory(id);
    res.json({ history });
  } catch (error) {
    next(error);
  }
}

export async function handleUpdateTemperature(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }
    const { temperature } = req.body;
    const validTemps = ['cold', 'cool', 'warm', 'hot', 'qualified'];
    if (!temperature || !validTemps.includes(temperature)) {
      res.status(400).json({ error: `temperature must be one of: ${validTemps.join(', ')}` });
      return;
    }
    const adminId = req.admin?.sub;
    const result = await classifyLeadManual(id, temperature, adminId);
    res.json(result);
  } catch (error: any) {
    if (error.message === 'Lead not found') {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

// ── Strategy Prep Intelligence ─────────────────────────────────────

export async function handleGetLeadStrategyPrep(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }

    const calls = await StrategyCall.findAll({
      where: { lead_id: id },
      include: [{ model: StrategyCallIntelligence, as: 'intelligence' }],
      order: [['created_at', 'DESC']],
    });

    res.json({ strategyCalls: calls });
  } catch (error) {
    next(error);
  }
}

// ── Delete Lead ─────────────────────────────────────────────────────

export async function handleDeleteLead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }

    const lead = await Lead.findByPk(id);
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }

    // Cascade: remove related records
    await CampaignLead.destroy({ where: { lead_id: id } });
    await Activity.destroy({ where: { lead_id: id } });
    await lead.destroy();

    console.log(`[Admin] Lead ${id} (${redactForLogs(lead.name)}) deleted by admin`);
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
}
