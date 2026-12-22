/**
 * design_token_drift_scan, operation 4 of 4: report_renderer (CC-20261218-cd73).
 *
 * Pure. Turns an audit into the report the request asked for, in its four parts:
 *   (1) confirmed drift: exact + exact-ambiguous            the ONLY ratcheted count
 *   (2) near matches, for a person to review                 never confirmed drift (Ali, 2026-12-15)
 *   (3) gaps: no token fits                                  FIRST in the report, for Aleem (R0 6.4)
 *   (4) unclassified values, open exceptions by ID, and occurrences with no recorded decision
 * plus the lines R0 section 6 reports but never ratchets (preview strings, dataviz, dark-only, A3,
 * open bridge literals, spacing, legacy references), the reconciliation list, the suggested changes
 * (exact, admin-only; never applied), and a denominator on every count.
 *
 * Every location is listed, compactly: `files` is a table and each location is "fileIndex:line".
 * At 48fb4906 that is about 50 KB for all 3,883 colour occurrences.
 */
import type { AuditResult, ColourFinding, SpacingFinding } from './runAudit';
import { COVERAGE_STATEMENT, RATCHETED_LINE } from '../rules/signedRules';

interface Group { value: string; count: number; files: number; candidates?: string[]; distance?: number | null; at: string[] }

export const JUDGMENT = 'This report applies signed rules and recorded decisions; it makes no new judgment. Aleem decides every gap and '
  + 'exception and approves any fix; a person makes and merges any change. Nothing in the product was changed by this scan.';

function grouper(fileIndex: (f: string) => number) {
  return (rows: readonly ColourFinding[], withCandidates: boolean): Group[] => {
    const by = new Map<string, ColourFinding[]>();
    for (const r of rows) by.set(r.value, [...(by.get(r.value) ?? []), r]);
    return [...by.entries()]
      .map(([value, list]) => ({
        value, count: list.length, files: new Set(list.map((r) => r.file)).size,
        ...(withCandidates ? { candidates: [...new Set(list.flatMap((r) => r.candidates))], distance: list[0].distance } : {}),
        at: list.map((r) => `${fileIndex(r.file)}:${r.line}`),
      }))
      .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1));
  };
}

const count = (rows: readonly ColourFinding[], pred: (r: ColourFinding) => boolean): number => rows.filter(pred).length;

function spacingByValue(rows: readonly SpacingFinding[]): Array<{ px: number; count: number; shared: number; outcome: string; token: string | null }> {
  const by = new Map<number, SpacingFinding[]>();
  for (const r of rows) by.set(r.px, [...(by.get(r.px) ?? []), r]);
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([px, list]) => ({
    px, count: list.length, shared: list.filter((r) => r.tag === 'shared').length, outcome: list[0].outcome, token: list[0].token,
  }));
}

