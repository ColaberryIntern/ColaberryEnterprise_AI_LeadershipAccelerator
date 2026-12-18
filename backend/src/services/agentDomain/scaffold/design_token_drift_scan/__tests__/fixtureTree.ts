/**
 * A tiny frontend whose token contract meets the signed baseline (101 / 210 / 5 / 43 :root
 * declarations, the index.tsx load order, global.css importing tokens.css), so a scan runs to the
 * end on it. Everything is in memory: no checkout, no network. Not a test file (jest collects only
 * *.test.ts), just the tree the tests share.
 */
import type { SourceTree } from '../engine/repoRead';
import { scanFile } from '../engine/literalScan';
import { lineKeys, type LedgerFile } from '../engine/decisions';

export const COMMIT = '1111111111111111111111111111111111111111';

const pad = (prefix: string, n: number): string => Array.from({ length: n }, (_, i) => `  --${prefix}-${i + 1}: 1;`).join('\n');

export const FILES: Record<string, string> = {
  'frontend/src/index.tsx': [
    "import './styles/global.css';",
    "import './colaberry/styles.css';",
    "import './styles/colaberry-platform-tokens.css';",
    "import './styles/brand-bridge.css';",
    "import Shared from './components/Shared';",
    "import AdminRoutes from './routes/adminRoutes';",
  ].join('\n'),
  'frontend/src/colaberry/styles.css': '',
  'frontend/src/styles/tokens.css': `:root {\n  --color-primary: #1a73e8;\n${pad('legacy-pad', 100)}\n}\n`,
  'frontend/src/colaberry/tokens/colors.css': [
    ':root {',
    '  --text-primary: #111111;',
    '  --surface-raised: #ffffff;',
    '  --surface-card: #ffffff;',
    '  --surface-sunken: #f1f1f0;',
    '  --chart-1: #ff0000;',
    '}',
    '[data-theme="dark"] { --text-primary: #eeeeee; }',
  ].join('\n'),
  'frontend/src/colaberry/tokens/spacing.css': ':root {\n  --space-2: 8px;\n  --space-4: 1rem;\n}\n',
  // 210 DS declarations in all: 5 colours + 2 spacing + 203 here.
  'frontend/src/colaberry/tokens/fonts.css': `:root {\n${pad('ds-pad', 203)}\n}\n`,
  'frontend/src/colaberry/tokens/typography.css': '',
  'frontend/src/colaberry/tokens/base.css': '',
  'frontend/src/styles/colaberry-platform-tokens.css': `:root {\n${pad('pf', 5)}\n}\n`,
  // Lines 1-18 are outside the contract; the :root block opens on line 19.
  'frontend/src/styles/brand-bridge.css': `${Array.from({ length: 18 }, (_, i) => `/* bridge header ${i + 1} */`).join('\n')}\n:root {\n${pad('br', 43)}\n}\n`,
  'frontend/src/styles/global.css': [
    "@import './tokens.css';",
    '.box { padding: 16px 13px; color: var(--color-primary); }',
    '.edge { border-color: var(--text-primary, #111111); }',
  ].join('\n'),
  'frontend/src/styles/responsive.css': '',
  'frontend/src/styles/admin-shell.css': '',
  'frontend/src/components/ScrollToTop.tsx': 'export {};',
  'frontend/src/components/ui/RouteLoading.tsx': 'export {};',
  'frontend/src/utils/analytics.ts': 'export {};',
  'frontend/src/components/Shared.tsx': "export const s = { color: '#111111' };",
  'frontend/src/routes/adminRoutes.tsx': "import AdminPage from '../pages/AdminPage';\nexport default AdminPage;",
  'frontend/src/pages/AdminPage.tsx': [
    "import Shared from '../components/Shared';",
    "import Child from './Child';",
    "const a = { color: '#111111' };",
    "const b = { background: '#ffffff' };",
    "const c = { background: '#F2F2F1' };",
    "const d = { color: '#123456' };",
    "const e = { borderColor: '#abcdef' };",
    "const f = { padding: 16, margin: '13px' };",
  ].join('\n'),
  // Two identical lines that were decided differently: the ledger must keep both decisions.
  'frontend/src/pages/Child.tsx': [
    "export const chart = {",
    "  critical: '#e53e3e',",
    "};",
    "export const badge = {",
    "  critical: '#e53e3e',",
    "};",
  ].join('\n'),
};

export function memoryTree(files: Record<string, string> = FILES, commit = COMMIT): SourceTree {
  return {
    commit,
    readText: (p) => (Object.prototype.hasOwnProperty.call(files, p) ? files[p] : null),
    isFile: (p) => Object.prototype.hasOwnProperty.call(files, p),
  };
}

export interface FixtureDecision { readonly kind: string; readonly roles?: string; readonly exception?: string }

/** A ledger for the fixture, keyed exactly as the builder keys the real one. `decide` maps "file:line" to a decision. */
export function fixtureLedger(decide: Record<string, FixtureDecision>, files: Record<string, string> = FILES): LedgerFile {
  const kinds = ['colour', 'unresolved', 'D6 preview', 'allow-listed', 'dataviz', 'dark-only', 'open', 'inventory-correction'];
  const fileList: string[] = []; const values: string[] = [];
  const idx = (list: string[], v: string): number => { let i = list.indexOf(v); if (i < 0) { list.push(v); i = list.length - 1; } return i; };
  const rows: Array<[number, number, string, number, number, string, number, string, string, string]> = [];
  for (const [path, text] of Object.entries(files)) {
    const keys = lineKeys(text.split(/\r?\n/));
    for (const c of scanFile(path, text).colours) {
      const d = decide[`${path}:${c.line}`];
      if (!d) continue;
      rows.push([idx(fileList, path), c.line, keys[c.line - 1], idx(values, c.value), c.nth, d.roles ?? '', kinds.indexOf(d.kind), d.exception ?? '', `T${rows.length + 1}`, '']);
    }
  }
  return { id: 'TEST', commit: COMMIT, decided_by: 'test', decided_on: '2026-12-18', accepted: 'test', source: 'fixture', kinds, files: fileList, values, rows };
}

export const ADMIN = 'frontend/src/pages/AdminPage.tsx';
export const CHILD = 'frontend/src/pages/Child.tsx';
export const SHARED = 'frontend/src/components/Shared.tsx';

/** The decisions a person recorded for the fixture. AdminPage line 7 (#abcdef) is deliberately left without one. */
export const FIXTURE_DECISIONS: Record<string, FixtureDecision> = {
  [`${ADMIN}:3`]: { kind: 'colour', roles: 'text' },
  [`${ADMIN}:4`]: { kind: 'colour', roles: 'background' },
  [`${ADMIN}:5`]: { kind: 'colour', roles: 'background' },
  [`${ADMIN}:6`]: { kind: 'colour', roles: 'text' },
  [`${CHILD}:2`]: { kind: 'dataviz', roles: 'chart' },
  [`${CHILD}:5`]: { kind: 'unresolved', roles: 'background', exception: 'EX-2' },
  [`${SHARED}:1`]: { kind: 'colour', roles: 'text' },
};
