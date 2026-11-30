/**
 * The case file: a business built around one subject opens INSIDE a case, not on a table of them.
 *
 * `casefile` was the last operating model with no archetype. One subject gathers documents,
 * events and decisions over its life, so its question is never "what are the cases", it is
 * "where has this one got to" - and a list answers the wrong question, then makes the reader
 * click before the demo shows anything at all.
 *
 * The engine already drew this page. `detail` renders the facts panel, everything that points at
 * the record, and the log as what happened; nothing ever opened on it. So this archetype is a
 * ROUTE to an existing page plus a way between cases, deliberately not a second layout saying
 * the same thing in different markup.
 */
import { JSDOM, VirtualConsole } from './jsdomForTests';
import { demoKitFiles } from '../demoKit';
import { DEMO_KIT_ENGINE_PATH } from '../connectedDemoStory';

const ENGINE = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH)!.content;
const SPEC_TAG = '<script type="application/json" id="demo-spec">{}</script>';

const SPEC = {
  schema_version: 2,
  environment: 'demo',
  app: {
    name: 'Casework',
    descriptor: 'Carries every claim from the first call to the decision.',
    accent: '#C20E1E',
    persona: { name: 'Mo', role: 'Caseworker' },
    clock: 'Tuesday, 7:42 AM',
    log: { entity: 'note', time: 'at', actor: 'by', kind: 'actor_kind', text: 'text' },
  },
  nav: [{ group: 'Cases', items: [{ screen: 'casefile', label: 'Claim file', icon: 'doc' }] }],
  screens: {
    casefile: { type: 'casefile', title: 'Claim file', entity: 'claim' },
    claims: { type: 'list', title: 'Claims', entity: 'claim' },
    activity: { type: 'feed', title: 'Activity', entity: 'note', time: 'at', actor: 'by', kind: 'actor_kind', text: 'text' },
  },
  entities: {
    claim: {
      label: 'Claim',
      plural: 'Claims',
      title: 'reference',
      status: 'stage',
      columns: ['reference', 'stage'],
      fields: [
        { key: 'reference', label: 'Reference', type: 'text' },
        { key: 'opened_at', label: 'Opened', type: 'datetime' },
        { key: 'stage', label: 'Stage', type: 'enum', values: ['open', 'decided'], tones: { open: 'attention', decided: 'ok' } },
      ],
      rows: [
        { id: 'c1', reference: 'CL-4411', opened_at: '2026-01-02T09:00:00Z', stage: 'open' },
        { id: 'c2', reference: 'CL-4412', opened_at: '2026-01-03T09:00:00Z', stage: 'decided' },
      ],
    },
    document: {
      label: 'Document',
      plural: 'Documents',
      title: 'name',
      columns: ['name', 'claim_id'],
      fields: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'claim_id', label: 'Claim', type: 'ref', ref: 'claim' },
      ],
      rows: [
        { id: 'd1', name: 'Incident report', claim_id: 'c1' },
        { id: 'd2', name: 'Photographs', claim_id: 'c1' },
        { id: 'd3', name: 'Estimate', claim_id: 'c2' },
      ],
    },
    note: {
      label: 'Note',
      plural: 'Notes',
      title: 'text',
      columns: ['at', 'text'],
      fields: [
        { key: 'claim_id', label: 'Claim', type: 'ref', ref: 'claim' },
        { key: 'at', label: 'When', type: 'datetime' },
        { key: 'by', label: 'By', type: 'text' },
        { key: 'actor_kind', label: 'Who', type: 'who' },
        { key: 'text', label: 'What', type: 'text' },
      ],
      rows: [
        { id: 'n1', claim_id: 'c1', at: '7:10 AM', by: 'Intake agent', actor_kind: 'agent', text: 'Logged the first call.' },
        { id: 'n2', claim_id: 'c2', at: '7:20 AM', by: 'Mo', actor_kind: 'human', text: 'Decided and closed.' },
      ],
    },
  },
  events: [],
};

function boot(spec: unknown, hash = '#casefile') {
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

describe('the case file', () => {
  it('opens inside a case, with that case named as the heading', () => {
    const { doc } = boot(SPEC);
    expect(doc.querySelector('.head h1')!.textContent).toBe('CL-4411');
  });

  it('shows what gathered on this case, and only this case', () => {
    const { doc } = boot(SPEC);
    const docs = Array.from(doc.querySelectorAll('.card')).find(
      (c) => c.querySelector('h2')?.textContent === 'Documents',
    )!;
    const names = Array.from(docs.querySelectorAll('tbody tr')).map((tr) => tr.textContent!.trim());
    expect(names.join(' ')).toContain('Incident report');
    expect(names.join(' ')).toContain('Photographs');
    // CL-4412's estimate belongs to the other case and must not appear in this one.
    expect(names.join(' ')).not.toContain('Estimate');
  });

  it('renders the log as what happened, not as another table', () => {
    const { doc } = boot(SPEC);
    const happened = Array.from(doc.querySelectorAll('.card')).find(
      (c) => c.querySelector('h2')?.textContent === 'What happened',
    );
    expect(happened).toBeDefined();
    expect(happened!.querySelector('.feed li')!.textContent).toContain('Logged the first call');
  });

  it('offers a way to every other case, with the open one marked', () => {
    const { doc } = boot(SPEC);
    const links = Array.from(doc.querySelectorAll('.cases a'));
    expect(links.map((a) => a.textContent)).toEqual(['CL-4411', 'CL-4412']);
    expect(links[0].className).toBe('on');
    expect(links[1].className).toBe('');
    // And the way across is a real route, not a dead anchor.
    expect(links[1].getAttribute('href')).toBe('#claim-c2');
  });

  it('opens the case the spec names, not simply the first one', () => {
    const spec = JSON.parse(JSON.stringify(SPEC));
    spec.screens.casefile.subject = 'c2';
    const { doc } = boot(spec);
    expect(doc.querySelector('.head h1')!.textContent).toBe('CL-4412');
    expect(Array.from(doc.querySelectorAll('.cases a'))[1].className).toBe('on');
  });

  it('falls back to the first case when the named subject is not there', () => {
    // A stale id in a hand-edited spec must not produce a blank page.
    const spec = JSON.parse(JSON.stringify(SPEC));
    spec.screens.casefile.subject = 'c99';
    const { doc } = boot(spec);
    expect(doc.querySelector('.head h1')!.textContent).toBe('CL-4411');
  });

  it('draws no way across when there is only one case', () => {
    const spec = JSON.parse(JSON.stringify(SPEC));
    spec.entities.claim.rows = [spec.entities.claim.rows[0]];
    const { doc } = boot(spec);
    expect(doc.querySelectorAll('.cases').length).toBe(0);
    expect(doc.querySelector('.head h1')!.textContent).toBe('CL-4411');
  });

  it('falls back to a list, LOUDLY, when there is no case to open', () => {
    const spec = JSON.parse(JSON.stringify(SPEC));
    spec.entities.claim.rows = [];
    const { doc, warnings } = boot(spec);
    expect(warnings.join(' ')).toContain('no rows to open');
    expect(doc.querySelectorAll('.cases').length).toBe(0);
  });
});
