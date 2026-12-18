/**
 * design_token_drift_scan engine (CC-20261218-cd73): the pure parts. The acceptance bar itself (every
 * colour by file and line and every spacing value against Mihret's L1 at 48fb4906) is checked by
 * src/scripts/designTokenDriftAcceptance.ts against a real checkout; these pin each rule it rests on.
 */
import { deltaE2000, normaliseFunction, normaliseHex, parseColour, toLab } from '../engine/colourMath';
import { scanFile } from '../engine/literalScan';
import { legacyOnlyNames, parseBlocks, readContract } from '../engine/cssTokenParser';
import { buildFileSet } from '../engine/fileSet';
import { ColourIndex, classifySpacing, spacingScale } from '../engine/classify';
import { asLedger, DecisionIndex, KNOWN_LEDGERS, lineKeys } from '../engine/decisions';
import { FILES, fixtureLedger, memoryTree, CHILD } from './fixtureTree';

describe('colourMath', () => {
  it('normalises hex of every length, keeping alpha to 3 places', () => {
    expect(normaliseHex('#abc')).toBe('#AABBCC');
    expect(normaliseHex('#aabbcc')).toBe('#AABBCC');
    expect(normaliseHex('#aabbccff')).toBe('#AABBCC');
    expect(normaliseHex('#00000080')).toBe('#000000 a=0.502');
  });
  it('turns rgb()/rgba() into hex and leaves templates as written', () => {
    expect(normaliseFunction('rgb(1, 2, 3)')).toBe('#010203');
    expect(normaliseFunction('rgba(0,0,0,.5)')).toBe('#000000 a=0.5');
    expect(normaliseFunction('rgba(${r}, 0, 0, 1)')).toBe('rgba(${r}, 0, 0, 1)');
  });
  it('CIEDE2000 is 0 for equal colours and matches a published pair', () => {
    const c = parseColour('#F1F1F0'); if (!c) throw new Error('unparsed');
    expect(deltaE2000(toLab(c), toLab(c))).toBe(0);
    // Sharma, Wu & Dalal (2005) test pair 1: L*a*b* (50, 2.6772, -79.7751) vs (50, 0, -82.7485) = 2.0425.
    expect(deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);
  });
  it('an unreadable value is null, never a guess', () => {
    expect(parseColour('hsl(${h}, 50%, 50%)')).toBeNull();
  });
});

describe('literalScan (typescript_ast_scan)', () => {
  it('finds TS colours after a colour key, with file, line and nth on the line', () => {
    const s = scanFile('x.tsx', "const a = { color: '#111', background: '#111' };\nconst RED = 1;");
    expect(s.colours.map((c) => [c.line, c.value, c.nth])).toEqual([[1, '#111111', 0], [1, '#111111', 1]]);
  });
  it('does not take a constant named RED, a hex inside a word, or a var() fallback as a colour', () => {
    const s = scanFile('x.tsx', "const RED = 'red'; const id = 'abc#123456'; const v = { color: 'var(--text-primary, #222222)' };");
    expect(s.colours).toEqual([]);
    expect(s.fallbacks.map((f) => [f.token, f.value])).toEqual([['--text-primary', '#222222']]);
  });
  it('counts CSS spacing tokens in the value, not bare 0, and TS bare numbers as px', () => {
    expect(scanFile('a.css', '.a { padding: 0 16px 1rem; gap: 0; }').spacing.map((s) => s.px)).toEqual([16, 16]);
    expect(scanFile('a.tsx', "const f = { padding: 16, margin: '13px', gap: 0 };").spacing.map((s) => s.px)).toEqual([16, 13, 0]);
  });
  it('does not count CSS written inside a TS string', () => {
    expect(scanFile('a.tsx', 'const css = `.a { padding: 16px; }`;').spacing).toEqual([]);
  });
  it('empty input is empty output', () => {
    const s = scanFile('a.tsx', '');
    expect([s.colours.length, s.spacing.length, s.fallbacks.length]).toEqual([0, 0, 0]);
  });
});

describe('cssTokenParser (css_token_parser)', () => {
  it('keeps line numbers through comments and honours a line window', () => {
    const blocks = parseBlocks('/* a\n b */\n:root {\n  --x: 1;\n  --y: 2;\n}', { from: 5, to: 5 });
    expect(blocks[0].decls).toEqual([{ name: '--y', value: '2', line: 5 }]);
  });
  it('passes every R0 7.1 check on the baseline-shaped fixture', () => {
    const r = readContract(memoryTree());
    expect(r.checks.filter((c) => !c.pass)).toEqual([]);
    expect(r.contract.layerCounts).toEqual({ legacy: 101, ds: 210, platform: 5, bridge: 43 });
    expect(r.contract.dark.get('--text-primary')?.effective).toBe('#eeeeee');
    expect(legacyOnlyNames(r.contract).size).toBe(101);
  });
  it('stops when a layer count moves, the load order changes, or a root font size appears', () => {
    const one = (patch: Record<string, string>): string[] => readContract(memoryTree({ ...FILES, ...patch })).checks.filter((c) => !c.pass).map((c) => c.check);
    expect(one({ 'frontend/src/styles/colaberry-platform-tokens.css': ':root { --pf-1: 1; }' })).toEqual(['per-layer :root counts (legacy / ds / platform / bridge)']);
    expect(one({ 'frontend/src/index.tsx': FILES['frontend/src/index.tsx'].split('\n').reverse().join('\n') })).toEqual(['contract load order in index.tsx']);
    expect(one({ 'frontend/src/styles/global.css': `${FILES['frontend/src/styles/global.css']}\nhtml { font-size: 14px; }` })).toEqual(['no root font size declared (rem = 16 px)']);
    expect(one({ 'frontend/src/styles/tokens.css': FILES['frontend/src/styles/tokens.css'].replace('#1a73e8', 'var(--nope)') })).toEqual(['every var() in the contract resolves']);
  });
});

