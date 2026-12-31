import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import KnowledgeImportPanel from '../KnowledgeImportPanel';

const mockApi = { startKnowledgeImport: jest.fn(), latestKnowledgeImport: jest.fn(), applyKnowledgeImport: jest.fn() };
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  startKnowledgeImport: (...a: unknown[]) => mockApi.startKnowledgeImport(...a),
  latestKnowledgeImport: (...a: unknown[]) => mockApi.latestKnowledgeImport(...a),
  applyKnowledgeImport: (...a: unknown[]) => mockApi.applyKnowledgeImport(...a),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); Object.values(mockApi).forEach((m) => m.mockReset()); });
afterEach(() => { act(() => root.unmount()); host.remove(); jest.useRealTimers(); });
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
const text = (s: string) => host.querySelector(s)?.textContent ?? '';
const type = (el: HTMLInputElement, v: string) => { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!; act(() => { set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
const button = (label: RegExp) => [...host.querySelectorAll('button')].find((b) => label.test(b.textContent ?? '')) as HTMLButtonElement;

const draft = (id: string, title: string, state: 'new' | 'changed' | 'same', applied = false, flags: string[] = []) => ({ id: id.repeat(16), title, content: `${title} answer.`, url: 'https://www.mavis.com/services', state, entryId: state === 'new' ? null : 'e', applied, flags });
const READY = {
  id: 'imp-1', url: 'https://www.mavis.com/', state: 'ready', errorClass: null, pages: [{ url: 'https://www.mavis.com/', title: 'Home' }, { url: 'https://www.mavis.com/services', title: 'Services' }],
  failedPages: 1, dropped: 2, createdAt: '', drafts: [draft('a', 'Oil change price', 'new'), draft('b', 'Hours', 'changed'), draft('c', 'Shop name', 'same'), draft('d', 'Warranty', 'new', true)],
};
const FLAGGED = { ...READY, drafts: [...READY.drafts, draft('e', 'Business hours', 'new', false, ['"24/7" is not on its page.']), draft('f', 'Brake special', 'new')] };
const expandAll = () => act(() => { button(/Expand all/).click(); });
const group = (id: string) => host.querySelector(`[data-testid="kb-group-${id}"]`) as HTMLElement;
const render = async (onApplied = jest.fn()) => { await act(async () => { root.render(<KnowledgeImportPanel sourceKey="demo_auto_shop" onApplied={onApplied} />); }); await settle(); return onApplied; };

describe('KnowledgeImportPanel', () => {
  it('starts an import for this source and shows that it is reading', async () => {
    mockApi.latestKnowledgeImport.mockResolvedValueOnce(null).mockResolvedValue({ ...READY, state: 'running', drafts: [] });
    mockApi.startKnowledgeImport.mockResolvedValue({ importId: 'imp-1', started: true });
    await render();
    type(host.querySelector('#kb-import-url') as HTMLInputElement, 'mavis.com');
    await act(async () => { (host.querySelector('form[aria-label="Import from a website"]') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await settle();
    expect(mockApi.startKnowledgeImport).toHaveBeenCalledWith('demo_auto_shop', 'mavis.com');
    expect(text('[data-testid="kb-import-running"]')).toContain('Reading https://www.mavis.com/');
    expect(button(/^Import$/).disabled).toBe(true); // no second run while one is reading
  });

  it('lists drafts not yet applied with their state and page; new and changed are ticked, same cannot be', async () => {
    mockApi.latestKnowledgeImport.mockResolvedValue(READY);
    await render();
    expect(text('[data-testid="kb-import-ready"]')).toContain('read 2 pages (1 could not be read), 4 drafts, 2 left out');
    expect(host.querySelectorAll('[data-testid="kb-import-drafts"] li')).toHaveLength(0); // topic groups start collapsed
    expandAll();
    const items = [...host.querySelectorAll('[data-testid="kb-import-drafts"] li')];
    // Grouped by topic in a fixed order: Prices & specials, Hours & locations, Booking & contact. Warranty is already applied.
    expect(items.map((li) => li.querySelector('strong')?.textContent)).toEqual(['Oil change price', 'Hours', 'Shop name']);
    expect(items.map((li) => (li.querySelector('input') as HTMLInputElement).checked)).toEqual([true, true, false]);
    expect((items[2].querySelector('input') as HTMLInputElement).disabled).toBe(true);
    expect(items[1].textContent).toContain('changes an answer');
    expect(items[0].querySelector('a')?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(button(/Approve 2 selected/)).toBeTruthy();
    const results = await axe.run(host, { rules: { region: { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  it('approves only the ticked drafts, reports the result and refreshes the answers', async () => {
    mockApi.latestKnowledgeImport.mockResolvedValue(READY);
    mockApi.applyKnowledgeImport.mockResolvedValue({ added: 1, changed: 0, unchanged: 0 });
    const onApplied = await render();
    expandAll();
    act(() => { (host.querySelector(`#kb-d-${'b'.repeat(16)}`) as HTMLInputElement).click(); }); // untick Hours
    await act(async () => { button(/Approve 1 selected/).click(); }); await settle();
    expect(mockApi.applyKnowledgeImport).toHaveBeenCalledWith('demo_auto_shop', 'imp-1', ['a'.repeat(16)]);
    expect(text('[data-testid="kb-import-msg"]')).toContain('1 added, 0 updated');
    expect(onApplied).toHaveBeenCalled();
  });

  it('explains a failed import in words, and a 403 on approve', async () => {
    mockApi.latestKnowledgeImport.mockResolvedValue({ ...READY, state: 'failed', errorClass: 'SiteUnreadable', drafts: [] });
    await render();
    expect(text('[data-testid="kb-import-failed"]')).toContain('could not be read');
    mockApi.latestKnowledgeImport.mockResolvedValue(READY);
    mockApi.applyKnowledgeImport.mockRejectedValue({ response: { status: 403 } });
    await act(async () => { root.render(<KnowledgeImportPanel key="2" sourceKey="demo_auto_shop" onApplied={jest.fn()} />); }); await settle();
    await act(async () => { button(/Approve 2 selected/).click(); }); await settle();
    expect(text('[data-testid="kb-import-msg"]')).toBe('Approving needs a full administrator.');
  });

  it('puts flagged drafts first, open and unticked, each with its reason; the summary counts them', async () => {
    mockApi.latestKnowledgeImport.mockResolvedValue(FLAGGED);
    await render();
    expect(text('[data-testid="kb-import-summary"]')).toContain('5 to review · 3 ticked · 1 need a look');
    const look = group('needs-a-look');
    expect(host.querySelector('[data-testid="kb-import-drafts"] section')).toBe(look); // first group
    expect(look.querySelector('button')?.getAttribute('aria-expanded')).toBe('true');
    expect(look.textContent).toContain('"24/7" is not on its page.');
    expect((look.querySelector(`#kb-d-${'e'.repeat(16)}`) as HTMLInputElement).checked).toBe(false);
    expect(group('prices-specials').querySelector('button')?.getAttribute('aria-expanded')).toBe('false');
    const results = await axe.run(host, { rules: { region: { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  it('ticks or unticks a whole group at once, never an "already there" draft', async () => {
    mockApi.latestKnowledgeImport.mockResolvedValue(FLAGGED);
    mockApi.applyKnowledgeImport.mockResolvedValue({ added: 2, changed: 0, unchanged: 0 });
    await render();
    const all = (id: string) => group(id).querySelector('input[aria-label^="Tick every answer"]') as HTMLInputElement;
    expect(all('prices-specials').checked).toBe(true); // Oil change price + Brake special, both ticked
    act(() => { all('prices-specials').click(); });
    expect(text('[data-testid="kb-import-summary"]')).toContain('1 ticked'); // only Hours left
    act(() => { all('needs-a-look').click(); });
    expect(all('booking-contact').disabled).toBe(true); // Shop name is already there
    await act(async () => { button(/Approve 2 selected/).click(); }); await settle();
    expect(mockApi.applyKnowledgeImport.mock.calls[0][2].sort()).toEqual(['b'.repeat(16), 'e'.repeat(16)]);
  });
});
