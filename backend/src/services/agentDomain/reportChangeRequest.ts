/**
 * AO11.4: every "Report a problem" also files a change request, so it reaches an approver to decide.
 *
 * Ali, 2026-12-02: "the Report a problems that exist throughout the platform should all come to me as change request
 * through that system", and (Q1: A) a new `report` kind of change request.
 *
 * WHY A KIND OF ITS OWN. `fileChangeRequest` (agentChangeRequestService.ts) files only against a domain the caller owns,
 * and most people who report a problem own none (Admissions staff, Marketing, Gov Studio users). Rather than weaken that
 * rule for every request, a `report` is filed here, under the domain the reporting screen belongs to (or `platform`),
 * with the REAL reporter as the proposer. Interns cannot file this kind through the public API: the inbound schema still
 * accepts only `change` and `tool`. In exchange, a `report` may only be decided by an approver (TOOL_GRANT_APPROVERS),
 * on whichever screen they use: mayDecideChangeRequest below, checked by the shared decide handler.
 *
 * FAILURE MODES. Filing never throws and never blocks the report: an unknown reporter, a duplicate inside five minutes,
 * or a database failure each return `filed: false` with a reason and a structured log line. The report itself is still
 * stored and emailed by its own route. Not handled: two reports from the same person with the same summary inside five
 * minutes are treated as one, by design (the same window the report store uses).
 */
import { Op } from 'sequelize';
import AgentDomainChangeRequest from '../../models/AgentDomainChangeRequest';
import { AGENT_DOMAIN_KEYS } from './agentDomainRegistry';
import { configuredApprovers } from './approverConfiguration';
import { gateAgentChangeRequest } from './agentChangeRequest';
import { CHANGE_REQUEST_DESCRIPTION_MAX, CHANGE_REQUEST_TITLE_MAX } from '../../schemas/agentChangeRequestSchema';

export type ReportSurface = 'marketing' | 'comms_hub' | 'admissions_ops' | 'agent' | 'gov_studio';

/** The domain each reporting screen belongs to. `agent` reports carry their own domain in the body. */
const SURFACE_DOMAIN: Record<ReportSurface, string | null> = {
  marketing: 'marketing', comms_hub: 'communications', admissions_ops: 'admissions', agent: null, gov_studio: 'platform',
};
const SURFACE_NAME: Record<ReportSurface, string> = {
  marketing: 'Marketing', comms_hub: 'the Communications Hub', admissions_ops: 'Admissions and Ops', agent: 'the agent pages', gov_studio: 'Gov Studio',
};
export const REPORT_DEDUPE_MS = 5 * 60 * 1000;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface ProblemReport {
  surface: ReportSurface;
  /** From the verified session only. Missing or `unknown` is refused rather than recorded as a person. */
  reporterEmail: string | null | undefined;
  summary: string;
  whatHappened: string;
  whatExpected?: string | null;
  stepsToReproduce?: string | null;
  pageUrl: string;
  routePath: string;
  /** The stored report's id, when the report store wrote one. */
  reportId?: string | null;
  /** `agent` reports: the domain the reporter was looking at. Used only when it is a real domain key. */
  domainHint?: string | null;
  hasScreenshot: boolean;
}

export type FileReportOutcome =
  | { filed: true; id: string; domainKey: string }
  | { filed: false; reason: 'reporter_unknown' | 'duplicate' | 'failed'; id?: string };

