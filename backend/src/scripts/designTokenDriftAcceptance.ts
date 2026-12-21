/**
 * designTokenDriftAcceptance: the first acceptance test for design_token_drift_scan (CC-20261218-cd73).
 *
 *   npx ts-node src/scripts/designTokenDriftAcceptance.ts <checkout at 48fb4906> <L1-inventory-48fb4906.csv> <spacing-reading-01.md> <out dir>
 *
 * The bar is Mihret's (request a3d013b3, "judged threshold"): at commit 48fb4906, over the same 1,423
 * files, compare BOTH categories with her manual audit: all 3,874 colour occurrences by file and line,
 * and all 3,342 spacing occurrences by count for each of the 72 spacing values. It passes only if
 * every difference is explained, and is not complete if either category is missing.
 *
 * Read-only: it reads a local checkout and two of Mihret's files, and writes a JSON and a Markdown
 * comparison into <out dir>. Nothing is fetched, nothing in the platform is touched.
 *
 * How differences are explained: each one is put in a named class with its reason. A difference in no
 * class is UNEXPLAINED, and any unexplained difference fails the run (exit 1).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { directorySource } from '../services/agentDomain/scaffold/design_token_drift_scan/engine/repoRead';
import { runAudit, type ColourFinding } from '../services/agentDomain/scaffold/design_token_drift_scan/engine/runAudit';
import { DecisionIndex, KNOWN_LEDGERS } from '../services/agentDomain/scaffold/design_token_drift_scan/engine/decisions';
import { renderReport } from '../services/agentDomain/scaffold/design_token_drift_scan/engine/reportRenderer';
import { BASELINE_COMMIT } from '../services/agentDomain/scaffold/design_token_drift_scan/rules/signedRules';
import { parseCsv } from './buildDesignTokenDriftLedger';

interface Difference { readonly class: string; readonly explained: boolean; readonly reason: string; readonly where: string; readonly mihret: string; readonly tool: string }

/** Classes of difference that have a recorded reason. Anything else is unexplained. */
const EXPLANATIONS: Record<string, string> = {
  inventory_correction: 'Mihret removed these 9 MetricTile enum values from the colour inventory in L1 step 32 (decision J12). The tool still finds them and reports them as "not colours", so they are counted nowhere.',
  computed_value_recorded_as_gap: 'A computed value (a template with ${...}) has no fixed colour. R0 3.2 and Mihret\'s own condition of 2026-12-12 ("computed hsl() unclassified") make it unclassified; the L1 record lists these two as gap. For Mihret and Aleem to confirm which reading stands.',
};

