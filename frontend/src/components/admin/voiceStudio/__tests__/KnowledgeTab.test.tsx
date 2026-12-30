import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import KnowledgeTab from '../KnowledgeTab';

const mockApi = { listKnowledgeSources: jest.fn(), listKnowledgeEntries: jest.fn(), createKnowledgeSource: jest.fn(), addKnowledgeEntry: jest.fn(), changeKnowledgeEntry: jest.fn(), latestKnowledgeImport: jest.fn() };
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  listKnowledgeSources: (...a: unknown[]) => mockApi.listKnowledgeSources(...a),
  listKnowledgeEntries: (...a: unknown[]) => mockApi.listKnowledgeEntries(...a),
  createKnowledgeSource: (...a: unknown[]) => mockApi.createKnowledgeSource(...a),
  addKnowledgeEntry: (...a: unknown[]) => mockApi.addKnowledgeEntry(...a),
  changeKnowledgeEntry: (...a: unknown[]) => mockApi.changeKnowledgeEntry(...a),
  latestKnowledgeImport: (...a: unknown[]) => mockApi.latestKnowledgeImport(...a),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); Object.values(mockApi).forEach((m) => m.mockReset()); mockApi.latestKnowledgeImport.mockResolvedValue(null); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
const $ = <T extends Element>(s: string) => host.querySelector(s) as T;
const text = (s: string) => host.querySelector(s)?.textContent ?? '';
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!; act(() => { set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
const submit = async (label: string) => { await act(async () => { (host.querySelector(`form[aria-label="${label}"]`) as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await settle(); };
const ENTRY = { id: 'e1', source_key: 'policies', title: 'Refund window', content: 'Full refund within 14 days.', status: 'active', updated_at: '' };

describe('KnowledgeTab (AB3.2)', () => {
  it('lists sources and the selected source\'s answers', async () => {
    mockApi.listKnowledgeSources.mockResolvedValue([{ source_key: 'policies', name: 'Program policies', brand_slug: 'colaberry', entries: 1 }]);
    mockApi.listKnowledgeEntries.mockResolvedValue([ENTRY]);
    await act(async () => { root.render(<KnowledgeTab />); }); await settle();
    expect(mockApi.listKnowledgeEntries).toHaveBeenCalledWith('policies');
    expect(text('[data-testid="kb-entries"]')).toContain('Full refund within 14 days.');
  });

  it('creates a source with a key made from its name, and adds an answer to it', async () => {
    mockApi.listKnowledgeSources.mockResolvedValue([]);
    mockApi.listKnowledgeEntries.mockResolvedValue([]);
    mockApi.createKnowledgeSource.mockResolvedValue({ created: true });
    await act(async () => { root.render(<KnowledgeTab />); }); await settle();
    type($('#kb-new'), 'Program Policies 2027');
    await submit('New knowledge source');
    expect(mockApi.createKnowledgeSource).toHaveBeenCalledWith('program_policies_2027', 'Program Policies 2027');
    type($('#kb-title'), 'Refund window'); type($('#kb-content'), 'Full refund within 14 days.');
    mockApi.addKnowledgeEntry.mockResolvedValue(undefined);
    await submit('Add an answer');
    expect(mockApi.addKnowledgeEntry).toHaveBeenCalledWith('program_policies_2027', 'Refund window', 'Full refund within 14 days.');
    expect(text('[data-testid="kb-msg"]')).toContain('The next call of an agent using this source can find it.');
    // Another answer under a title already in use is refused by the server (409) and explained, not duplicated.
    type($('#kb-title'), 'Refund window'); type($('#kb-content'), 'Something else.');
    mockApi.addKnowledgeEntry.mockRejectedValueOnce({ response: { status: 409, data: { error: 'EntryTitleTaken' } } });
    await submit('Add an answer');
    expect(text('[data-testid="kb-msg"]')).toContain('already has an active answer with that title');
  });

  it('retires an answer, and a scoped admin is told it needs a full administrator', async () => {
    mockApi.listKnowledgeSources.mockResolvedValue([{ source_key: 'policies', name: 'Program policies', brand_slug: 'colaberry', entries: 1 }]);
    mockApi.listKnowledgeEntries.mockResolvedValue([ENTRY]);
    mockApi.changeKnowledgeEntry.mockResolvedValueOnce(undefined);
    await act(async () => { root.render(<KnowledgeTab />); }); await settle();
    await act(async () => { (Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Retire') as HTMLButtonElement).click(); }); await settle();
    expect(mockApi.changeKnowledgeEntry).toHaveBeenCalledWith('policies', 'e1', { status: 'retired' });
    expect(text('[data-testid="kb-msg"]')).toContain('calls no longer use it');
    mockApi.changeKnowledgeEntry.mockRejectedValueOnce({ response: { status: 403 } });
    await act(async () => { (Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Retire') as HTMLButtonElement).click(); }); await settle();
    expect(text('[data-testid="kb-msg"]')).toBe('Changing knowledge needs a full administrator.');
  });

  it('edits an existing answer in place; the next call uses the new wording', async () => {
    mockApi.listKnowledgeSources.mockResolvedValue([{ source_key: 'policies', name: 'Program policies', brand_slug: 'colaberry', entries: 1 }]);
    mockApi.listKnowledgeEntries.mockResolvedValue([ENTRY]);
    mockApi.changeKnowledgeEntry.mockResolvedValue(undefined);
    await act(async () => { root.render(<KnowledgeTab />); }); await settle();
    await act(async () => { (Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Edit') as HTMLButtonElement).click(); }); await settle();
    type($('#kb-edit-content-e1'), 'Full refund within 30 days of enrolling.');
    await act(async () => { (Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Save') as HTMLButtonElement).click(); }); await settle();
    expect(mockApi.changeKnowledgeEntry).toHaveBeenCalledWith('policies', 'e1', { title: 'Refund window', content: 'Full refund within 30 days of enrolling.' });
    expect(text('[data-testid="kb-msg"]')).toContain('The next call uses the new wording.');
  });

  it('passes axe', async () => {
    mockApi.listKnowledgeSources.mockResolvedValue([{ source_key: 'policies', name: 'Program policies', brand_slug: 'colaberry', entries: 1 }]);
    mockApi.listKnowledgeEntries.mockResolvedValue([ENTRY]);
    await act(async () => { root.render(<KnowledgeTab />); }); await settle();
    expect((await axe.run(host)).violations).toEqual([]);
  });
});
