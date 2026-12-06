import { checkUpload, isServablePath, PLATFORM_BUILD_MAX_CC_BYTES, PLATFORM_BUILD_MAX_FILE_BYTES } from '../uploadContract';

const VALID_SPEC = {
  schema_version: 2,
  environment: 'demo',
  app: { name: 'ShiftFill', descriptor: 'Fills shifts', persona: { name: 'Dana', role: 'Ops' } },
  events: [],
  // Fields outside the public allowlist must survive: the student's demo uses them.
  coverage: [{ story: 'STORY-001', screen: 'gaps' }],
};

const cc = (extra: Record<string, string> = {}) => ({
  'index.html': '<!doctype html><html><head></head><body>cc</body></html>',
  'command-center/js/core.js': 'console.log(1)',
  'command-center/styles.css': 'body{}',
  ...extra,
});

describe('uploadContract: happy path', () => {
  it('accepts a Command Center and a valid demo spec', () => {
    const v = checkUpload({ files: cc({ 'demo/demo-spec.json': JSON.stringify(VALID_SPEC) }), cost_usd: 3.2 });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(Object.keys(v.accepted.commandCenter).sort()).toEqual(['command-center/js/core.js', 'command-center/styles.css', 'index.html']);
    expect(v.accepted.demoSpec).toEqual(VALID_SPEC);
    expect(v.accepted.demoProblems).toEqual([]);
  });

  it('keeps the Command Center when the demo is missing or invalid, and reports the demo', () => {
    const missing = checkUpload({ files: cc() });
    expect(missing.ok && missing.accepted.demoSpec).toBeNull();
    expect(missing.ok && missing.accepted.demoProblems[0].problem).toMatch(/no demo spec/);

    const broken = checkUpload({ files: cc({ 'demo/demo-spec.json': '{not json' }) });
    expect(broken.ok && broken.accepted.demoProblems[0].problem).toMatch(/not valid JSON/);

    const wrongShape = checkUpload({ files: cc({ 'demo/demo-spec.json': JSON.stringify({ schema_version: 1 }) }) });
    expect(wrongShape.ok).toBe(true);
    expect(wrongShape.ok && wrongShape.accepted.demoSpec).toBeNull();
    expect(wrongShape.ok && wrongShape.accepted.demoProblems.length).toBeGreaterThan(0);
  });

  it('STORES a demo whose chart keys are the wrong type, and reports them', () => {
    /*
     * Two kinds of problem, and the difference is the decision.
     *
     * `max: "30"` is a string, so no ceiling is read and the meter is never drawn: the demo is
     * valid, renders, and is quietly missing one picture. Withholding the whole demo over a
     * chart would be the worse trade, so this is a finding recorded against the run, not a
     * refusal. `artifactStore` is what says which of the two happened.
     */
    const spec = {
      ...VALID_SPEC,
      entities: { gap: { fields: [{ key: 'minutes', type: 'number', max: '30' }], rows: [] } },
    };
    const v = checkUpload({ files: cc({ 'demo/demo-spec.json': JSON.stringify(spec) }) });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.accepted.demoSpec).toEqual(spec);
    expect(v.accepted.demoProblems).toHaveLength(1);
    expect(v.accepted.demoProblems[0].problem).toContain('max must be a number');
  });

  it('STORES a demo whose sample never reaches its own stated line, and reports that too', () => {
    /*
     * The third quality finding, and the weakest of the three on purpose: a flat sample is a demo
     * that teaches a reader nothing, not one that says anything untrue. Measured on both real
     * client demos in December 2026, every stated ceiling was correct and no row came near one,
     * so the summary band had no "how many are late" figure on either.
     *
     * Asserted here rather than only in the unit tests because the decision this file owns is
     * whether a finding WITHHOLDS the demo, and the answer for this one has to be no.
     */
    const spec = {
      ...VALID_SPEC,
      entities: {
        quote: {
          label: 'Quote',
          plural: 'Quotes',
          fields: [{ key: 'draft_minutes', type: 'number', label: 'Draft', unit: 'min', max: 20 }],
          rows: [{ id: 'q1', draft_minutes: 11 }, { id: 'q2', draft_minutes: 14 }],
        },
      },
    };
    const v = checkUpload({ files: cc({ 'demo/demo-spec.json': JSON.stringify(spec) }) });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.accepted.demoSpec).toEqual(spec);
    expect(v.accepted.demoProblems).toHaveLength(1);
    expect(v.accepted.demoProblems[0].problem).toContain('no sample row reaches it');
  });

  it('says nothing when one sample row IS over the line', () => {
    const spec = {
      ...VALID_SPEC,
      entities: {
        quote: {
          label: 'Quote',
          plural: 'Quotes',
          fields: [{ key: 'draft_minutes', type: 'number', label: 'Draft', unit: 'min', max: 20 }],
          rows: [{ id: 'q1', draft_minutes: 11 }, { id: 'q2', draft_minutes: 26 }],
        },
      },
    };
    const v = checkUpload({ files: cc({ 'demo/demo-spec.json': JSON.stringify(spec) }) });
    expect(v.ok && v.accepted.demoProblems).toEqual([]);
  });
});

