/**
 * Report runs (AO8.1). Building a report for a period writes ONE run per (report, period): a rebuild refreshes that
 * run's figures, never a second row; an approved or held run is never rebuilt over (its figures are what leadership
 * saw). A lost race on the unique index re-reads the winner. Stored figures are validated again on read.
 */
import { UniqueConstraintError } from 'sequelize';
import { z } from 'zod';
import AdmissionsOpsReportRun from '../../../models/AdmissionsOpsReportRun';
import type { Figure } from './reportBuilders';
import type { Period } from './reportPeriods';

const StoredFigure = z.object({ key: z.string(), label: z.string(), value: z.number().nullable(), unit: z.enum(['count', 'usd', 'percent']), kind: z.enum(['period', 'now']),
  source: z.string().min(1), pulled_at: z.string(), note: z.string().nullable() }).strict();
export class CorruptRun extends Error { readonly error_class = 'ContractViolation'; }

export interface RunView { id: string; report: string; period_key: string; period_start: string; period_end: string; status: string; figures: Figure[];
  built_by: string; built_at: string; approved_by: string | null; approved_at: string | null }

const view = (r: AdmissionsOpsReportRun): RunView => {
  const f = z.array(StoredFigure).safeParse(r.figures);
  if (!f.success) throw new CorruptRun(`Report run ${r.id} does not match the figure contract.`);
  return { id: r.id, report: r.report, period_key: r.period_key, period_start: r.period_start, period_end: r.period_end, status: r.status, figures: f.data,
    built_by: r.built_by, built_at: new Date(r.built_at).toISOString(), approved_by: r.approved_by ?? null, approved_at: r.approved_at ? new Date(r.approved_at).toISOString() : null };
};
export const runKey = (report: string, periodKey: string) => `${report}|${periodKey}`;

export async function saveRun(report: string, p: Period, status: 'built' | 'needs_system', figures: Figure[], by: string): Promise<{ run: RunView; created: boolean; frozen: boolean }> {
  const run_key = runKey(report, p.key);
  const defaults = { run_key, report, period_key: p.key, period_start: p.start, period_end: p.end, status, figures, built_by: by };
  let row: AdmissionsOpsReportRun; let created: boolean;
  try { [row, created] = await AdmissionsOpsReportRun.findOrCreate({ where: { run_key }, defaults }); }
  catch (err) {
    if (!(err instanceof UniqueConstraintError)) throw err;
    const won = await AdmissionsOpsReportRun.findOne({ where: { run_key } });
    if (!won) throw err;
    row = won; created = false;
  }
  if (created) return { run: view(row), created: true, frozen: false };
  if (row.status === 'approved' || row.status === 'held') return { run: view(row), created: false, frozen: true };
  // Conditional: an approval that lands between the read above and this write is never overwritten.
  const [n] = await AdmissionsOpsReportRun.update({ status, figures, built_by: by, built_at: new Date() }, { where: { run_key, status: ['built', 'needs_system'] } });
  const fresh = await AdmissionsOpsReportRun.findOne({ where: { run_key } });
  return { run: view(fresh ?? row), created: false, frozen: n === 0 };
}

export async function findRun(report: string, periodKey: string): Promise<RunView | null> {
  const r = await AdmissionsOpsReportRun.findOne({ where: { run_key: runKey(report, periodKey) } });
  return r ? view(r) : null;
}

/** The latest run of every report (one query), newest period first per report. */
export async function latestRuns(): Promise<Map<string, RunView>> {
  const rows = await AdmissionsOpsReportRun.findAll({ order: [['period_start', 'DESC'], ['built_at', 'DESC']], limit: 500 });
  const out = new Map<string, RunView>();
  for (const r of rows) if (!out.has(r.report)) out.set(r.report, view(r));
  return out;
}
