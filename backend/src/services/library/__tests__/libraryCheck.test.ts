import { checkShare, compile, LIBRARY_RULES, type LibraryRules } from '../libraryCheck';
import { buildEnvelope, sha256Hex } from '../libraryHash';
import type { CheckResult, ShareInput } from '../libraryTypes';
import EXAMPLES from './fixtures/libraryCheckExamples.json';

// LB2.2: the server's safety check against the shared examples (the board's libchecktest.js runs the same file and
// also compares the two checkers result for result). Fake secrets are joined here, at run time, from their parts.
type Example = { id: string; covers: string[]; share: unknown; links?: string[]; expect: { blocked: boolean; rules: string[]; findings?: CheckResult['findings'] } };
const DATA = EXAMPLES as unknown as { secrets: Record<string, string[]>; examples: Example[] };
const SECRETS = Object.fromEntries(Object.entries(DATA.secrets).map(([k, parts]) => [k, parts.join('')]));
/** {{secret:k}} and {{repeat:n:text}} in every string, keys included. */
function expand(v: unknown): unknown {
  if (typeof v === 'string') return v.replace(/\{\{secret:([a-z_]+)\}\}/g, (_, k: string) => SECRETS[k]).replace(/\{\{repeat:(\d+):([\s\S]*?)\}\}/g, (_, n: string, t: string) => t.repeat(Number(n)));
  if (Array.isArray(v)) return v.map(expand);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [expand(k) as string, expand(x)]));
  return v;
}
const shareOf = (e: Example) => expand(e.share);
const rulesOf = (r: CheckResult) => [...new Set(r.findings.map((f) => f.rule))].sort();
const clone = (): LibraryRules => JSON.parse(JSON.stringify(LIBRARY_RULES));
const ALL = DATA.examples.map((e) => [e.id, e] as const);

describe('libraryCheck: every shared example', () => {
  test.each(ALL)('%s', (_id, e) => {
    const r = checkShare(shareOf(e), { links: e.links });
    expect({ blocked: r.blocked, rules: rulesOf(r) }).toEqual({ blocked: e.expect.blocked, rules: e.expect.rules });
    if (e.expect.findings) expect(r.findings).toEqual(e.expect.findings);
  });

  test('every form field of both types has examples whose exact findings name it: a secret, a hidden character, one byte too many', () => {
    for (const t of ['skill', 'prompt'] as const) for (const f of LIBRARY_RULES.fields[t]) for (const rule of ['secret_google_key', 'hidden_character', 'too_large']) {
      const hit = DATA.examples.some((e) => (e.share as { type?: string }).type === t && (e.expect.findings || []).some((x) => x.file === `field:${f}` && x.rule === rule));
      expect([t, f, rule, hit]).toEqual([t, f, rule, true]);
    }
  });

  test('every load-time-risks.md entry is proven refused or warned, and the spec near misses pass', () => {
    const covered = new Set(DATA.examples.filter((e) => e.expect.rules.length).flatMap((e) => e.covers));
    for (const n of [...Array.from({ length: 20 }, (_, i) => `L${i + 1}`), 'P1', 'P2', 'P3', 'P4', 'P5']) expect([n, covered.has(n)]).toEqual([n, true]);
    for (const id of ['near-email', 'near-code-block', 'near-exclamation', 'near-paths-and-links']) {
      const e = DATA.examples.find((x) => x.id === id)!;
      expect([id, checkShare(shareOf(e)).blocked]).toEqual([id, false]);
    }
  });
});

describe('libraryCheck: findings', () => {
  test('name the file, line and rule, never the text', () => {
    const e = DATA.examples.find((x) => x.id === 'L1-skill')!;
    const r = checkShare(shareOf(e));
    expect(r.findings).toEqual([{ file: 'SKILL.md', line: 11, rule: 'load_command', level: 'block' }]);
    const f = checkShare(shareOf(DATA.examples.find((x) => x.id === 'secret-in-field')!));
    expect(f.findings).toEqual([{ file: 'field:howToUse', line: 1, rule: 'secret_aws_key', level: 'block' }]);
    const p = checkShare(shareOf(DATA.examples.find((x) => x.id === 'secret-in-path')!));
    expect(p.findings).toEqual([{ file: 'file 2', line: 0, rule: 'secret_aws_key', level: 'block' }]); // a path holding a secret is never echoed
  });

  test('a test secret never appears in a result, an error or a log line', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
    try {
      for (const e of DATA.examples.filter((x) => JSON.stringify(x.share).includes('{{secret:'))) {
        const text = JSON.stringify(checkShare(shareOf(e), { links: e.links }));
        for (const s of Object.values(SECRETS)) for (let i = 0; i + 12 <= s.length; i++) expect(text.includes(s.slice(i, i + 12))).toBe(false);
      }
      for (const s of spies) expect(s).not.toHaveBeenCalled();
    } finally { for (const s of spies) s.mockRestore(); }
  });

  test('more than the limit of findings: blocked is decided first, the list is cut and says so', () => {
    const r = checkShare(shareOf(DATA.examples.find((x) => x.id === 'findings-cut')!));
    expect(r.findings).toHaveLength(LIBRARY_RULES.limits.findings + 1);
    expect(r.findings[r.findings.length - 1]).toEqual({ file: '', line: 0, rule: 'findings_cut', level: 'warn' });
  });
});

