/**
 * The capability candidate card: the first screen in the product that can put a row on the list
 * `L0-CHOOSE` picks from.
 *
 * The thing worth testing is not that it renders a table. It is that it cannot lie about three
 * things, each of which this programme has got wrong before:
 *
 *   1. An empty list must read as "nobody has proposed anything", never as broken. The server
 *      sends the sentence; this card must print it rather than paraphrase it.
 *   2. A row that was ALREADY on the list comes back 200 with `created: false`. That is not a
 *      failure and must not be rendered as one.
 *   3. A new row is `unchecked`. The card must not imply the product can do it.
 *
 * TEST STYLE: this repo has no `@testing-library/react`. The frontend suites drive React through
 * `createRoot` and `act` directly, and this matches that idiom rather than adding a dependency in
 * passing.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import * as fs from 'fs';
import * as path from 'path';

jest.mock('../../../../services/myCandidatesApi', () => ({
  fetchMyCandidates: jest.fn(),
  createMyCandidate: jest.fn(),
  CANDIDATE_TITLE_MIN: 3,
  CANDIDATE_TITLE_MAX: 300,
  CANDIDATE_NOTE_MAX: 2000,
  // Mirrored rather than stubbed to the fallback: a mock that always returned the fallback would
  // make the "renders the server's own refusal" test pass without the code doing anything.
  errorMessage: (e: unknown, fallback: string) => (
    (e as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback
  ),
}));

jest.mock('../../shell', () => ({
  SectionCard: ({ title, children }: { title?: string; children?: React.ReactNode }) => (
    <section><h2>{title}</h2>{children}</section>
  ),
}));

import CandidateBoardCard from '../CandidateBoardCard';
import * as api from '../../../../services/myCandidatesApi';

const fetchMine = api.fetchMyCandidates as jest.Mock;
const create = api.createMyCandidate as jest.Mock;
const SRC = path.join(__dirname, '..', 'CandidateBoardCard.tsx');

let container: HTMLDivElement;
let root: Root;

function step(over: Record<string, unknown> = {}) {
  return {
    stage: 'proposed',
    turn: 'builder',
    action: 'Run it past the product and record what it said.',
    blocked_reason: null,
    artifact_path: 'docs/candidates/some-slug.md',
    ...over,
  };
}

function candidate(over: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    domain_key: 'marketing',
    title: 'Check one piece of content against the brand rules',
    source: 'manager',
    source_note: null,
    product_state: 'unchecked',
    matched_feature_key: null,
    proven_by_hand_at: null,
    screen_request_id: null,
    screen_request_status: null,
    tool_request_id: null,
    tool_request_status: null,
    step: step(),
    ...over,
  };
}

function payload(over: Record<string, unknown> = {}) {
  const candidates = (over.candidates as unknown[]) ?? [candidate()];
  return {
    caller_email: 'someone@colaberry.com',
    candidates,
    scoped_to_domains: ['marketing'],
    reason: `${candidates.length} candidates across 1 domain you own.`,
    ...over,
  };
}

async function render() {
  await act(async () => { root.render(<CandidateBoardCard />); });
}
const text = () => container.textContent ?? '';
const byId = <T extends HTMLElement>(id: string) => container.querySelector(`#${id}`) as T;
const addButton = () => Array.from(container.querySelectorAll('button'))
  .find((b) => (b.textContent ?? '').includes('Add to the list')) as HTMLButtonElement;

/**
 * React keeps its own record of an input's value, so assigning `el.value = x` directly leaves
 * that record stale and the change event then reports the OLD value. The fix is to write through
 * the prototype's own setter, which is what `AdminMyDomainPage.agentName.test.tsx` already does
 * for the same reason. A first draft of this file did the naive assignment and every typed
 * assertion below read an empty string.
 */