describe('fileSet', () => {
  it('is the admin closure plus shell and global files; shared = reachable without adminRoutes', () => {
    const fs = buildFileSet(memoryTree());
    const tags = Object.fromEntries(fs.files.map((f) => [f.path, f.tag]));
    expect(tags['frontend/src/pages/AdminPage.tsx']).toBe('admin-only');
    expect(tags['frontend/src/components/Shared.tsx']).toBe('shared');
    expect(tags['frontend/src/styles/global.css']).toBe('shared');
    expect(fs.unresolved).toEqual([]);
    expect(fs.missingStarts).toEqual([]);
  });
  it('reports a missing entry file instead of shrinking the scope', () => {
    const { 'frontend/src/utils/analytics.ts': _gone, ...rest } = FILES;
    expect(buildFileSet(memoryTree(rest)).missingStarts).toEqual(['frontend/src/utils/analytics.ts']);
  });
});

describe('classify', () => {
  const contract = readContract(memoryTree()).contract;
  const idx = new ColourIndex(contract);
  it('one token of the role family = exact; two = exact-ambiguous; none within 2.0 = gap', () => {
    expect(idx.classify('#111111', ['text'])).toEqual(expect.objectContaining({ outcome: 'exact', candidates: ['--text-primary'] }));
    expect(idx.classify('#FFFFFF', ['background'])).toEqual(expect.objectContaining({ outcome: 'exact-ambiguous', candidates: ['--surface-raised', '--surface-card'] }));
    expect(idx.classify('#123456', ['text']).outcome).toBe('gap');
  });
  it('near is separate from confirmed, with its distance', () => {
    const n = idx.classify('#F2F2F1', ['background']);
    expect(n.outcome).toBe('near');
    expect(n.candidates[0]).toBe('--surface-sunken');
    expect(n.distance).toBeLessThanOrEqual(2);
  });
  it('several roles take the least-resolved; a chart value matches only the chart palette', () => {
    expect(idx.classify('#111111', ['text', 'background']).outcome).toBe('exact-ambiguous');
    expect(idx.classify('#FF0000', ['chart'])).toEqual(expect.objectContaining({ outcome: 'exact', candidates: ['--chart-1'] }));
    expect(idx.classify('#111111', ['chart']).outcome).toBe('gap');
  });
  it('a computed value is unclassified, never guessed', () => {
    expect(idx.classify('rgba(${r}, 0, 0, 1)', ['text']).outcome).toBe('unclassified');
  });
  it('spacing: 0 is allow-listed, on-scale is exact (rem at 16px), anything else a gap', () => {
    const scale = spacingScale(contract);
    expect(classifySpacing(0, scale).outcome).toBe('allow-listed');
    expect(classifySpacing(16, scale)).toEqual({ outcome: 'exact', token: '--space-4' });
    expect(classifySpacing(13, scale)).toEqual({ outcome: 'gap', token: null });
  });
});

describe('decisions', () => {
  it('keys identical lines in one file apart, so neither decision overwrites the other', () => {
    const keys = lineKeys(FILES[CHILD].split('\n'));
    expect(keys[1]).not.toBe(keys[4]);
    const ix = new DecisionIndex(fixtureLedger({ [`${CHILD}:2`]: { kind: 'dataviz', roles: 'chart' }, [`${CHILD}:5`]: { kind: 'unresolved', exception: 'EX-2' } }));
    expect(ix.size).toBe(2);
    expect(ix.find(CHILD, keys[1], '#E53E3E', 0)?.kind).toBe('dataviz');
    expect(ix.find(CHILD, keys[4], '#E53E3E', 0)?.exception).toBe('EX-2');
  });
  it('the shipped L1 ledger loads whole: 3,883 rows (3,874 decided + 9 inventory corrections) at 48fb4906', () => {
    const l1 = KNOWN_LEDGERS['L1-48fb4906'];
    expect(l1.commit).toBe('48fb4906af0a737bcaa9101ce4d411645f5adaa7');
    expect(l1.rows).toHaveLength(3883);
    expect(new DecisionIndex(l1).size).toBe(3883);
  });
  it('a malformed ledger is refused as a ContractViolation, never half-used', () => {
    const good = fixtureLedger({ [`${CHILD}:2`]: { kind: 'dataviz' } });
    expect(asLedger(good)).toBe(good);
    expect(() => asLedger({ ...good, rows: [[0, 2, 'x#0', 0, 0, '', 4, '', 'T1']] })).toThrow(/row 0 is not a 10-field row/);
    expect(() => asLedger({ ...good, rows: [[9, 2, 'x#0', 0, 0, '', 4, '', 'T1', '']] })).toThrow(/points outside/);
    expect(() => asLedger(null)).toThrow(expect.objectContaining({ name: 'ContractViolation' }));
  });
  it('a line moved down keeps its decision; a changed line has none', () => {
    const ix = new DecisionIndex(fixtureLedger({ [`${CHILD}:2`]: { kind: 'dataviz' } }));
    const moved = lineKeys(['// new line', ...FILES[CHILD].split('\n')]);
    expect(ix.find(CHILD, moved[2], '#E53E3E', 0)?.kind).toBe('dataviz');
    expect(ix.find(CHILD, lineKeys(["  critical: '#e53e3f',"])[0], '#E53E3E', 0)).toBeNull();
  });
});
