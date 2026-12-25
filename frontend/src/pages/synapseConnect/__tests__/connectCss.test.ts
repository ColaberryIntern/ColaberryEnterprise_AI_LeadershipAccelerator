import fs from 'fs';
import path from 'path';

/**
 * SC1.3 (fixed at SC2.5): the "In use" tag on /ali/connect is a <span> inside the source row, and every row span is
 * told to grow (`.sc-list li span { flex: 1 }`, specificity 0,1,2). A bare `.sc-tag { flex: none }` (0,1,0) loses to
 * it, so the tag stretched across half the row. The tag's own rule must out-specify the row rule.
 */
const CSS = fs.readFileSync(path.join(__dirname, '..', 'connect.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** [ids, classes, elements] for a simple selector made of tags, classes and descendant combinators. */
function specificity(sel: string): [number, number, number] {
  const parts = sel.trim().split(/\s+/);
  let classes = 0; let elements = 0;
  for (const p of parts) {
    classes += (p.match(/\./g) || []).length;
    if (/^[a-z]/i.test(p)) elements += 1;
  }
  return [0, classes, elements];
}
const beats = (a: [number, number, number], b: [number, number, number]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function rulesWith(prop: RegExp): string[] {
  const out: string[] = [];
  for (const m of CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)) if (prop.test(m[2])) out.push(m[1].trim());
  return out;
}

describe('connect.css: the In use tag keeps its own width', () => {
  it('the row span rule that grows every span is still there (the reason for this test)', () => {
    expect(rulesWith(/flex:\s*1\b/)).toContain('.sc-list li span');
  });

  it('a rule that stops .sc-tag growing out-specifies the row span rule', () => {
    const tagRules = rulesWith(/flex:\s*none/).filter((s) => s.split(',').some((x) => /\.sc-tag\b/.test(x)));
    expect(tagRules.length).toBeGreaterThan(0);
    const best = tagRules.flatMap((s) => s.split(',')).filter((x) => /\.sc-tag\b/.test(x)).map(specificity).sort((a, b) => beats(b, a))[0];
    expect(beats(best, specificity('.sc-list li span'))).toBeGreaterThan(0);
  });
});
