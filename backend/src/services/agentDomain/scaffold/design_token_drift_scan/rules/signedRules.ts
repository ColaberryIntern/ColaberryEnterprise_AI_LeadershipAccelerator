/**
 * design_token_drift_scan: the signed rules, as constants (CC-20261218-cd73).
 *
 * Every constant here is a rule someone signed. The source is Mihret Netsereab's R0 audit definition
 * (`docs/definitions/design_token_drift_audit.R0.md` in MihretColaberry1/ColaberryInternship, signed
 * by Mohammed Abdul Aleem on 2026-11-13, decisions 2026-11-17), plus two rulings of 2026-12-15:
 * Aleem's, which replaces the three-layer baseline in R0 section 7.1 with the four layers measured at
 * platform commit 48fb4906, and Ali's, which takes near matches out of confirmed drift.
 *
 * Changing a value here changes what the tool reports. Do it only with a new signed decision, and
 * cite it next to the value.
 */

/** The commit Aleem accepted as the baseline on 2026-12-15, and the one Mihret audited by hand. */
export const BASELINE_COMMIT = '48fb4906af0a737bcaa9101ce4d411645f5adaa7';

/** D1: the admin import closure starts here, plus the three app-shell files Aleem added on 2026-11-17. */
export const SCOPE_ENTRY = 'frontend/src/routes/adminRoutes.tsx';
export const SCOPE_SHELL_FILES: readonly string[] = [
  'frontend/src/components/ScrollToTop.tsx',
  'frontend/src/components/ui/RouteLoading.tsx',
  'frontend/src/utils/analytics.ts',
];
/** Global stylesheets index.tsx loads on every page (L1 step 5). Tagged shared. */
export const SCOPE_GLOBAL_STYLESHEETS: readonly string[] = [
  'frontend/src/styles/global.css',
  'frontend/src/styles/responsive.css',
  'frontend/src/styles/admin-shell.css',
  'frontend/src/styles/brand-bridge.css',
];
/** A file also reachable from here, with adminRoutes.tsx blocked, is tagged shared (D1). */
export const APP_ENTRY = 'frontend/src/index.tsx';
/** R0 section 2.2: only these extensions are scanned. */
export const SCANNED_EXTENSIONS: readonly string[] = ['.ts', '.tsx', '.css'];
/** R0 section 2.2 and D8: never scanned (upstream-owned, or not product paint). */
export const EXCLUDED_PATH = /(^|\/)(__tests__|__fixtures__|__mocks__|fixtures|mocks)\/|\.(test|spec)\.[tj]sx?$|^frontend\/src\/colaberry\//;

/** The token contract, in load order (R0 section 1.1, as replaced by Aleem's 2026-12-15 ruling). */
export interface ContractLayer {
  readonly layer: 'legacy' | 'ds' | 'platform' | 'bridge';
  readonly files: readonly string[];
  /** Only these lines of the file are contract (the bridge's :root block). */
  readonly lines?: { readonly from: number; readonly to: number };
}
export const CONTRACT_LAYERS: readonly ContractLayer[] = [
  { layer: 'legacy', files: ['frontend/src/styles/tokens.css'] },
  {
    layer: 'ds',
    files: [
      'frontend/src/colaberry/tokens/fonts.css',
      'frontend/src/colaberry/tokens/colors.css',
      'frontend/src/colaberry/tokens/typography.css',
      'frontend/src/colaberry/tokens/spacing.css',
      'frontend/src/colaberry/tokens/base.css',
    ],
  },
  { layer: 'platform', files: ['frontend/src/styles/colaberry-platform-tokens.css'] },
  { layer: 'bridge', files: ['frontend/src/styles/brand-bridge.css'], lines: { from: 19, to: 84 } },
];
/** Per-layer :root declaration counts in the accepted baseline. A different count stops the scan (R0 7.1). */
export const BASELINE_LAYER_COUNTS: Readonly<Record<ContractLayer['layer'], number>> = { legacy: 101, ds: 210, platform: 5, bridge: 43 };
/** Load order of the contract stylesheets in index.tsx. A reordered cascade stops the scan (R0 7.1). */
export const BASELINE_LOAD_ORDER: readonly string[] = [
  './styles/global.css',
  './colaberry/styles.css',
  './styles/colaberry-platform-tokens.css',
  './styles/brand-bridge.css',
];

/** R0 section 3.1: rem converts to px at the browser default, because no root font size is declared. */
export const ROOT_FONT_SIZE_PX = 16;
/** D4: a colour is near a token when CIEDE2000 is at or under 2.0 and alpha is equal. */
export const NEAR_THRESHOLD_DE2000 = 2.0;

/** D3: the semantic family for each property role, by name prefix in any layer (L1 step 7). */
export const ROLE_FAMILY: Readonly<Record<string, (name: string) => boolean>> = {
  text: (n) => /^--text-/.test(n),
  background: (n) => /^--surface-/.test(n) || /^--status-[\w-]*-bg$/.test(n) || /^--action-/.test(n),
  border: (n) => /^--border-/.test(n),
};
/** A1: chart literals are matched against the DS chart palette only. */
export const CHART_TOKEN = (name: string): boolean => /^--(chart-\d+|seq-\d+|div-[\w-]+)$/.test(name);
/** D3 for spacing: the DS --space-N name. */
export const SPACING_TOKEN = (name: string): boolean => /^--space-\d+$/.test(name);

/** A5: neutral keywords are never colour values. */
export const NEUTRAL_KEYWORDS: readonly string[] = ['transparent', 'currentColor', 'inherit', 'initial', 'unset'];

/** Named colours the L1 inventory recognised (only in a colour position; see literalScan.ts). */
export const NAMED_COLOURS: Readonly<Record<string, string>> = {
  white: '#FFFFFF', black: '#000000', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00',
  orange: '#FFA500', purple: '#800080', gray: '#808080', grey: '#808080',
};

/** The one line that is ratcheted (R0 section 6.3, with Ali's 2026-12-15 ruling taking near out). */
export const RATCHETED_LINE = 'confirmed colour drift = exact + exact-ambiguous';
export const COVERAGE_STATEMENT = 'Light theme only. Dark theme: not classified in this pass.';