describe('uploadContract: refusals', () => {
  it('refuses a body that is not { files }', () => {
    expect(checkUpload(null).ok).toBe(false);
    expect(checkUpload({ files: 'x' }).ok).toBe(false);
    expect(checkUpload({ files: {}, extra: 1 }).ok).toBe(false);
  });

  it('refuses an upload with no index.html', () => {
    const v = checkUpload({ files: { 'command-center/a.js': '1' } });
    expect(v.ok).toBe(false);
    expect(!v.ok && v.problems.map((p) => p.problem).join()).toMatch(/entry point is missing/);
  });

  it.each([
    ['../etc/passwd.js'],
    ['/abs/index.html'],
    ['command-center/../../x.js'],
    ['.colaberry/plan.json'],
    ['command-center/.hidden.js'],
    ['command-center/logo.svg'],
    ['command-center/Upper.js'],
    ['command-center/a b.js'],
    ['docs/STORIES.md'],
  ])('refuses %s', (path) => {
    const v = checkUpload({ files: cc({ [path]: 'x' }) });
    expect(v.ok).toBe(false);
    expect(!v.ok && v.problems.some((p) => p.path === path)).toBe(true);
  });

  it('refuses an oversize file and an oversize Command Center, listing every problem', () => {
    const big = 'x'.repeat(PLATFORM_BUILD_MAX_FILE_BYTES + 1);
    const v = checkUpload({ files: cc({ 'command-center/big.js': big, 'command-center/x.svg': 'x' }) });
    expect(v.ok).toBe(false);
    expect(!v.ok && v.problems.length).toBe(2);

    const many: Record<string, string> = { 'index.html': 'x' };
    const chunk = 'y'.repeat(PLATFORM_BUILD_MAX_FILE_BYTES - 10);
    for (let i = 0; i * chunk.length <= PLATFORM_BUILD_MAX_CC_BYTES; i += 1) many[`command-center/f${i}.js`] = chunk;
    const total = checkUpload({ files: many });
    expect(!total.ok && total.problems.map((p) => p.problem).join()).toMatch(/Command Center is \d+ bytes/);
  });
});

describe('isServablePath', () => {
  it('allows only the four routed types', () => {
    expect(isServablePath('index.html')).toBe(true);
    expect(isServablePath('command-center/js/tabs/pm.js')).toBe(true);
    expect(isServablePath('command-center/notes.json')).toBe(true);
    expect(isServablePath('command-center/readme.md')).toBe(true);
    expect(isServablePath('command-center/x.png')).toBe(false);
    expect(isServablePath('command-center/x.txt')).toBe(false);
    expect(isServablePath('')).toBe(false);
  });
});

/*
 * A DECLARED SHAPE WITH NO SCREEN IS RECORDED, AND THE DEMO IS STILL ACCEPTED.
 *
 * The same bargain this file already makes for a field that loses its meter: withholding a whole
 * demo over a screen would be the worse trade. What is NOT a finding is the scaffold's own
 * documented fallback, where the data could never have carried the archetype, because a finding
 * on a demo that is working as designed teaches a reviewer to stop reading findings.
 */
describe('uploadContract: a shape with no screen to show it', () => {
  const claim = {
    kind: 'coverage',
    why: 'Shifts sit on a clock and only a person can cover one.',
    evidence: [{ entity: 'gap', field: 'starts_at' }, { entity: 'gap', field: 'ends_at' }],
  };
  const withEntities = (dates: number, screens: Record<string, unknown>) => ({
    ...VALID_SPEC,
    app: { ...VALID_SPEC.app, operating_model: claim },
    entities: {
      gap: {
        fields: [
          { key: 'office', type: 'text' },
          { key: 'starts_at', type: 'datetime' },
          ...(dates > 1 ? [{ key: 'ends_at', type: 'datetime' }] : []),
        ],
      },
    },
    screens,
  });

  it('records the finding and still accepts the demo', () => {
    const r = checkUpload({
      files: cc({ 'demo/demo-spec.json': JSON.stringify(withEntities(2, { gaps: { type: 'list' } })) }),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Accepted: the spec is there to be stored.
    expect(r.accepted.demoSpec).not.toBeUndefined();
    // And reported: a reviewer is told what the demo cannot show.
    expect(r.accepted.demoProblems.map((p) => p.problem).join(' ')).toContain('no screen of type schedule');
  });

  it('says nothing when the data could never have carried the screen', () => {
    const r = checkUpload({
      files: cc({ 'demo/demo-spec.json': JSON.stringify(withEntities(1, { gaps: { type: 'list' } })) }),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.accepted.demoProblems).toEqual([]);
  });

  it('says nothing when the screen is there', () => {
    const r = checkUpload({
      files: cc({ 'demo/demo-spec.json': JSON.stringify(withEntities(2, { sched: { type: 'schedule' } })) }),
    });
    expect(r.ok && r.accepted.demoProblems).toEqual([]);
  });
});
