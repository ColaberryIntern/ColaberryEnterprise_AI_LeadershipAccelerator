/**
 * EP2.2 Proposal room (client): the current version with its documents and history; questions with our replies;
 * a contributor asks about a section (one key per question, a new key after success); only an admin sees the
 * accept form, which needs name, title and the tick and sends the version shown; an accepted proposal shows who
 * accepted it and no form; a viewer only reads; nothing shared yet shows a calm empty state.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockGet = jest.fn();
const mockAsk = jest.fn();
const mockAccept = jest.fn();
const mockDownload = jest.fn();
jest.mock('../../../../services/clientProposalApi', () => ({
  getProposal: (...a: unknown[]) => mockGet(...a), askAboutSection: (...a: unknown[]) => mockAsk(...a), acceptProposal: (...a: unknown[]) => mockAccept(...a),
}));
jest.mock('../../../../services/clientPortalApi', () => ({ downloadClientFile: (...a: unknown[]) => mockDownload(...a) }));
// The decisions block (EP2.4) has its own tests; here it has nothing to show.
jest.mock('../../../../services/clientDecisionApi', () => ({ getDecisions: () => Promise.resolve({ waiting: [], log: [], canAnswer: false }), answerDecision: jest.fn() }));

// eslint-disable-next-line import/first
import ProposalScreen from '../ProposalScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROPOSAL = {
  id: 'p3', version: 3, title: 'AI estimating pilot', summary: 'Scope, agents, data, success measures', sections: ['Scope', 'Payment milestones'],
  documents: [{ fileId: 'f1', label: 'Technical proposal', name: 'technical-v3.pdf' }],
  comments: [{ id: 'c1', section: 'Payment milestones', body: 'Can the second payment move to after testing?', author: 'Jordan Lee', at: '2026-11-20T01:00:00Z',
    replies: [{ id: 'r1', body: 'Yes, updated in v3.', author: 'William', byClient: false, at: '2026-11-20T02:00:00Z' }] }],
  acceptance: null,
};
const screen = (over: Record<string, unknown> = {}) => ({ proposal: PROPOSAL, history: [{ version: 3, at: '2026-11-20T00:00:00Z' }, { version: 2, at: '2026-11-17T00:00:00Z' }], canComment: true, canAccept: true, ...over });

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<ProposalScreen company="Northline Glass" />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement | undefined;
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { mockGet.mockResolvedValue(screen()); mockAsk.mockResolvedValue(undefined); mockAccept.mockResolvedValue(undefined); mockDownload.mockResolvedValue(undefined); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); });

describe('EP2.2 ProposalScreen', () => {
  it('shows the current version, its documents (download), history and the question thread with our reply', async () => {
    await render();
    expect(q('[data-testid="proposal-card"]')!.textContent).toContain('v3 · current');
    expect(q('[data-testid="proposal-history"]')!.textContent).toMatch(/^v2 .* · v3 /);
    await act(async () => { (q('[data-testid="proposal-doc"] button') as HTMLButtonElement).click(); });
    expect(mockDownload).toHaveBeenCalledWith('f1', 'technical-v3.pdf');
    expect(q('[data-testid="proposal-thread"]')!.textContent).toContain('William replied: Yes, updated in v3.');
  });

  it('asking about a section sends section, text and a key; a new key after success', async () => {
    await render();
    const sel = q('[data-testid="ask-form"] select') as HTMLSelectElement;
    await act(async () => { sel.value = 'Payment milestones'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { type(q('[data-testid="ask-form"] textarea') as HTMLTextAreaElement, 'Is testing two weeks?'); });
    await act(async () => { button('Ask about this section')!.click(); });
    await settle();
    await act(async () => { type(q('[data-testid="ask-form"] textarea') as HTMLTextAreaElement, 'Another'); });
    await act(async () => { button('Ask about this section')!.click(); });
    await settle();
    expect(mockAsk.mock.calls[0].slice(0, 3)).toEqual(['p3', 'Payment milestones', 'Is testing two weeks?']);
    expect(mockAsk.mock.calls[0][3]).not.toBe(mockAsk.mock.calls[1][3]);
  });

  it('accepting needs name, title and the tick, and sends the version shown', async () => {
    await render();
    expect(button('Accept proposal')!.disabled).toBe(true);
    await act(async () => { type(q('[aria-label="Your full name"]') as HTMLInputElement, 'Jordan Lee'); });
    await act(async () => { type(q('[aria-label="Your title"]') as HTMLInputElement, 'COO'); });
    expect(button('Accept proposal')!.disabled).toBe(true);
    expect(q('[data-testid="accept-form"]')!.textContent).toContain('on behalf of Northline Glass');
    await act(async () => { (q('[data-testid="accept-form"] input[type="checkbox"]') as HTMLInputElement).click(); });
    await act(async () => { button('Accept proposal')!.click(); });
    await settle();
    expect(mockAccept).toHaveBeenCalledWith('p3', 'Jordan Lee', 'COO', 3);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('accept refused 409 (a newer version was published): says why, loads the new version, and the tick must be given again', async () => {
    const V4 = { ...PROPOSAL, id: 'p4', version: 4, sections: ['Scope v4'] };
    mockAccept.mockRejectedValueOnce({ response: { status: 409, data: { error: 'A newer version has been published. Please review it first.' } } });
    mockGet.mockResolvedValueOnce(screen()).mockResolvedValueOnce(screen({ proposal: V4 }));
    await render();
    await act(async () => { type(q('[aria-label="Your full name"]') as HTMLInputElement, 'Jordan Lee'); });
    await act(async () => { type(q('[aria-label="Your title"]') as HTMLInputElement, 'COO'); });
    await act(async () => { (q('[data-testid="accept-form"] input[type="checkbox"]') as HTMLInputElement).click(); });
    await act(async () => { button('Accept proposal')!.click(); });
    await settle();
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(q('[data-testid="accept-form"]')!.textContent).toContain('A newer version has been published');
    expect(q('[data-testid="accept-form"] h2')!.textContent).toBe('Accept version 4');
    expect((q('[data-testid="accept-form"] input[type="checkbox"]') as HTMLInputElement).checked).toBe(false);
    // The ask form now ASKS about v4's sections, never v3's (submitting proves the form's state, not just the DOM select,
    // which would fall back to its first option anyway: verifier attempt 2).
    await act(async () => { type(q('[data-testid="ask-form"] textarea') as HTMLTextAreaElement, 'Does v4 change testing?'); });
    await act(async () => { button('Ask about this section')!.click(); });
    await settle();
    expect(mockAsk.mock.calls[0].slice(0, 3)).toEqual(['p4', 'Scope v4', 'Does v4 change testing?']);
  });

  it('a question from an earlier version stays, labelled with its version', async () => {
    mockGet.mockResolvedValueOnce(screen({ proposal: { ...PROPOSAL, comments: [{ ...PROPOSAL.comments[0], id: 'c0', version: 2 }] } }));
    await render();
    expect(q('[data-testid="proposal-thread"]')!.textContent).toContain('(v2)');
  });

  it('accepted: who and when, no form; a viewer reads only; nothing shared: empty state', async () => {
    mockGet.mockResolvedValueOnce(screen({ proposal: { ...PROPOSAL, acceptance: { signerName: 'Jordan Lee', signerTitle: 'COO', acceptedAt: '2026-11-21T15:00:00Z' } }, canAccept: false }));
    await render();
    expect(q('[data-testid="proposal-accepted"]')!.textContent).toContain('Version 3 accepted by Jordan Lee, COO');
    expect(q('[data-testid="accept-form"]')).toBeNull();
    act(() => root?.unmount()); container.remove();
    mockGet.mockResolvedValueOnce(screen({ canComment: false, canAccept: false }));
    await render();
    expect(q('[data-testid="ask-form"]')).toBeNull();
    expect(q('[data-testid="accept-note"]')).not.toBeNull();
    act(() => root?.unmount()); container.remove();
    mockGet.mockResolvedValueOnce({ proposal: null, history: [], canComment: false, canAccept: false });
    await render();
    expect(q('[data-testid="proposal-empty"]')).not.toBeNull();
  });
});
