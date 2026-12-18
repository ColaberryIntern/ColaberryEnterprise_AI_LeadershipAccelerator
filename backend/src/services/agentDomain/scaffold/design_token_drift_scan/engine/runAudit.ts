/**
 * design_token_drift_scan: one audit over one commit (CC-20261218-cd73).
 *
 * Pure over a SourceTree: no network, no database, no clock except the one passed in. Runs the four
 * operations in order (repo_read has already produced the tree): css_token_parser, then the file set
 * and typescript_ast_scan, then classification with the recorded decisions, and hands the findings to
 * report_renderer. If R0 7.1's checks fail it STOPS: no inventory, no count, never "clean".
 */
import type { SourceTree } from './repoRead';
import { legacyOnlyNames, readContract, reconciliationList, type ContractCheck, type ReconciliationItem } from './cssTokenParser';
import { buildFileSet, importsOf, resolveImport, type ScopeTag } from './fileSet';
import { scanFile } from './literalScan';
import { ColourIndex, classifySpacing, spacingScale, type ColourOutcome, type SpacingOutcome } from './classify';
import { parseColour, sameColour } from './colourMath';
import type { DecisionIndex, DecisionKind } from './decisions';
import { lineKeys } from './fingerprint';

export type Scope = { readonly kind: 'whole' } | { readonly kind: 'page' | 'component'; readonly path: string };
export type FindingKind = DecisionKind | 'no-record';

export interface ColourFinding {
  readonly file: string; readonly line: number; readonly raw: string; readonly value: string; readonly tag: ScopeTag;
  readonly kind: FindingKind; readonly roles: readonly string[];
  /** Computed for colour, D6 preview and dataviz; otherwise null (the decision holds it). */
  readonly outcome: ColourOutcome | null;
  readonly candidates: readonly string[]; readonly distance: number | null; readonly layer: string | null;
  readonly exception: string | null; readonly ref: string | null; readonly recordedOutcome: string | null;
}
export interface SpacingFinding { readonly file: string; readonly line: number; readonly raw: string; readonly px: number; readonly tag: ScopeTag; readonly outcome: SpacingOutcome; readonly token: string | null }
export interface FallbackSummary { readonly pairs: number; readonly occurrences: number; readonly equal: number; readonly stale: number; readonly notInContract: number }

export type AuditResult =
  | { readonly status: 'stopped'; readonly commit: string; readonly checks: ContractCheck[]; readonly reason: string }
  | {
    readonly status: 'complete' | 'incomplete';
    readonly commit: string; readonly scope: Scope; readonly ledgerId: string;
    readonly checks: ContractCheck[];
    readonly filesInScope: number; readonly filesScanned: number; readonly notScanned: string[];
    readonly sharedFiles: number;
    readonly colours: ColourFinding[]; readonly spacing: SpacingFinding[];
    readonly fallbacks: FallbackSummary; readonly reconciliation: ReconciliationItem[];
    /** D9: `names_declared` = legacy-only names in the contract (the L1 report's "93"); `names_read` = how many of them are read. */
    readonly legacyReads: { readonly reads: number; readonly names_declared: number; readonly names_read: number; readonly files: number };
  };

const CLASSIFIED_KINDS: ReadonlySet<FindingKind> = new Set(['colour', 'D6 preview', 'dataviz']);

/** The files a scope covers, or why it cannot be scanned. */
function scopedFiles(tree: SourceTree, all: ReadonlyArray<{ path: string; tag: ScopeTag }>, scope: Scope): Array<{ path: string; tag: ScopeTag }> | string {
  if (scope.kind === 'whole') return [...all];
  const byPath = new Map(all.map((f) => [f.path, f]));
  if (!byPath.has(scope.path)) return `${scope.path} is not inside the signed scope at this commit.`;
  if (scope.kind === 'component') return [byPath.get(scope.path) as { path: string; tag: ScopeTag }];
  const seen = new Set<string>();
  const queue = [scope.path];
  while (queue.length) {
    const p = queue.shift() as string;
    if (seen.has(p) || !byPath.has(p)) continue;
    seen.add(p);
    for (const spec of importsOf(p, tree.readText(p) ?? '')) {
      if (!spec.startsWith('.')) continue;
      const target = resolveImport(tree, p, spec);
      if (target) queue.push(target);
    }
  }
  return all.filter((f) => seen.has(f.path));
}

