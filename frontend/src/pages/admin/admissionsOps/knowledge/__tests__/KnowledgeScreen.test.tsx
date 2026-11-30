import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import KnowledgeScreen, { showDate, versionNote } from '../KnowledgeScreen';
import { addDocument, getKnowledge, getVersions, searchKnowledge, type KnowledgeOverview } from '../../../../../services/admissionsOpsKnowledgeApi';

jest.mock('../../../../../services/admissionsOpsKnowledgeApi', () => ({ getKnowledge: jest.fn(), getVersions: jest.fn(), addDocument: jest.fn(), searchKnowledge: jest.fn() }));
const m = { getKnowledge, getVersions, addDocument, searchKnowledge } as unknown as Record<string, jest.Mock>;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const DATA: KnowledgeOverview = {
  today: '2026-12-02',
  documents: [
    { doc_key: 'withdrawals', title: 'Withdrawals and cancellations', kind: 'policy', area: 'Payment and contract', channel: null,
      current: { version: 2, effective_on: '2026-06-01' }, latest: { version: 3, status: 'under_review', effective_on: '2026-12-15' } },
    { doc_key: 'metrics', title: 'Metric definitions', kind: 'policy', area: 'Reporting', channel: null, current: null, latest: { version: 1, status: 'draft', effective_on: '2026-12-01' } },
    { doc_key: 'failed-payment', title: 'Failed payment notice', kind: 'template', area: 'Payments', channel: 'Email and text', current: { version: 1, effective_on: '2026-01-01' }, latest: { version: 1, status: 'approved', effective_on: '2026-01-01' } },
  ],
  findings: [{ id: 'f1', enterprise_ref: 'e-1', subject_label: 'Renee Okafor', conclusion: 'Contract cancelled by TFC; academics active', open_questions: ['Has TFC charged off?'], created_by: 'a', created_at: '2026-12-01T00:00:00.000Z' }],
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); m.getKnowledge.mockResolvedValue(DATA); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async () => {
  await act(async () => { root.render(<MemoryRouter><KnowledgeScreen /></MemoryRouter>); });
  for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
};
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); };
const type = async (id: string, value: string, proto: typeof HTMLInputElement.prototype | typeof HTMLTextAreaElement.prototype | typeof HTMLSelectElement.prototype = HTMLInputElement.prototype) => act(async () => {
  const el = q(id) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(proto === HTMLSelectElement.prototype ? 'change' : 'input', { bubbles: true }));
});

describe('AO5.4 Knowledge screen', () => {
  it('each document says which version is in effect and what a newer version is waiting for', async () => {
    await mount();
    expect(q('doc-note-withdrawals')?.textContent).toBe(`v2, in effect from ${showDate('2026-06-01')}. v3: Under review.`);
    expect(q('doc-note-metrics')?.textContent).toBe('No approved version in effect. v1: Draft.');
    expect(q('doc-note-failed-payment')?.textContent).toBe(`v1, in effect from ${showDate('2026-01-01')}.`);
    expect(q('knowledge-template')?.textContent).toContain('Email and text');
    expect(q('knowledge-findings')?.textContent).toContain('Renee Okafor: Contract cancelled by TFC; academics active');
  });
  it('an approved version with a future date reads as taking effect then, not as current', () => {
    expect(versionNote({ ...DATA.documents[0], latest: { version: 3, status: 'approved', effective_on: '2026-12-15' } }, '2026-12-02')).toBe(`v2, in effect from ${showDate('2026-06-01')}. v3: takes effect ${showDate('2026-12-15')}.`);
  });
  it('a lookup cites the version and date, or says not known', async () => {
    m.searchKnowledge.mockResolvedValue({ known: true, matches: [{ doc_key: 'withdrawals', title: 'Withdrawals and cancellations', version: 2, effective_on: '2026-06-01', excerpt: 'must be in writing' }] });
    await mount();
    await type('knowledge-q', 'withdrawal writing');
    await act(async () => { (q('knowledge-search') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    expect(q('knowledge-found')?.textContent).toBe(`Withdrawals and cancellations, v2, in effect from ${showDate('2026-06-01')}: must be in writing`);
    m.searchKnowledge.mockResolvedValue({ known: false, answer: 'not known' });
    await act(async () => { (q('knowledge-search') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    expect(q('knowledge-not-known')?.textContent).toBe('Not known: no current approved document says this.');
  });
  it('a new version keeps the document key; a refusal shows the server reason', async () => {
    m.addDocument.mockRejectedValue({ response: { data: { error: 'Only leadership approves a version. Save it as a draft or for review.' } } });
    await mount();
    await act(async () => { (q('new-version-withdrawals') as HTMLButtonElement).click(); });
    await type('kf-area', 'Payment and contract'); await type('kf-date', '2026-12-15'); await type('kf-body', 'v3 text', HTMLTextAreaElement.prototype);
    await type('kf-status', 'approved', HTMLSelectElement.prototype);
    await act(async () => { (q('knowledge-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    expect(m.addDocument).toHaveBeenCalledWith({ doc_key: 'withdrawals', kind: 'policy', title: 'Withdrawals and cancellations', area: 'Payment and contract', effective_on: '2026-12-15', status: 'approved', body: 'v3 text' });
    expect(q('kf-error')?.textContent).toBe('Only leadership approves a version. Save it as a draft or for review.');
  });
  it('history lists every version, newest first', async () => {
    m.getVersions.mockResolvedValue([
      { doc_key: 'withdrawals', kind: 'policy', title: 'W', area: 'P', version: 2, effective_on: '2026-06-01', status: 'approved', body: 'v2', channel: null, created_by: 'ali' },
      { doc_key: 'withdrawals', kind: 'policy', title: 'W', area: 'P', version: 1, effective_on: '2026-01-01', status: 'approved', body: 'v1', channel: null, created_by: 'ali' },
    ]);
    await mount();
    await act(async () => { (host.querySelector('[data-testid="doc-withdrawals"] button') as HTMLButtonElement).click(); });
    await flush();
    expect([...q('history-withdrawals')!.querySelectorAll('li')].map((li) => li.textContent?.slice(0, 2))).toEqual(['v2', 'v1']);
  });
});
