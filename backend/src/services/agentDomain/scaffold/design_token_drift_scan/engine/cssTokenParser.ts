/**
 * design_token_drift_scan, operation 2 of 4: css_token_parser (CC-20261218-cd73).
 *
 * Works out every token's FINAL value through the four-layer cascade, in load order (legacy, the
 * vendored DS, the platform's own tokens, the bridge's :root block), following var() chains. The
 * token files are read, never scanned for drift (R0 2.2).
 *
 * It also runs R0 section 7.1's checks, which decide whether a scan may run at all:
 *   - every contract file exists                                     (stop if not)
 *   - per-layer :root declaration counts equal the accepted baseline (stop if not)
 *   - index.tsx loads the contract stylesheets in the baseline order (stop if not)
 *   - global.css imports tokens.css                                  (stop if not)
 *   - every var() inside the contract resolves                       (stop if not)
 *   - no root font size is declared                                  (stop if one is)
 * A stop means no inventory and no count: a scan over a changed contract would classify against the
 * wrong values. Measured at 48fb4906: 101 / 210 / 5 / 43, 330 names, 0 unresolved.
 */
import type { SourceTree } from './repoRead';
import { APP_ENTRY, BASELINE_LAYER_COUNTS, BASELINE_LOAD_ORDER, CONTRACT_LAYERS, type ContractLayer } from '../rules/signedRules';

export type LayerName = ContractLayer['layer'];
export interface TokenValue { readonly name: string; readonly effective: string; readonly layer: LayerName; readonly file: string; readonly line: number }
export interface Contract {
  /** Light theme (:root), final values. */
  readonly light: ReadonlyMap<string, TokenValue>;
  /** Dark theme: :root overlaid with [data-theme="dark"]. Only used to report, never to match. */
  readonly dark: ReadonlyMap<string, TokenValue>;
  readonly layerCounts: Readonly<Record<LayerName, number>>;
  /** Names each layer declares on :root, with their raw values, for the reconciliation list. */
  readonly byLayer: Readonly<Record<LayerName, ReadonlyMap<string, string>>>;
}
export interface ContractCheck { readonly check: string; readonly expected: string; readonly found: string; readonly pass: boolean }
export interface ReconciliationItem { readonly name: string; readonly authoredLayer: LayerName; readonly authoredValue: string; readonly dsValue: string; readonly winningLayer: LayerName }

interface Decl { name: string; value: string; line: number }
interface Block { selector: string; decls: Decl[] }

/** Every rule block with its custom-property declarations and their line numbers. Comments are blanked, lines kept. */
export function parseBlocks(text: string, lines?: { from: number; to: number }): Block[] {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const lineAt = (offset: number): number => clean.slice(0, offset).split('\n').length;
  const out: Block[] = [];
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const bodyStart = (m.index ?? 0) + m[0].indexOf('{') + 1;
    const decls: Decl[] = [];
    for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)) {
      const line = lineAt(bodyStart + (d.index ?? 0));
      if (lines && (line < lines.from || line > lines.to)) continue;
      decls.push({ name: d[1], value: d[2].trim(), line });
    }
    out.push({ selector: m[1].trim(), decls });
  }
  return out;
}

