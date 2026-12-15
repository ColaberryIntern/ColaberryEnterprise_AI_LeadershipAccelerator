/**
 * `POST /api/admin/admissions-ops/bug-report`: "Report a problem", on every Admissions & Ops screen.
 *
 * Ali, 2026-11-29: "it needs the little chatbot where it can post issues like marketing and communicating sections".
 *
 * WHY ITS OWN ROUTE. Marketing's endpoint sits under `/api/admin/marketing` (section `campaigns`), which Taiwo does
 * not hold. This path is under `/api/admin/admissions-ops`, which mgmtSectionGate maps to `admissions_ops`, and the
 * route also carries requireSection('admissions_ops'). The same reasoning as commsHubBugReportRoutes.ts, whose glue
 * this mirrors (Marketing's schema, recipients, screenshot decoder, store and email builders are reused).
 *
 * DIFFERENCES FROM MARKETING'S HANDLER. The subject is tagged `[Admissions Ops bug]` so the mail check that turns
 * reports into Basecamp tickets can tell them apart; a duplicate inside the store's five-minute window is NOT emailed
 * again (200 { duplicate: true }); the agent (X-Ops-Actor: agent) cannot file a report: a person reports a problem.
 *
 * FAILURE MODES. No recipients: 503, said plainly. Send not delivered: the row is marked failed and kept with its
 * screenshot for replay, 502. Anything thrown: the row is settled failed, 500. No retry: the reporter sees the outcome
 * and can send again.
 */
import { Router, type Request, type Response } from 'express';
import { requireSection } from '../../middlewares/authMiddleware';
import { guardedSendMail } from '../../services/emailService';
import { readSendOutcome } from '../../services/email/sendOutcome';
import { env } from '../../config/env';
import { buildHtmlBody, buildPlainTextBody, buildSubject } from '../../services/marketing/bugReportEmail';
import { markBugReportDelivered, markBugReportFailed, recordBugReportDetailed } from '../../services/marketing/bugReportStore';
import { fileReportChangeRequest } from '../../services/agentDomain/reportChangeRequest';
import { BugReportSchema, decodeScreenshot, recipients } from './marketingBugReportRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

const SERVICE = 'admissions-ops-bug-report';
export const OPS_BUG_TAG = 'Admissions Ops bug';
/** Stored in the report row's brand_label column, so these reports are findable in the one reports table. */
export const OPS_REPORT_LABEL = 'admissions-ops';

function log(level: 'info' | 'error', event: string, outcome: string, context: Record<string, unknown>, errorClass?: string): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: SERVICE, event, outcome, ...(errorClass ? { error_class: errorClass } : {}), context });
  if (level === 'error') console.error(line); else console.log(line);
}

export async function postOpsBugReport(req: Request, res: Response): Promise<void> {
  if (callerOf(req).actor === 'agent') { res.status(403).json({ error: 'A problem is reported by a person.', error_class: 'AgentRefused' }); return; }
  const parsed = BugReportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'That report is missing something.', error_class: 'ValidationError', details: parsed.error.flatten() });
    return;
  }
  let reportId: string | null = null;
  let shot: { buffer: Buffer; filename: string } | null = null;
  try {
    const to = await recipients();
    if (to.length === 0) {
      res.status(503).json({ error: 'No one is set up to receive problem reports yet. Tell Ali directly.', error_class: 'NoRecipient' });
      return;
    }
    shot = decodeScreenshot(parsed.data.screenshot);
    const input = { ...parsed.data, brandLabel: OPS_REPORT_LABEL, reporterName: req.admin?.email?.split('@')[0] ?? 'someone', reporterEmail: req.admin?.email ?? 'unknown', hasScreenshot: Boolean(shot) };
    // Written down before the send. Fields one by one, so the screenshot data URL cannot reach the row.
    const stored = await recordBugReportDetailed({
      summary: parsed.data.summary, whatHappened: parsed.data.whatHappened, whatExpected: parsed.data.whatExpected, stepsToReproduce: parsed.data.stepsToReproduce,
      pageUrl: parsed.data.pageUrl, routePath: parsed.data.routePath, brandLabel: OPS_REPORT_LABEL, reportedAtCentral: parsed.data.reportedAtCentral,
      browser: parsed.data.browser, viewport: parsed.data.viewport, errors: parsed.data.errors, failedRequests: parsed.data.failedRequests,
      hasScreenshot: Boolean(shot), reporterEmail: input.reporterEmail, recipients: to,
    });
    reportId = stored.id;
    if (stored.duplicate) {
      log('info', 'bug_report_duplicate_not_resent', 'success', { route: parsed.data.routePath, report_id: reportId });
      res.status(200).json({ sent: false, duplicate: true });
      return;
    }
    // AO11.4: every report also files a change request for an approver to decide. It never throws and never
    // blocks the report (reportChangeRequest.ts).
    await fileReportChangeRequest({
      surface: 'admissions_ops', reporterEmail: req.admin?.email, summary: parsed.data.summary, whatHappened: parsed.data.whatHappened,
      whatExpected: parsed.data.whatExpected, stepsToReproduce: parsed.data.stepsToReproduce, pageUrl: parsed.data.pageUrl,
      routePath: parsed.data.routePath, reportId: reportId, hasScreenshot: Boolean(shot),
    });
    const info = await guardedSendMail({
      from: env.emailFrom, to: to.join(','), subject: buildSubject(input, { tag: OPS_BUG_TAG }),
      text: buildPlainTextBody(input), html: buildHtmlBody(input), attachments: shot ? [{ filename: shot.filename, content: shot.buffer }] : undefined,
    }, 'staff');
    const outcome = readSendOutcome(info);
    if (!outcome.delivered) {
      await markBugReportFailed(reportId, outcome.reason ?? 'not delivered', shot);
      log('error', 'bug_report_not_delivered', 'failure', { route: parsed.data.routePath, reason: outcome.reason, recipients: to.length, report_id: reportId }, 'BugReportNotDelivered');
      res.status(502).json({ error: 'The report was saved but could not be emailed. Please tell Ali directly; nothing was lost on your side.', error_class: 'BugReportNotDelivered' });
      return;
    }
    await markBugReportDelivered(reportId);
    log('info', 'bug_report_sent', 'success', { route: parsed.data.routePath, recipients: to.length, screenshot: Boolean(shot), report_id: reportId });
    res.status(201).json({ sent: true, recipients: to.length, screenshotAttached: Boolean(shot) });
  } catch (err: unknown) {
    await markBugReportFailed(reportId, String((err as Error)?.message ?? err), shot);
    log('error', 'bug_report_failed', 'failure', { route: parsed.data.routePath, message: String((err as Error)?.message ?? err).slice(0, 300), report_id: reportId }, 'BugReportSendFailed');
    res.status(500).json({ error: 'The report could not be sent.', error_class: 'BugReportSendFailed' });
  }
}

const router = Router();
router.post('/api/admin/admissions-ops/bug-report', requireSection('admissions_ops'), postOpsBugReport);

export default router;
