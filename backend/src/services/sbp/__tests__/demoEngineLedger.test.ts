/**
 * The ledger: two records of the same truth, and the work is where they disagree.
 *
 * `reconciliation` was one of the operating models with no archetype, so a business whose entire
 * job is finding the rows that do not line up rendered as two separate tables with no statement
 * of which rows were missing from which. Answering its own question meant reading both and doing
 * the set difference by eye.
 *
 * The match is the REF ITSELF. Anything cleverer, pairing on amounts or names or dates, would be
 * the engine deciding what agreement means for a business it knows nothing about.
 */
import { JSDOM, VirtualConsole } from './jsdomForTests';
import { demoKitFiles } from '../demoKit';
import { DEMO_KIT_ENGINE_PATH } from '../connectedDemoStory';

/* The ASSEMBLED engine: the raw `index.html` has no visual planner, so planned blocks vanish. */
const ENGINE = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH)!.content;
const SPEC_TAG = '<script type="application/json" id="demo-spec">{}</script>';

const SPEC = {
  schema_version: 2,
  environment: 'demo',
  app: {
    name: 'Settle',
    descriptor: 'Checks every invoice against what was actually paid.',
    accent: '#C20E1E',
    persona: { name: 'Priya', role: 'Operator' },
    clock: 'Tuesday, 7:42 AM',
  },
  nav: [{ group: 'Exceptions', items: [{ screen: 'ledger', label: 'Invoices', icon: 'grid' }] }],
  screens: {
    ledger: {
      type: 'ledger',
      title: 'Invoices against payments',
      entity: 'invoice',
      against: 'payment',
      via: 'invoice_id',
      columns: ['customer', 'amount'],
    },
  },
  entities: {
    invoice: {
      label: 'Invoice',
      plural: 'Invoices',
      title: 'customer',
      columns: ['customer', 'amount'],
      fields: [
        { key: 'customer', label: 'Customer', type: 'text' },
        { key: 'amount', label: 'Amount', type: 'number' },
      ],
      rows: [
        { id: 'i1', customer: 'Alder Freight', amount: 1200 },
        { id: 'i2', customer: 'Brightwell', amount: 800 },
        { id: 'i3', customer: 'Cardew Ltd', amount: 2400 },
        { id: 'i4', customer: 'Dunmore', amount: 150 },
      ],
    },
    payment: {
      label: 'Payment',
      plural: 'Payments',
      title: 'reference',
      columns: ['reference', 'invoice_id'],
      fields: [
        { key: 'reference', label: 'Reference', type: 'text' },
        { key: 'invoice_id', label: 'Invoice', type: 'ref', ref: 'invoice' },
      ],
      // i2 and i4 are unmatched. p3 points at i1 twice over, which must not be double counted.
      rows: [
        { id: 'p1', reference: 'BACS-9001', invoice_id: 'i1' },
        { id: 'p2', reference: 'BACS-9002', invoice_id: 'i3' },
        { id: 'p3', reference: 'BACS-9003', invoice_id: 'i1' },
      ],
    },
  },
  events: [],
};

function boot(spec: unknown, hash = '#ledger') {
  const html = ENGINE.replace(
    SPEC_TAG,
    `<script type="application/json" id="demo-spec">${JSON.stringify(spec)}</script>`,
  );
  const vc = new VirtualConsole();
  const errors: string[] = [];
  const warnings: string[] = [];
  vc.on('jsdomError', (e: Error) => errors.push(e.message));
  const dom = new JSDOM(html, {
    url: `https://view.test/demo/${hash}`,
    runScripts: 'dangerously',
    virtualConsole: vc,
    beforeParse(window: { console: { warn: (...args: unknown[]) => void } }) {
      window.console.warn = (...args: unknown[]) => warnings.push(args.join(' '));
    },
  } as never);
  expect(errors).toEqual([]);
  return { doc: dom.window.document as Document, warnings };
}

const rowsOf = (section: Element): string[] =>
  Array.from(section.querySelectorAll('tbody tr')).map((tr) => tr.querySelector('td, th')!.textContent!.trim());