export function renderReport(audit: AuditResult, checkedAt: Date): Record<string, unknown> {
  if (audit.status === 'stopped') {
    return { status: 'stopped', checked_at: checkedAt.toISOString(), commit: audit.commit, reason: audit.reason, contract_checks: audit.checks, judgment: JUDGMENT };
  }
  const files: string[] = [];
  const fileIndex = (f: string): number => { let i = files.indexOf(f); if (i < 0) { files.push(f); i = files.length - 1; } return i; };
  const group = grouper(fileIndex);
  const c = audit.colours;
  const classified = c.filter((r) => r.kind === 'colour');
  const of = (o: string): ColourFinding[] => classified.filter((r) => r.outcome === o);
  const exact = of('exact'), ambiguous = of('exact-ambiguous'), near = of('near'), gaps = of('gap'), unclassified = of('unclassified');
  const held = c.filter((r) => r.kind === 'unresolved');
  const noRecord = c.filter((r) => r.kind === 'no-record');
  const exceptions: Record<string, number> = {};
  for (const r of held) exceptions[r.exception ?? 'unlabelled'] = (exceptions[r.exception ?? 'unlabelled'] ?? 0) + 1;
  const perFile = new Map<string, { confirmed: number; near: number; gaps: number; unclassified: number; spacing: number }>();
  const bump = (f: string, k: 'confirmed' | 'near' | 'gaps' | 'unclassified' | 'spacing'): void => {
    const row = perFile.get(f) ?? { confirmed: 0, near: 0, gaps: 0, unclassified: 0, spacing: 0 }; row[k] += 1; perFile.set(f, row);
  };
  [...exact, ...ambiguous].forEach((r) => bump(r.file, 'confirmed')); near.forEach((r) => bump(r.file, 'near'));
  gaps.forEach((r) => bump(r.file, 'gaps')); unclassified.forEach((r) => bump(r.file, 'unclassified'));
  audit.spacing.filter((s) => s.outcome !== 'allow-listed').forEach((s) => bump(s.file, 'spacing'));
  const ratchet = Object.fromEntries([...perFile.entries()].filter(([, v]) => v.confirmed > 0).map(([f, v]) => [f, v.confirmed]).sort());
  const preview = c.filter((r) => r.kind === 'D6 preview'), dataviz = c.filter((r) => r.kind === 'dataviz');
  const denominator = `${audit.filesScanned} of ${audit.filesInScope} in-scope files scanned`;

  return {
    status: audit.status, checked_at: checkedAt.toISOString(), commit: audit.commit, scope: audit.scope, exception_list: audit.ledgerId,
    coverage: COVERAGE_STATEMENT, denominator, shared_files: audit.sharedFiles, not_scanned: audit.notScanned,
    contract_checks: audit.checks,
    totals: {
      ratcheted_line: RATCHETED_LINE,
      confirmed_drift: { exact: exact.length, exact_ambiguous: ambiguous.length, total: exact.length + ambiguous.length },
      near_for_review: near.length, gaps: gaps.length, unclassified: unclassified.length,
      open_exceptions: { total: held.length, by_id: exceptions }, no_recorded_decision: noRecord.length,
      reported_only: {
        preview_strings_D6: preview.length, dataviz_A1: { total: dataviz.length, exact: count(dataviz, (r) => r.outcome === 'exact'), gap: count(dataviz, (r) => r.outcome === 'gap') },
        dark_only: count(c, (r) => r.kind === 'dark-only'), allow_listed_A3: count(c, (r) => r.kind === 'allow-listed'),
        bridge_literals_open: count(c, (r) => r.kind === 'open'), inventory_corrections_not_colours: count(c, (r) => r.kind === 'inventory-correction'),
        legacy_references_D9: audit.legacyReads,
        fallbacks: audit.fallbacks,
      },
      colour_occurrences: c.length,
    },
    files,
    gaps_first: group(gaps, false),
    near_for_review: group(near, true),
    confirmed_drift: { exact: group(exact, true), exact_ambiguous: group(ambiguous, true) },
    needs_a_person: {
      unclassified: group(unclassified, false),
      open_exceptions: Object.keys(exceptions).sort().map((id) => ({ id, groups: group(held.filter((r) => (r.exception ?? 'unlabelled') === id), false) })),
      no_recorded_decision: group(noRecord, false),
    },
    spacing: {
      note: 'Reported, not ratcheted (Aleem, OQ7). No new spacing token is proposed.',
      total: audit.spacing.length,
      exact: audit.spacing.filter((s) => s.outcome === 'exact').length,
      allow_listed_zero_A6: audit.spacing.filter((s) => s.outcome === 'allow-listed').length,
      gaps: audit.spacing.filter((s) => s.outcome === 'gap').length,
      by_value: spacingByValue(audit.spacing),
    },
    per_file: [...perFile.entries()].sort((a, b) => b[1].confirmed - a[1].confirmed || (a[0] < b[0] ? -1 : 1)).map(([f, v]) => ({ file: f, ...v })),
    ratchet_baseline: ratchet,
    reconciliation: audit.reconciliation,
    suggested_changes: {
      note: 'Exact colour matches in admin-only files. Never applied, committed or pushed by this tool; Aleem approves, a person edits.',
      changes: exact.filter((r) => r.tag === 'admin-only').map((r) => ({ file: r.file, line: r.line, raw: r.raw, token: `var(${r.candidates[0]})` })),
    },
    judgment: JUDGMENT,
  };
}
