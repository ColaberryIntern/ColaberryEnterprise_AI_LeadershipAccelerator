/**
 * The Reports screen (AO8.1, kit demo/Reports.html): the 13 reports with their cadence and latest run, building a run,
 * and comparing a run with the period before. A report that needs an unconnected system stores a needs_system run that
 * names the system and carries no figures; nothing is guessed. Comparison: a 'period' figure is built for both periods
 * (live); a 'now' figure is compared only with a stored run of the period before, and says so when there is none.
 */
import { centralDay } from '../alerts/alertEngine';
import { BUILDERS, type Figure } from './reportBuilders';
import { REPORTS, reportDef, type ReportDef } from './reportCatalog';
import { periodFromKey, periodOf, previous, type Cadence, type Period } from './reportPeriods';
import { findRun, latestRuns, saveRun, type RunView } from './reportStore';

export async function listReports() {
  const latest = await latestRuns();
  return REPORTS.map((r) => {
    const run = latest.get(r.id) ?? null;
    return { id: r.id, title: r.title, cadences: r.cadences, needs: r.needs,
      latest: run ? { period_key: run.period_key, status: run.status, built_at: run.built_at, approved_by: run.approved_by } : null };
  });
}

export type BuildResult = { ok: true; run: RunView; created: boolean; frozen: boolean } | { ok: false; reason: 'unknown_report' | 'cadence_not_offered' | 'bad_period' };

export async function buildRun(reportId: string, cadence: Cadence, periodKey: string | null, by: string, now: Date = new Date()): Promise<BuildResult> {
  const def = reportDef(reportId);
  if (!def) return { ok: false, reason: 'unknown_report' };
  if (!def.cadences.includes(cadence)) return { ok: false, reason: 'cadence_not_offered' };
  const p = periodKey ? periodFromKey(periodKey) : periodOf(cadence, centralDay(now));
  if (!p || p.cadence !== cadence) return { ok: false, reason: 'bad_period' };
  const builder = BUILDERS[def.id];
  if (def.needs || !builder) return { ok: true, ...(await saveRun(def.id, p, 'needs_system', [], by)) };
  return { ok: true, ...(await saveRun(def.id, p, 'built', await builder(p, now), by)) };
}

export interface Comparison { key: string; label: string; unit: Figure['unit']; current: number | null; previous: number | null; change: number | null; basis: string }

/** Compare a stored run with the period before. Pure over the figures given. */
export function compareFigures(current: Figure[], previousLive: Figure[], previousStored: Figure[] | null): Comparison[] {
  return current.map((f) => {
    const prev = f.kind === 'period' ? previousLive.find((x) => x.key === f.key) : previousStored?.find((x) => x.key === f.key);
    const basis = f.kind === 'period' ? 'both periods built from the source' : prev ? 'the stored run of the period before' : 'no stored run of the period before';
    const pv = prev?.value ?? null;
    return { key: f.key, label: f.label, unit: f.unit, current: f.value, previous: pv, change: f.value !== null && pv !== null ? Math.round((f.value - pv) * 10) / 10 : null, basis };
  });
}

export async function runWithComparison(reportId: string, periodKey: string, now: Date = new Date()): Promise<{ def: ReportDef; run: RunView; previous: Period; comparison: Comparison[] } | null> {
  const def = reportDef(reportId);
  const p = periodFromKey(periodKey);
  if (!def || !p) return null;
  const run = await findRun(def.id, p.key);
  if (!run) return null;
  const prev = previous(p);
  const builder = BUILDERS[def.id];
  const [prevLive, prevStored] = await Promise.all([run.status !== 'needs_system' && builder ? builder(prev, now) : Promise.resolve([] as Figure[]), findRun(def.id, prev.key)]);
  return { def, run, previous: prev, comparison: compareFigures(run.figures, prevLive, prevStored?.figures ?? null) };
}