describe('the ledger', () => {
  it('leads with what does NOT line up, because that is the work', () => {
    const { doc } = boot(SPEC);
    const sections = Array.from(doc.querySelectorAll('section.card.grp'));
    expect(sections[0].querySelector('h2')!.textContent).toBe('Not matched in Payments');
    expect(rowsOf(sections[0])).toEqual(['Brightwell', 'Dunmore']);
  });

  it('puts what reconciled second, and counts both sides', () => {
    const { doc } = boot(SPEC);
    const sections = Array.from(doc.querySelectorAll('section.card.grp'));
    expect(sections[1].querySelector('h2')!.textContent).toBe('Matched');
    expect(rowsOf(sections[1])).toEqual(['Alder Freight', 'Cardew Ltd']);
    const counts = sections.map((s) => Number(s.querySelector('.card-head .pill')!.textContent));
    expect(counts).toEqual([2, 2]);
  });

  it('counts a record once however many times the other side points at it', () => {
    /*
     * Two payments point at the same invoice. An implementation that counted rows on the other
     * side instead of distinct matches would report three matched invoices out of four, which is
     * a number that cannot be true.
     */
    const { doc } = boot(SPEC);
    const matched = doc.querySelectorAll('section.card.grp')[1];
    expect(matched.querySelectorAll('tbody tr').length).toBe(2);
  });

  it('states both totals, so a viewer can see the sides are different sizes', () => {
    const { doc } = boot(SPEC);
    const tiles = Array.from(doc.querySelectorAll('.tile')).map((t) => ({
      n: Number(t.querySelector('.n')!.textContent),
      label: t.querySelector('strong')!.textContent,
    }));
    expect(tiles).toEqual([
      { n: 2, label: 'Not in Payments' },
      { n: 4, label: 'Invoices' },
      { n: 3, label: 'Payments' },
    ]);
  });

  it('marks the exceptions as needing attention, and not when there are none', () => {
    const { doc } = boot(SPEC);
    expect(doc.querySelectorAll('section.card.grp')[0].className).toContain('att');

    const settled = JSON.parse(JSON.stringify(SPEC));
    settled.entities.payment.rows.push({ id: 'p4', reference: 'BACS-9004', invoice_id: 'i2' });
    settled.entities.payment.rows.push({ id: 'p5', reference: 'BACS-9005', invoice_id: 'i4' });
    const after = boot(settled).doc.querySelectorAll('section.card.grp')[0];
    expect(after.className).not.toContain('att');
    expect(after.querySelector('.empty')!.textContent).toContain('Both sides agree');
  });

  it('treats a blank pointer as no match rather than as a match on nothing', () => {
    /*
     * A mutation survived the first version of this test, and the finding was the test.
     *
     * It gave a payment a null pointer and checked that all four invoices stayed unmatched. But
     * dropping the blank guard only files that payment under the key "null", and no invoice has
     * the id "null", so nothing observable changed and the guard looked pointless.
     *
     * The case where it actually bites is a blank pointer and a blank ID OF THE SAME SHAPE: both
     * land in the bucket `''` and an invoice nobody paid is reported reconciled. The first
     * attempt at this test paired a null pointer with an empty-string id, which are the keys
     * "null" and "", so they never met and the mutation survived a second time.
     */
    const blanked = JSON.parse(JSON.stringify(SPEC));
    blanked.entities.invoice.rows.push({ id: '', customer: 'Fenwick', amount: 90 });
    blanked.entities.payment.rows = [{ id: 'p1', reference: 'BACS-9001', invoice_id: '' }];
    const { doc } = boot(blanked);
    const sections = Array.from(doc.querySelectorAll('section.card.grp'));
    // Every invoice is unmatched, including the one with no id of its own.
    expect(Number(sections[0].querySelector('.card-head .pill')!.textContent)).toBe(5);
    expect(rowsOf(sections[0])).toContain('Fenwick');
    expect(Number(sections[1].querySelector('.card-head .pill')!.textContent)).toBe(0);
  });

  it('falls back to a list, LOUDLY, when the other side does not point back', () => {
    /*
     * The ref is the entire basis of the comparison. Without one there are not two records of a
     * shared truth, there are two unrelated tables, and drawing them as a reconciliation would
     * assert a relationship the data model never stated.
     */
    const unrelated = JSON.parse(JSON.stringify(SPEC));
    unrelated.entities.payment.fields[1] = { key: 'invoice_id', label: 'Invoice', type: 'text' };
    const { doc, warnings } = boot(unrelated);
    expect(doc.querySelectorAll('section.card.grp').length).toBe(0);
    expect(doc.querySelector('table')).not.toBeNull();
    expect(warnings.join(' ')).toContain('pointing at');
  });

  it('falls back when the ref points at some other record entirely', () => {
    const elsewhere = JSON.parse(JSON.stringify(SPEC));
    elsewhere.entities.payment.fields[1].ref = 'payment';
    const { doc, warnings } = boot(elsewhere);
    expect(doc.querySelectorAll('section.card.grp').length).toBe(0);
    expect(warnings.join(' ')).toContain('pointing at');
  });

  it('falls back when the other side named does not exist', () => {
    const missing = JSON.parse(JSON.stringify(SPEC));
    missing.screens.ledger.against = 'settlement';
    const { doc, warnings } = boot(missing);
    expect(doc.querySelectorAll('section.card.grp').length).toBe(0);
    expect(warnings.join(' ')).toContain('settlement');
  });
});