describe('libraryCheck: failure is a refusal', () => {
  const clean = () => shareOf(DATA.examples.find((x) => x.id === 'clean-skill')!) as ShareInput;
  const FAILED = { blocked: true, findings: [{ file: '', line: 0, rule: 'check_failed', level: 'block' }] };

  test('a share that throws while it is read is refused', () => {
    const s = clean();
    Object.defineProperty(s, 'files', { get() { throw new Error('boom'); } });
    expect(checkShare(s)).toEqual(FAILED);
    expect(checkShare(undefined)).toEqual(FAILED);
    expect(checkShare({ ...clean(), files: [{ path: 'a.md', text: 5 }] })).toEqual(FAILED);
  });

  test('broken rules are refused: a bad pattern, an unbounded repeat, a missing limit, unknown flags', () => {
    const cases: Array<(r: LibraryRules) => void> = [
      (r) => { r.patterns[0].pattern = '(' },
      (r) => { r.patterns[0].pattern = 'a+' },
      (r) => { r.patterns[0].pattern = '(?:ab){2,4}' },
      (r) => { r.patterns[0].pattern = 'a{3,}' },
      (r) => { r.patterns[0].flags = 's' },
      (r) => { delete r.limits.bytes },
      (r) => { r.patterns[0].level = 'info' },
    ];
    for (const change of cases) { const r = clone(); change(r); expect(checkShare(clean(), { rules: r })).toEqual(FAILED); }
    expect(() => compile(LIBRARY_RULES)).not.toThrow();
  });
});

describe('libraryCheck: removing any one rule makes an example fail', () => {
  const differs = (rules: LibraryRules) => DATA.examples.some((e) => {
    const r = checkShare(shareOf(e), { links: e.links, rules });
    return r.blocked !== e.expect.blocked || JSON.stringify(rulesOf(r)) !== JSON.stringify(e.expect.rules)
      || (!!e.expect.findings && JSON.stringify(r.findings) !== JSON.stringify(e.expect.findings));
  });
  test.each(LIBRARY_RULES.patterns.map((p, i) => [p.id, i] as const))('pattern %s', (_id, i) => {
    const r = clone(); r.patterns.splice(i, 1); expect(differs(r)).toBe(true);
  });
  const LISTS = ['reservedNames', 'reservedFiles', 'reservedFolders', 'extensions', 'skillSettings'] as const;
  test.each(LISTS.flatMap((k) => LIBRARY_RULES[k].map((v) => [k, v] as const)))('%s entry %s', (k, v) => {
    const r = clone(); r[k] = r[k].filter((x) => x !== v); expect(differs(r)).toBe(true);
  });
  test.each((['skill', 'prompt'] as const).flatMap((t) => LIBRARY_RULES.fields[t].map((f) => [t, f] as const)))('%s field %s', (t, f) => {
    const r = clone(); r.fields[t] = r.fields[t].filter((x) => x !== f); expect(differs(r)).toBe(true);
  });
  test.each(Object.keys(LIBRARY_RULES.limits))('limit %s: removed, or one higher', (k) => {
    const gone = clone(); delete gone.limits[k]; expect(differs(gone)).toBe(true);
    const looser = clone(); looser.limits[k] += 1; expect(differs(looser)).toBe(true);
  });
  test.each(['skillName', 'deviceName', 'pathPart'] as const)('%s: removed, or allowing anything', (k) => {
    const gone = clone(); delete (gone as Partial<LibraryRules>)[k]; expect(differs(gone)).toBe(true);
    const any = clone(); any[k] = '^[\\s\\S]{0,1000}$'; expect(differs(any)).toBe(true);
  });
});

describe('libraryCheck: speed and idempotency', () => {
  test('every example finishes in under 2 seconds', () => {
    let slowest = 0;
    for (const e of DATA.examples) { const s = shareOf(e); const t = Date.now(); checkShare(s, { links: e.links }); slowest = Math.max(slowest, Date.now() - t); }
    expect(slowest).toBeLessThan(2000);
  });
  test('the same content gives the same result and hash, whatever order its files are in', () => {
    for (const e of DATA.examples) {
      const s = shareOf(e) as ShareInput;
      if (!s || !Array.isArray(s.files) || s.files.length < 2) continue;
      const turned = { ...s, files: [...s.files].reverse(), fields: Object.fromEntries(Object.entries(s.fields).reverse()) };
      expect(checkShare(turned, { links: e.links })).toEqual(checkShare(s, { links: e.links }));
      expect(checkShare(s, { links: e.links })).toEqual(checkShare(s, { links: e.links }));
      expect(sha256Hex(buildEnvelope(turned))).toBe(sha256Hex(buildEnvelope(s)));
    }
  });
});