export function domainForReport(surface: ReportSurface, hint?: string | null, known: readonly string[] = AGENT_DOMAIN_KEYS): string {
  const fixed = SURFACE_DOMAIN[surface];
  if (fixed) return fixed;
  const h = (hint ?? '').trim().toLowerCase();
  return known.includes(h) ? h : 'platform';
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

/** The change request a report becomes. Pure. */
export function buildReportRequest(r: ProblemReport): { domainKey: string; title: string; description: string } {
  const line = (label: string, v?: string | null) => (v && v.trim() ? [`${label}: ${v.trim()}`] : []);
  const description = [
    `Filed by Report a problem on ${SURFACE_NAME[r.surface]}.`,
    `Reporter: ${(r.reporterEmail ?? '').trim()}`,
    `Page: ${r.pageUrl} (${r.routePath})`,
    ...line('What happened', r.whatHappened),
    ...line('What they expected', r.whatExpected),
    ...line('Steps', r.stepsToReproduce),
    `Screenshot: ${r.hasScreenshot ? 'attached to the report email' : 'none'}`,
    `Report id: ${r.reportId ?? 'not stored'}`,
  ].join('\n');
  return {
    domainKey: domainForReport(r.surface, r.domainHint),
    // "Problem report:" guarantees the letter the title rule asks for, whatever the summary holds.
    title: clip(`Problem report: ${r.summary.trim()}`, CHANGE_REQUEST_TITLE_MAX),
    description: clip(description, CHANGE_REQUEST_DESCRIPTION_MAX),
  };
}

export interface ReportDeps {
  findRecent(where: { requested_by_identity: string; title: string; domain_key: string; since: Date }): Promise<{ id: string } | null>;
  create(values: { kind: 'report'; domain_key: string; title: string; description: string; status: 'submitted'; requested_by_identity: string }): Promise<{ id: string }>;
  now(): Date;
  log(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void;
}

const defaultDeps: ReportDeps = {
  async findRecent(w) {
    const row = await AgentDomainChangeRequest.findOne({
      where: { kind: 'report', requested_by_identity: w.requested_by_identity, title: w.title, domain_key: w.domain_key, requested_at: { [Op.gte]: w.since } },
      attributes: ['id'],
    });
    return row ? { id: row.id } : null;
  },
  async create(v) { const row = await AgentDomainChangeRequest.create(v); return { id: row.id }; },
  now: () => new Date(),
  log(level, event, context, errorClass) {
    const out = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, outcome: level === 'error' ? 'failure' : 'success', ...(errorClass ? { error_class: errorClass } : {}), context });
    if (level === 'error') console.error(out); else console.log(out);
  },
};

/** File the change request for one report. Never throws. */
export async function fileReportChangeRequest(r: ProblemReport, overrides: Partial<ReportDeps> = {}): Promise<FileReportOutcome> {
  const deps = { ...defaultDeps, ...overrides };
  const reporter = (r.reporterEmail ?? '').trim().toLowerCase();
  const ctx = { surface: r.surface, route: r.routePath, report_id: r.reportId ?? null };
  if (!EMAIL.test(reporter) || gateAgentChangeRequest({ status: 'submitted', targetStatus: 'submitted', proposedBy: reporter }).some((i) => i.rule === 'proposer_not_recorded')) {
    deps.log('warn', 'report_change_request_skipped', { ...ctx, reason: 'reporter_unknown' });
    return { filed: false, reason: 'reporter_unknown' };
  }
  try {
    const req = buildReportRequest(r);
    const since = new Date(deps.now().getTime() - REPORT_DEDUPE_MS);
    const existing = await deps.findRecent({ requested_by_identity: reporter, title: req.title, domain_key: req.domainKey, since });
    if (existing) {
      deps.log('info', 'report_change_request_duplicate', { ...ctx, change_request_id: existing.id });
      return { filed: false, reason: 'duplicate', id: existing.id };
    }
    const row = await deps.create({ kind: 'report', domain_key: req.domainKey, title: req.title, description: req.description, status: 'submitted', requested_by_identity: reporter });
    deps.log('info', 'report_change_request_filed', { ...ctx, change_request_id: row.id, domain_key: req.domainKey });
    return { filed: true, id: row.id, domainKey: req.domainKey };
  } catch (err: unknown) {
    deps.log('error', 'report_change_request_failed', { ...ctx, message: err instanceof Error ? err.message : String(err) }, err instanceof Error ? err.constructor.name : 'UnknownError');
    return { filed: false, reason: 'failed' };
  }
}

export interface DecideGateDeps { kindOf(id: string): Promise<string | null>; approvers(): string[] }
const defaultGateDeps: DecideGateDeps = {
  async kindOf(id) { const row = await AgentDomainChangeRequest.findByPk(id, { attributes: ['kind'] }); return row ? row.kind : null; },
  approvers: () => configuredApprovers(),
};

/**
 * A `report` is decided only by an approver. Every other kind keeps its existing rules (this answers ok). `kind` never
 * changes after filing, so reading it before the decision's own transaction cannot race.
 */
export async function mayDecideChangeRequest(id: string, email: string, overrides: Partial<DecideGateDeps> = {}): Promise<{ ok: true } | { ok: false; error: string }> {
  const deps = { ...defaultGateDeps, ...overrides };
  if ((await deps.kindOf(id)) !== 'report') return { ok: true };
  const me = email.trim().toLowerCase();
  if (me && deps.approvers().some((a) => a.trim().toLowerCase() === me)) return { ok: true };
  return { ok: false, error: 'Only an approver decides a problem report.' };
}