const isDarkSelector = (s: string): boolean => /\[data-theme=["']?dark["']?\]/.test(s);

function resolveAll(decls: Map<string, Decl & { layer: LayerName; file: string }>): { values: Map<string, TokenValue>; unresolved: Set<string> } {
  const memo = new Map<string, string | null>();
  const unresolved = new Set<string>();
  const effective = (name: string, stack: string[]): string | null => {
    if (memo.has(name)) return memo.get(name) as string | null;
    const d = decls.get(name);
    if (!d) { unresolved.add(name); return null; }
    if (stack.includes(name)) { unresolved.add(name); return null; }
    const value = d.value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (whole, ref: string, fallback?: string) => {
      const r = effective(ref, [...stack, name]);
      return r !== null ? r : fallback !== undefined ? fallback.trim() : whole;
    });
    memo.set(name, value);
    return value;
  };
  const values = new Map<string, TokenValue>();
  for (const [name, d] of decls) values.set(name, { name, effective: effective(name, []) ?? d.value, layer: d.layer, file: d.file, line: d.line });
  return { values, unresolved };
}

/** Read the contract at the tree's commit and run the section 7.1 checks. */
export function readContract(tree: SourceTree): { contract: Contract; checks: ContractCheck[]; stop: boolean } {
  const checks: ContractCheck[] = [];
  const lightDecls = new Map<string, Decl & { layer: LayerName; file: string }>();
  const darkDecls = new Map<string, Decl & { layer: LayerName; file: string }>();
  const counts = { legacy: 0, ds: 0, platform: 0, bridge: 0 } as Record<LayerName, number>;
  const byLayer = { legacy: new Map(), ds: new Map(), platform: new Map(), bridge: new Map() } as Record<LayerName, Map<string, string>>;
  const missing: string[] = [];
  for (const layer of CONTRACT_LAYERS) {
    for (const file of layer.files) {
      const text = tree.readText(file);
      if (text === null) { missing.push(file); continue; }
      for (const block of parseBlocks(text, layer.lines ? { ...layer.lines } : undefined)) {
        const root = block.selector === ':root';
        const dark = isDarkSelector(block.selector);
        for (const d of block.decls) {
          const entry = { ...d, layer: layer.layer, file };
          if (root) { counts[layer.layer] += 1; byLayer[layer.layer].set(d.name, d.value); lightDecls.set(d.name, entry); darkDecls.set(d.name, entry); }
          if (dark) darkDecls.set(d.name, entry);
        }
      }
    }
  }
  checks.push({ check: 'contract files exist', expected: 'all present', found: missing.length ? `missing: ${missing.join(', ')}` : 'all present', pass: missing.length === 0 });
  const countText = (c: Record<LayerName, number>): string => `${c.legacy} / ${c.ds} / ${c.platform} / ${c.bridge}`;
  checks.push({ check: 'per-layer :root counts (legacy / ds / platform / bridge)', expected: countText(BASELINE_LAYER_COUNTS), found: countText(counts), pass: countText(counts) === countText(BASELINE_LAYER_COUNTS) });

  const index = tree.readText(APP_ENTRY) ?? '';
  const order = [...index.matchAll(/import\s+['"](\.\/[^'"]+\.css)['"]/g)].map((m) => m[1]).filter((p) => BASELINE_LOAD_ORDER.includes(p));
  checks.push({ check: 'contract load order in index.tsx', expected: BASELINE_LOAD_ORDER.join(' > '), found: order.join(' > ') || 'none found', pass: order.join('|') === BASELINE_LOAD_ORDER.join('|') });
  const globalImportsTokens = /@import\s+['"]\.\/tokens\.css['"]/.test(tree.readText('frontend/src/styles/global.css') ?? '');
  checks.push({ check: 'global.css imports tokens.css', expected: 'yes', found: globalImportsTokens ? 'yes' : 'no', pass: globalImportsTokens });

  const light = resolveAll(lightDecls);
  const dark = resolveAll(darkDecls);
  checks.push({ check: 'every var() in the contract resolves', expected: '0 unresolved', found: light.unresolved.size ? `unresolved: ${[...light.unresolved].sort().join(', ')}` : '0 unresolved', pass: light.unresolved.size === 0 });
  const rootFont = /(?:^|[\s,}])(?:html|:root)\s*\{[^}]*font-size\s*:/i.test((tree.readText('frontend/src/styles/global.css') ?? '') + (tree.readText('frontend/public/index.html') ?? ''));
  checks.push({ check: 'no root font size declared (rem = 16 px)', expected: 'none declared', found: rootFont ? 'a root font-size is declared' : 'none declared', pass: !rootFont });

  return { contract: { light: light.values, dark: dark.values, layerCounts: counts, byLayer }, checks, stop: checks.some((c) => !c.pass) };
}

/** R0 3.7: a name an authored layer (legacy, bridge) and the DS both declare with different values. Never drift. */
export function reconciliationList(contract: Contract): ReconciliationItem[] {
  const items: ReconciliationItem[] = [];
  for (const layer of ['legacy', 'bridge'] as const) {
    for (const [name, value] of contract.byLayer[layer]) {
      const ds = contract.byLayer.ds.get(name);
      if (ds === undefined || ds.replace(/\s+/g, '') === value.replace(/\s+/g, '')) continue;
      items.push({ name, authoredLayer: layer, authoredValue: value, dsValue: ds, winningLayer: contract.light.get(name)?.layer ?? layer });
    }
  }
  return items.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** D9: names tokens.css declares and the DS layer does not. Their var() reads are counted, not ratcheted. */
export function legacyOnlyNames(contract: Contract): Set<string> {
  return new Set([...contract.byLayer.legacy.keys()].filter((n) => !contract.byLayer.ds.has(n)));
}
