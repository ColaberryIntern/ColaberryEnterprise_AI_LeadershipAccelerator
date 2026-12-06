/**
 * Does the sample reach the lines the spec draws?
 *
 * The finding's whole warrant is that it predicts the band: it must fire on exactly the specs
 * where `rowsPastLimit` counts nothing, and stay quiet everywhere else. So the boundary cases get
 * the most attention here. A row sitting precisely ON the ceiling is the one a restatement of the
 * rule would get wrong, and it is the case that would make the finding and the picture disagree.
 */
import { sampleTensionFindings } from '../demoSpec/sampleTension';

/** A minimal spec that passes the contract, carrying one entity whose rows we vary per test. */
function specWith(fields: unknown[], rows: Array<Record<string, unknown>>): unknown {
  return {
    schema_version: 2,
    environment: 'demo',
    app: {
      name: 'Quoting',
      descriptor: 'quotes',
      persona: { name: 'Rowan Pike', role: 'Owner' },
    },
    nav: [{ group: 'Work', items: [{ screen: 'home', label: 'Home' }] }],
    screens: {
      home: { kind: 'home', title: 'Home', blocks: [{ kind: 'table', entity: 'quote' }] },
    },
    entities: {
      quote: {
        label: 'Quote',
        plural: 'Quotes',
        fields: [{ key: 'id', type: 'text', label: 'Id' }, ...fields],
        rows,
      },
    },
    events: [],
  };
}

const DRAFT = { key: 'draft_minutes', type: 'number', label: 'First draft', unit: 'min', max: 20 };

const rows = (...values: Array<number | null>): Array<Record<string, unknown>> =>
  values.map((v, i) => (v === null
    ? { id: `q${i}` }
    : { id: `q${i}`, draft_minutes: v }));

describe('sampleTensionFindings', () => {
  it('fires when every row sits comfortably inside a stated ceiling', () => {
    const found = sampleTensionFindings(specWith([DRAFT], rows(11, 14, 17)));
    expect(found).toHaveLength(1);
    expect(found[0].path).toBe('entities.quote.rows');
    expect(found[0].message).toContain('draft_minutes');
    expect(found[0].message).toContain('20');
  });

  it('says to move the ROWS and explicitly not the ceiling', () => {
    /*
     * The one way this finding could do damage is by being read as "raise the limit until the
     * tile appears", which is inventing data wearing a quality check's clothes. The instruction
     * is pinned here because it is the whole difference between this and that.
     */
    const [finding] = sampleTensionFindings(specWith([DRAFT], rows(11, 14, 17)));
    expect(finding.message).toContain('Do not change the ceiling');
    expect(finding.message).toMatch(/sample is what is simulated/);
  });

  it('stays quiet when one row is over the ceiling', () => {
    expect(sampleTensionFindings(specWith([DRAFT], rows(11, 14, 23)))).toEqual([]);
  });

  /*
   * THE BOUNDARY THE BAND DECIDES, asserted on both sides of it.
   *
   * `rowsPastLimit` counts `over` as STRICTLY greater, so a row of exactly 20 against a ceiling
   * of 20 is not late and the band draws no tile. The finding has to agree, or it tells a
   * producer their sample is fine while the page stays blank.
   */
  it('a row exactly ON the ceiling is not over it, so the finding still fires', () => {
    expect(sampleTensionFindings(specWith([DRAFT], rows(11, 20)))).toHaveLength(1);
  });

  it('one past the ceiling is over it, so the finding stops', () => {
    expect(sampleTensionFindings(specWith([DRAFT], rows(11, 21)))).toEqual([]);
  });

  it('stays quiet when a row is in the WARNED band, because the band draws the tile there too', () => {
    const warned = { ...DRAFT, warn: 15 };
    expect(sampleTensionFindings(specWith([warned], rows(11, 17)))).toEqual([]);
  });

  it('a warned field whose rows are all under the warn line still fires', () => {
    const warned = { ...DRAFT, warn: 15 };
    expect(sampleTensionFindings(specWith([warned], rows(11, 12)))).toHaveLength(1);
  });

  it('reads `target` as a ceiling, the same way the engine does', () => {
    const targeted = { key: 'draft_minutes', type: 'number', label: 'First draft', unit: 'min', target: 20 };
    expect(sampleTensionFindings(specWith([targeted], rows(11, 14)))).toHaveLength(1);
  });

  /*
   * The false positive the real client spec caught, and the line either side of it.
   *
   * Pay Application states `pm_percentage` as a meter with `max: 100`. Asking for a row over 100
   * is asking for a percentage complete of 110, which is inventing data: the exact thing this
   * check exists to prevent it doing.
   */
  it('says nothing about a percentage capped at 100, which is a scale and not a promise', () => {
    const pct = { key: 'pm_percentage', type: 'meter', label: 'Complete', unit: '%', max: 100 };
    const pctRows = [{ id: 'q0', pm_percentage: 40 }, { id: 'q1', pm_percentage: 95 }];
    expect(sampleTensionFindings(specWith([pct], pctRows))).toEqual([]);
  });

  it('but a percentage capped BELOW a hundred is a real line, and still earns the finding', () => {
    const pct = { key: 'utilization', type: 'meter', label: 'Utilization', unit: '%', max: 80 };
    const pctRows = [{ id: 'q0', utilization: 40 }, { id: 'q1', utilization: 61 }];
    expect(sampleTensionFindings(specWith([pct], pctRows))).toHaveLength(1);
  });

  it('a hundred in any other unit is an ordinary ceiling', () => {
    const pages = { key: 'pages', type: 'number', label: 'Pages', unit: 'pages', max: 100 };
    const pageRows = [{ id: 'q0', pages: 40 }, { id: 'q1', pages: 61 }];
    expect(sampleTensionFindings(specWith([pages], pageRows))).toHaveLength(1);
  });

  it('says nothing about a ceiling no row carries a value for', () => {
    // A different defect with a different fix: populate the column, do not raise a value past a
    // line. Claiming "no row reaches it" about rows that hold nothing would be true and useless.
    expect(sampleTensionFindings(specWith([DRAFT], rows(null, null)))).toEqual([]);
  });

  it('says nothing about a field with no ceiling at all', () => {
    const plain = { key: 'linear_feet', type: 'number', label: 'Measured', unit: 'linear ft' };
    const withRows = [{ id: 'q0', linear_feet: 40 }, { id: 'q1', linear_feet: 65 }];
    expect(sampleTensionFindings(specWith([plain], withRows))).toEqual([]);
  });

  it('reports every flat ceiling, not just the first', () => {
    const second = { key: 'pages', type: 'number', label: 'Pages', unit: 'pages', max: 50 };
    const twoRows = [
      { id: 'q0', draft_minutes: 11, pages: 10 },
      { id: 'q1', draft_minutes: 14, pages: 12 },
    ];
    const found = sampleTensionFindings(specWith([DRAFT, second], twoRows));
    expect(found.map((f) => f.message.split(' ')[0]).sort()).toEqual(['draft_minutes', 'pages']);
  });

  it('refuses nothing and throws on nothing it is handed', () => {
    for (const junk of [null, undefined, 42, 'spec', [], {}, { entities: 'no' }]) {
      expect(sampleTensionFindings(junk)).toEqual([]);
    }
  });

  it('is deterministic: the same spec twice gives the same findings', () => {
    const spec = specWith([DRAFT], rows(11, 14, 17));
    expect(sampleTensionFindings(spec)).toEqual(sampleTensionFindings(spec));
  });
});
