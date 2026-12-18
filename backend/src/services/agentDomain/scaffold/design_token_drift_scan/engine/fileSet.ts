/**
 * design_token_drift_scan: the signed file set, D1 (CC-20261218-cd73).
 *
 * Pure over a SourceTree. The in-scope files are the import closure of routes/adminRoutes.tsx plus
 * the three app-shell files (Aleem, 2026-11-17), plus the global stylesheets index.tsx loads on every
 * page. A file is `shared` when it is also reachable from index.tsx with adminRoutes.tsx blocked, or
 * is a shell file or a global stylesheet; otherwise `admin-only`. Tests, fixtures, mocks and the
 * vendored frontend/src/colaberry/ are never scanned (R0 2.2, D8).
 *
 * Imports are read with the TypeScript pre-processor (static, dynamic `import()` and `require`), and
 * CSS `@import`. Only relative specifiers are followed; packages are not platform code.
 *
 * Measured at the baseline commit 48fb4906: 1,423 files (1,159 admin-only, 264 shared), 0 unresolved,
 * the same as Mihret's L1 step 5.
 */
import type { SourceTree } from './repoRead';
import {
  APP_ENTRY, EXCLUDED_PATH, SCANNED_EXTENSIONS, SCOPE_ENTRY, SCOPE_GLOBAL_STYLESHEETS, SCOPE_SHELL_FILES,
} from '../rules/signedRules';
import { loadTypeScript } from './typescriptLoader';

export type ScopeTag = 'admin-only' | 'shared';
export interface FileSet {
  /** Every scanned file and its tag, sorted by path. */
  readonly files: ReadonlyArray<{ readonly path: string; readonly tag: ScopeTag }>;
  /** Relative imports that did not resolve to a file, as `from -> specifier`. */
  readonly unresolved: readonly string[];
  /** Reached but not scanned because of its extension (e.g. a .json). */
  readonly skipped: readonly string[];
  /** Start files that do not exist at this commit. A missing entry means the scope cannot be built. */
  readonly missingStarts: readonly string[];
}

const RESOLVE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.css', '.json'];

const dirname = (p: string): string => p.slice(0, p.lastIndexOf('/'));
function joinPath(base: string, spec: string): string {
  const out: string[] = [];
  for (const part of `${base}/${spec}`.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return out.join('/');
}

/** A relative specifier to the file it names, or null when nothing matches. */
export function resolveImport(tree: SourceTree, from: string, spec: string): string | null {
  const base = joinPath(dirname(from), spec);
  const candidates = [base, ...RESOLVE_EXTENSIONS.map((e) => base + e), ...RESOLVE_EXTENSIONS.map((e) => `${base}/index${e}`)];
  return candidates.find((c) => tree.isFile(c)) ?? null;
}

/** The relative specifiers one file imports. */
export function importsOf(repoPath: string, text: string): string[] {
  if (repoPath.endsWith('.css')) return [...text.matchAll(/@import\s+(?:url\()?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  if (repoPath.endsWith('.json')) return [];
  return loadTypeScript().preProcessFile(text, true, true).importedFiles.map((f) => f.fileName);
}

function closure(tree: SourceTree, starts: readonly string[], blocked: ReadonlySet<string>): { seen: Set<string>; unresolved: string[] } {
  const seen = new Set<string>();
  const unresolved: string[] = [];
  const queue = [...starts];
  while (queue.length) {
    const file = queue.shift() as string;
    if (seen.has(file) || blocked.has(file)) continue;
    const text = tree.readText(file);
    if (text === null) continue;
    seen.add(file);
    for (const spec of importsOf(file, text)) {
      if (!spec.startsWith('.')) continue;
      const target = resolveImport(tree, file, spec);
      if (target === null) unresolved.push(`${file} -> ${spec}`);
      else if (!seen.has(target)) queue.push(target);
    }
  }
  return { seen, unresolved };
}

const scanned = (p: string): boolean => SCANNED_EXTENSIONS.some((e) => p.endsWith(e)) && !EXCLUDED_PATH.test(p);

/** Build the signed file set at the tree's commit. */
export function buildFileSet(tree: SourceTree): FileSet {
  const starts = [SCOPE_ENTRY, ...SCOPE_SHELL_FILES];
  const missingStarts = [...starts, ...SCOPE_GLOBAL_STYLESHEETS, APP_ENTRY].filter((p) => !tree.isFile(p));
  const admin = closure(tree, starts, new Set());
  const fromApp = closure(tree, [APP_ENTRY], new Set([SCOPE_ENTRY]));
  const alwaysShared = new Set<string>([...SCOPE_SHELL_FILES, ...SCOPE_GLOBAL_STYLESHEETS]);
  const reached = new Set<string>([...admin.seen, ...SCOPE_GLOBAL_STYLESHEETS.filter((p) => tree.isFile(p))]);
  const files: Array<{ path: string; tag: ScopeTag }> = [];
  const skipped: string[] = [];
  for (const p of reached) {
    if (EXCLUDED_PATH.test(p)) continue;
    if (!scanned(p)) { skipped.push(p); continue; }
    files.push({ path: p, tag: fromApp.seen.has(p) || alwaysShared.has(p) ? 'shared' : 'admin-only' });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, unresolved: admin.unresolved.sort(), skipped: skipped.sort(), missingStarts };
}
