/**
 * buildDesignTokenDriftLedger: turn Mihret's L1 inventory into the tool's recorded-decisions file
 * (CC-20261218-cd73). Run once per accepted baseline; deterministic, so re-running gives the same file.
 *
 *   npx ts-node src/scripts/buildDesignTokenDriftLedger.ts <platform checkout at 48fb4906> <L1-inventory-48fb4906.csv> <out.json> <source note>
 *
 * Reads, never writes, the checkout. Each CSV row is matched to the occurrence the engine finds at the
 * same file, line and value; the line's text gives the fingerprint the decision is keyed on. It FAILS
 * (exit 1, nothing written) if any CSV row matches no occurrence, so a decision can never be dropped
 * silently. The nine `color="blue|green|yellow"` MetricTile values Mihret removed in L1 step 32 are
 * kept as `inventory-correction`, because the engine finds them and must be told they are not colours.
 */
import { readFileSync, writeFileSync } from 'fs';
import { directorySource } from '../services/agentDomain/scaffold/design_token_drift_scan/engine/repoRead';
import { buildFileSet } from '../services/agentDomain/scaffold/design_token_drift_scan/engine/fileSet';
import { scanFile } from '../services/agentDomain/scaffold/design_token_drift_scan/engine/literalScan';
import { lineKeys } from '../services/agentDomain/scaffold/design_token_drift_scan/engine/fingerprint';
import { BASELINE_COMMIT } from '../services/agentDomain/scaffold/design_token_drift_scan/rules/signedRules';

const KINDS = ['colour', 'unresolved', 'D6 preview', 'allow-listed', 'dataviz', 'dark-only', 'open', 'inventory-correction'];
/** L1 step 32: verified enum values of MetricTile (MetricTile.tsx:8), removed from the colour inventory. */
const CORRECTIONS: ReadonlyArray<[string, number]> = [
  ['frontend/src/pages/admin/orchestration/AnalyticsTab.tsx', 202], ['frontend/src/pages/admin/orchestration/AnalyticsTab.tsx', 211],
  ['frontend/src/pages/admin/orchestration/AnalyticsTab.tsx', 219], ['frontend/src/pages/admin/orchestration/AnalyticsTab.tsx', 227],
  ['frontend/src/pages/admin/orchestration/HealthDashboardTab.tsx', 186], ['frontend/src/pages/admin/orchestration/HealthDashboardTab.tsx', 195],
  ['frontend/src/pages/admin/orchestration/HealthDashboardTab.tsx', 260], ['frontend/src/pages/admin/orchestration/HealthDashboardTab.tsx', 261],
  ['frontend/src/pages/admin/orchestration/HealthDashboardTab.tsx', 262],
];

export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [], cur = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else quoted = false; } else cur += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.length > 1);
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

function main(): void {
  const [checkout, csvPath, outPath, sourceNote] = process.argv.slice(2);
  if (!checkout || !csvPath || !outPath) { console.error('usage: <checkout> <csv> <out.json> [source note]'); process.exit(2); }
  const tree = directorySource(checkout, BASELINE_COMMIT);
  const occurrences = new Map<string, Array<{ nth: number; lineKey: string }>>();
  for (const { path } of buildFileSet(tree).files) {
    const text = tree.readText(path) ?? '';
    const keys = lineKeys(text.split(/\r?\n/));
    for (const c of scanFile(path, text).colours) {
      const k = `${c.file}|${c.line}|${c.value}`;
      occurrences.set(k, [...(occurrences.get(k) ?? []), { nth: c.nth, lineKey: keys[c.line - 1] }]);
    }
  }
  const files: string[] = [], values: string[] = [];
  const idx = (list: string[], v: string): number => { let i = list.indexOf(v); if (i < 0) { list.push(v); i = list.length - 1; } return i; };
  const rows: Array<[number, number, string, number, number, string, number, string, string, string]> = [];
  const used = new Map<string, number>();
  const unmatched: string[] = [];
  const take = (file: string, line: number, value: string): { nth: number; lineKey: string } | null => {
    const k = `${file}|${line}|${value}`;
    const n = used.get(k) ?? 0;
    const occ = (occurrences.get(k) ?? [])[n];
    if (!occ) return null;
    used.set(k, n + 1);
    return occ;
  };
  for (const r of parseCsv(readFileSync(csvPath, 'utf8'))) {
    const occ = take(r.file, Number(r.line), r.value);
    if (!occ) { unmatched.push(`${r.id} ${r.file}:${r.line} ${r.value}`); continue; }
    const kind = KINDS.indexOf(r.line_kind === 'open' ? 'open' : r.line_kind);
    if (kind < 0) { unmatched.push(`${r.id} unknown line_kind ${r.line_kind}`); continue; }
    rows.push([idx(files, r.file), Number(r.line), occ.lineKey, idx(values, r.value), occ.nth, r.role, kind, r.ex, r.id, r.outcome]);
  }
  for (const [file, line] of CORRECTIONS) {
    const k = [...occurrences.keys()].find((key) => key.startsWith(`${file}|${line}|`));
    const occ = k ? take(file, line, k.split('|')[2]) : null;
    if (!k || !occ) { unmatched.push(`correction ${file}:${line}`); continue; }
    rows.push([idx(files, file), line, occ.lineKey, idx(values, k.split('|')[2]), occ.nth, '', KINDS.indexOf('inventory-correction'), '', 'J12', 'removed (L1 step 32)']);
  }
  if (unmatched.length) { console.error(`FAILED: ${unmatched.length} decisions match no occurrence:\n${unmatched.slice(0, 20).join('\n')}`); process.exit(1); }
  const ledger = {
    id: 'L1-48fb4906', commit: BASELINE_COMMIT, decided_by: 'Mihret Netsereab', decided_on: '2026-12-12',
    accepted: 'Baseline accepted by Mohammed Abdul Aleem on 2026-12-15; near taken out of confirmed drift by Ali Muwwakkil on 2026-12-15',
    source: sourceNote || csvPath, kinds: KINDS, files, values, rows,
  };
  writeFileSync(outPath, `${JSON.stringify(ledger)}\n`);
  console.log(JSON.stringify({ event: 'ledger_built', rows: rows.length, files: files.length, values: values.length }));
}

if (require.main === module) main();