function compareColour(rows: Array<Record<string, string>>, findings: readonly ColourFinding[]): Difference[] {
  const diffs: Difference[] = [];
  const pool = new Map<string, ColourFinding[]>();
  for (const f of findings) { const k = `${f.file}|${f.line}|${f.value}`; pool.set(k, [...(pool.get(k) ?? []), f]); }
  for (const r of rows) {
    const k = `${r.file}|${r.line}|${r.value}`;
    const list = pool.get(k) ?? [];
    const f = list.shift();
    const where = `${r.file}:${r.line} ${r.value} (${r.id})`;
    if (!f) { diffs.push({ class: 'missing', explained: false, reason: 'the tool did not find this occurrence', where, mihret: r.line_kind, tool: '-' }); continue; }
    if (f.tag !== r.tag) diffs.push({ class: 'tag', explained: false, reason: 'admin-only/shared tag differs', where, mihret: r.tag, tool: f.tag });
    if (f.kind !== r.line_kind) diffs.push({ class: 'kind', explained: false, reason: 'reporting line differs', where, mihret: r.line_kind, tool: f.kind });
    const classified = ['colour', 'D6 preview', 'dataviz'].includes(r.line_kind);
    if (classified && f.outcome !== r.outcome) {
      const computed = /\$\{/.test(r.value) && r.outcome === 'gap' && f.outcome === 'unclassified';
      diffs.push({
        class: computed ? 'computed_value_recorded_as_gap' : 'outcome', explained: computed,
        reason: computed ? EXPLANATIONS.computed_value_recorded_as_gap : 'outcome differs', where, mihret: r.outcome, tool: String(f.outcome),
      });
    }
  }
  for (const [, rest] of pool) {
    for (const f of rest) {
      const correction = f.kind === 'inventory-correction';
      diffs.push({ class: correction ? 'inventory_correction' : 'extra', explained: correction, reason: correction ? EXPLANATIONS.inventory_correction : 'the tool found an occurrence L1 does not list', where: `${f.file}:${f.line} ${f.value}`, mihret: 'not in inventory', tool: f.kind });
    }
  }
  return diffs;
}

function compareSpacing(md: string, byValue: Array<{ px: number; count: number; shared: number }>): Difference[] {
  const want = new Map<number, { id: string; count: number; shared: number }>();
  for (const line of md.split('\n')) {
    const m = line.match(/^\| (S\d+) \| (-?[\d.]+)px \| [^|]* \| (\d+) \| (\d+) \|/);
    if (m) want.set(Number(m[2]), { id: m[1], count: Number(m[3]), shared: Number(m[4]) });
  }
  const got = new Map(byValue.map((v) => [v.px, v]));
  const diffs: Difference[] = [];
  for (const px of new Set([...want.keys(), ...got.keys()])) {
    const w = want.get(px), g = got.get(px);
    if (!w || !g || w.count !== g.count) diffs.push({ class: 'spacing_count', explained: false, reason: 'count differs', where: `${px}px ${w?.id ?? ''}`, mihret: String(w?.count ?? 0), tool: String(g?.count ?? 0) });
    else if (w.shared !== g.shared) diffs.push({ class: 'spacing_shared', explained: false, reason: 'shared count differs', where: `${px}px ${w.id}`, mihret: String(w.shared), tool: String(g.shared) });
  }
  return diffs;
}

function main(): void {
  const [checkout, csvPath, spacingPath, outDir] = process.argv.slice(2);
  if (!checkout || !csvPath || !spacingPath || !outDir) { console.error('usage: <checkout> <csv> <spacing.md> <out dir>'); process.exit(2); }
  const started = Date.now();
  const audit = runAudit(directorySource(checkout, BASELINE_COMMIT), { kind: 'whole' }, new DecisionIndex(KNOWN_LEDGERS['L1-48fb4906']));
  if (audit.status === 'stopped') { console.error(`STOPPED: ${audit.reason}`); process.exit(1); }
  const report = renderReport(audit, new Date()) as { totals: Record<string, unknown>; spacing: { by_value: Array<{ px: number; count: number; shared: number }> } };
  const rows = parseCsv(readFileSync(csvPath, 'utf8'));
  const colour = compareColour(rows, audit.colours);
  const spacing = compareSpacing(readFileSync(spacingPath, 'utf8'), report.spacing.by_value);
  const all = [...colour, ...spacing];
  const unexplained = all.filter((d) => !d.explained);
  const result = {
    commit: BASELINE_COMMIT, elapsed_ms: Date.now() - started,
    files: { in_scope: audit.filesInScope, scanned: audit.filesScanned, shared: audit.sharedFiles, not_scanned: audit.notScanned },
    colour: { mihret_rows: rows.length, tool_occurrences: audit.colours.length, differences: colour.length, unexplained: colour.filter((d) => !d.explained).length },
    spacing: { mihret_values: 72, tool_values: report.spacing.by_value.length, tool_occurrences: audit.spacing.length, differences: spacing.length, unexplained: spacing.filter((d) => !d.explained).length },
    totals: report.totals,
    verdict: unexplained.length === 0 && rows.length > 0 && audit.spacing.length > 0 ? 'PASS: every difference is explained' : `FAIL: ${unexplained.length} unexplained differences`,
    differences: all,
  };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, 'acceptance-48fb4906.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ event: 'acceptance_done', verdict: result.verdict, colour: result.colour, spacing: result.spacing, elapsed_ms: result.elapsed_ms }));
  process.exit(unexplained.length === 0 ? 0 : 1);
}

if (require.main === module) main();