async function type(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    // A select reports through `change`; a text input through `input`. Both are dispatched so one
    // helper serves both, and React ignores the one that does not apply.
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function click(el: Element) {
  await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

beforeEach(() => {
  fetchMine.mockReset();
  create.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

describe('loading, failure and owns-nothing are three different states', () => {
  it('shows a loading state before the request settles', async () => {
    fetchMine.mockReturnValue(new Promise(() => { /* never resolves */ }));
    await render();
    expect(text()).toContain('Loading your candidate list');
  });

  it('a failure says so, and says it with the server\'s words', async () => {
    fetchMine.mockRejectedValue({ response: { data: { error: 'Could not read candidate state.' } } });
    await render();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(text()).toContain('Could not read candidate state.');
  });

  it('owning no domain shows the server reason and is NOT an error', async () => {
    fetchMine.mockResolvedValue(payload({
      candidates: [],
      scoped_to_domains: [],
      reason: 'You are not recorded as the manager or the builder of any domain.',
    }));
    await render();
    expect(text()).toContain('not recorded as the manager or the builder');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    // Nothing to add to, so no form.
    expect(addButton()).toBeUndefined();
  });

  it('an empty list in a domain you DO own still offers the form', async () => {
    fetchMine.mockResolvedValue(payload({
      candidates: [],
      reason: 'No candidates have been put on the list yet for marketing.',
    }));
    await render();
    expect(text()).toContain('No candidates have been put on the list yet');
    expect(addButton()).not.toBeUndefined();
  });
});

describe('it renders the server\'s own account of each row', () => {
  it('shows the title, the stage and what happens next', async () => {
    fetchMine.mockResolvedValue(payload());
    await render();
    expect(text()).toContain('Check one piece of content against the brand rules');
    expect(text()).toContain('proposed');
    expect(text()).toContain('Run it past the product and record what it said.');
  });

  it('never hides why a builder cannot move', async () => {
    fetchMine.mockResolvedValue(payload({
      candidates: [candidate({
        step: step({ stage: 'platform_owed', blocked_reason: 'The product cannot do this yet.' }),
      })],
    }));
    await render();
    expect(text()).toContain('The product cannot do this yet.');
  });

  it('CHANGES what it says when the server changes the reason', async () => {
    // Positive control for the verbatim tests: the sentence is passed through, not baked in.
    fetchMine.mockResolvedValue(payload({ reason: 'Something else entirely.' }));
    await render();
    expect(text()).toContain('Something else entirely.');
    expect(text()).not.toContain('candidates across 1 domain');
  });

  it('hardcodes no count and no domain name, asserted against its own source', async () => {
    const code = fs.readFileSync(SRC, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    for (const forbidden of ['marketing', 'curriculum', 'admissions', 'learner_success', '503']) {
      expect(code.toLowerCase()).not.toContain(forbidden);
    }
  });

  it('POSITIVE CONTROL: the hardcode detector fires on text that does contain a domain', () => {
    expect('const d = "marketing";'.toLowerCase()).toContain('marketing');
  });
});

describe('adding a candidate', () => {
  it('refuses to submit a title shorter than the server would accept', async () => {
    fetchMine.mockResolvedValue(payload());
    await render();
    await type(byId<HTMLInputElement>('cand-title'), 'ab');
    expect(addButton().disabled).toBe(true);
    expect(text()).toContain('at least 3 characters');
    expect(create).not.toHaveBeenCalled();
  });

  it('sends the trimmed title, the owned domain and source "manager"', async () => {
    fetchMine.mockResolvedValue(payload());
    create.mockResolvedValue({ created: true, id: 'c2', note: 'On the list.' });
    await render();
    await type(byId<HTMLInputElement>('cand-title'), '  Triage one community question  ');
    await click(addButton());
    expect(create).toHaveBeenCalledWith({
      domain_key: 'marketing',
      title: 'Triage one community question',
      source: 'manager',
      source_note: null,
    });
  });

  it('says plainly that the row arrives unchecked', async () => {
    fetchMine.mockResolvedValue(payload());
    await render();
    expect(text()).toContain('It arrives unchecked');
  });

  /**
   * The idempotency case, and the reason it is a test rather than a note. `createCandidate` is a
   * `findOrCreate` on `(domain_key, title)`, so submitting the same title twice answers 200 with
   * `created: false` instead of inserting a second row or raising a unique-constraint 500. A card
   * that rendered that as a failure would teach the person their work did not land when it had.
   */
  it('treats "already on the list" as information, not as a failure', async () => {
    fetchMine.mockResolvedValue(payload());
    create.mockResolvedValue({
      created: false,
      id: 'c1',
      note: 'Already on the list for this domain, so nothing changed.',
    });
    await render();
    await type(byId<HTMLInputElement>('cand-title'), 'Check one piece of content');
    await click(addButton());
    expect(text()).toContain('Already on the list for this domain');
    // The title is kept, so the person can see what they submitted and edit it.
    expect(byId<HTMLInputElement>('cand-title').value).toBe('Check one piece of content');
  });

  it('clears the title only when a row was actually created', async () => {
    fetchMine.mockResolvedValue(payload());
    create.mockResolvedValue({ created: true, id: 'c2', note: 'On the list.' });
    await render();
    await type(byId<HTMLInputElement>('cand-title'), 'Draft one reply for review');
    await click(addButton());
    expect(text()).toContain('On the list.');
    expect(byId<HTMLInputElement>('cand-title').value).toBe('');
  });

  it('renders the server\'s refusal when the domain is not the caller\'s', async () => {
    fetchMine.mockResolvedValue(payload());
    create.mockRejectedValue({
      response: { data: { error: 'No such candidate in a domain you own.' } },
    });
    await render();
    await type(byId<HTMLInputElement>('cand-title'), 'Something in another domain');
    await click(addButton());
    expect(text()).toContain('No such candidate in a domain you own.');
  });

  it('a failed re-read after a successful add does not erase the success', async () => {
    fetchMine.mockResolvedValueOnce(payload());
    create.mockResolvedValue({ created: true, id: 'c2', note: 'On the list.' });
    // The re-read fails. The add already landed, so the list must stay and the note must stand.
    fetchMine.mockRejectedValueOnce(new Error('network died'));
    await render();
    await type(byId<HTMLInputElement>('cand-title'), 'Draft one reply for review');
    await click(addButton());
    expect(text()).toContain('On the list.');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('offers no domain picker when the caller owns exactly one', async () => {
    fetchMine.mockResolvedValue(payload());
    await render();
    expect(byId('cand-domain')).toBeNull();
  });

  it('offers a picker, defaulted to the first, when the caller owns several', async () => {
    fetchMine.mockResolvedValue(payload({ scoped_to_domains: ['executive', 'platform'] }));
    create.mockResolvedValue({ created: true, id: 'c3', note: 'On the list.' });
    await render();
    const select = byId<HTMLSelectElement>('cand-domain');
    expect(select).not.toBeNull();
    expect(select.value).toBe('executive');
    await type(select, 'platform');
    await type(byId<HTMLInputElement>('cand-title'), 'Judge one timer');
    await click(addButton());
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ domain_key: 'platform' }));
  });
});