export function runAudit(tree: SourceTree, scope: Scope, decisions: DecisionIndex): AuditResult {
  const { contract, checks, stop } = readContract(tree);
  const fileSet = buildFileSet(tree);
  if (fileSet.missingStarts.length) checks.push({ check: 'scope entry files exist', expected: 'all present', found: `missing: ${fileSet.missingStarts.join(', ')}`, pass: false });
  if (stop || fileSet.missingStarts.length) {
    return { status: 'stopped', commit: tree.commit, checks, reason: 'R0 section 7.1: the token contract or the scope is not the one the signed definition describes, so nothing was counted.' };
  }
  const files = scopedFiles(tree, fileSet.files, scope);
  if (typeof files === 'string') return { status: 'stopped', commit: tree.commit, checks, reason: files };

  const colourIndex = new ColourIndex(contract);
  const scale = spacingScale(contract);
  const legacyOnly = legacyOnlyNames(contract);
  const colours: ColourFinding[] = [];
  const spacing: SpacingFinding[] = [];
  const notScanned: string[] = [];
  const fallbackPairs = new Map<string, { count: number; status: 'equal' | 'stale' | 'notInContract' }>();
  let legacyReads = 0; const legacyNames = new Set<string>(); const legacyFiles = new Set<string>();

  for (const { path, tag } of files) {
    const text = tree.readText(path);
    if (text === null) { notScanned.push(path); continue; }
    const keys = lineKeys(text.split(/\r?\n/));
    const scan = scanFile(path, text);
    for (const c of scan.colours) {
      const d = decisions.find(path, keys[c.line - 1] ?? '', c.value, c.nth);
      const kind: FindingKind = d ? d.kind : 'no-record';
      // A1 chart literals match the chart palette; elsewhere a `chart` tag rides along with a real role.
      const roles = kind === 'dataviz' ? ['chart'] : (d?.roles ?? []).filter((r) => r !== 'chart');
      const k = CLASSIFIED_KINDS.has(kind) ? colourIndex.classify(c.value, roles) : null;
      colours.push({
        file: path, line: c.line, raw: c.raw, value: c.value, tag, kind, roles: d ? d.roles : [],
        outcome: k ? k.outcome : null, candidates: k ? k.candidates : [], distance: k?.distance ?? null, layer: k?.layer ?? null,
        exception: d?.exception ?? null, ref: d?.ref ?? null, recordedOutcome: d?.recordedOutcome ?? null,
      });
    }
    for (const s of scan.spacing) spacing.push({ file: path, line: s.line, raw: s.raw, px: s.px, tag, ...classifySpacing(s.px, scale) });
    for (const f of scan.fallbacks) {
      const key = `${f.token}|${f.value}`;
      const token = contract.light.get(f.token);
      const fv = parseColour(f.value); const tv = token ? parseColour(token.effective) : null;
      const status = !token ? 'notInContract' : fv && tv && sameColour(fv, tv) ? 'equal' : 'stale';
      fallbackPairs.set(key, { count: (fallbackPairs.get(key)?.count ?? 0) + 1, status });
    }
    for (const [name, n] of scan.varReads) if (legacyOnly.has(name)) { legacyReads += n; legacyNames.add(name); legacyFiles.add(path); }
  }

  const sum = (s: 'equal' | 'stale' | 'notInContract'): number => [...fallbackPairs.values()].filter((p) => p.status === s).reduce((a, p) => a + p.count, 0);
  return {
    status: notScanned.length ? 'incomplete' : 'complete', commit: tree.commit, scope, ledgerId: decisions.ledger.id, checks,
    filesInScope: files.length, filesScanned: files.length - notScanned.length, notScanned,
    sharedFiles: files.filter((f) => f.tag === 'shared').length,
    colours, spacing, reconciliation: reconciliationList(contract),
    fallbacks: { pairs: fallbackPairs.size, occurrences: [...fallbackPairs.values()].reduce((a, p) => a + p.count, 0), equal: sum('equal'), stale: sum('stale'), notInContract: sum('notInContract') },
    legacyReads: { reads: legacyReads, names_declared: legacyOnly.size, names_read: legacyNames.size, files: legacyFiles.size },
  };
}
