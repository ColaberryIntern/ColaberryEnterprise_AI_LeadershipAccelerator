/**
 * EP2.2 staff Proposal panel: a new version sends title, sections (one per line), documents picked from shared files
 * and a key; publishing is one PATCH and is locked once accepted; a reply and an internal note are one POST each and
 * the notes box says it is never shown to the client; an unexpected reply is this panel's error.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import StaffProposalsPanel from '../StaffProposalsPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'post' | 'patch', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/proposals`;
const P = { id: 'p1', version: 1, title: 'Pilot', sections: ['Scope'], documents: [], clientVisible: false, acceptance: null, notes: [{ id: 'n1', body: 'Floor is 90k', author: 'William' }],
  comments: [{ id: 'c1', section: 'Scope', body: 'Is IT included?', author: 'Jordan Lee', replies: [] }] };
const OVERVIEW = { proposals: [P], files: [{ id: 'f1', name: 'technical.pdf' }] };

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<StaffProposalsPanel clientId={ID} />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
function type(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { for (const f of Object.values(m)) f.mockReset().mockResolvedValue({ data: {} }); m.get.mockResolvedValue({ data: OVERVIEW }); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); });

describe('EP2.2 StaffProposalsPanel', () => {
  it('a new version sends title, sections, picked documents and a key', async () => {
    await render();
    await act(async () => { (q('#pdoc-f1') as HTMLInputElement).click(); });
    await act(async () => { button('Add version').click(); });
    await settle();
    const [url, body] = m.post.mock.calls[0];
    expect(url).toBe(BASE);
    expect(body).toMatchObject({ title: 'Pilot', sections: ['Scope'], documents: [{ fileId: 'f1', label: 'technical.pdf' }] });
    expect(body.clientKey).toMatch(/^pv-/);
  });

  it('publish is one PATCH; reply and internal note are one POST each; notes are labelled internal', async () => {
    await render();
    await act(async () => { (q('#pv-p1') as HTMLInputElement).click(); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/p1`, { clientVisible: true });
    await act(async () => { type(q('[aria-label="Reply to Jordan Lee"]') as HTMLInputElement, 'Yes, read only'); });
    await act(async () => { button('Reply').click(); });
    await settle();
    expect(m.post).toHaveBeenCalledWith(`${BASE}/p1/replies`, { parentId: 'c1', body: 'Yes, read only', clientKey: expect.stringMatching(/^pv-/) });
    expect(q('[data-testid="staff-proposal-notes"]')!.textContent).toContain('never shown to the client');
    await act(async () => { type(q('[aria-label="Internal note"]') as HTMLInputElement, 'Can go to 85k'); });
    await act(async () => { button('Add note').click(); });
    await settle();
    expect(m.post).toHaveBeenCalledWith(`${BASE}/p1/notes`, { body: 'Can go to 85k', clientKey: expect.stringMatching(/^pv-/) });
  });

  it('a failed reply keeps the typed text and retries with the SAME key; success clears it and the next reply gets a new key', async () => {
    m.post.mockRejectedValueOnce({ response: { data: { error: 'Network' } } });
    await render();
    const box = () => q('[aria-label="Reply to Jordan Lee"]') as HTMLInputElement;
    await act(async () => { type(box(), 'Yes'); });
    await act(async () => { button('Reply').click(); });
    await settle();
    expect(box().value).toBe('Yes');
    await act(async () => { button('Reply').click(); });
    await settle();
    expect(m.post.mock.calls[1][1].clientKey).toBe(m.post.mock.calls[0][1].clientKey);
    expect(box().value).toBe('');
    await act(async () => { type(box(), 'Another'); });
    await act(async () => { button('Reply').click(); });
    await settle();
    expect(m.post.mock.calls[2][1].clientKey).not.toBe(m.post.mock.calls[0][1].clientKey);
  });

  it('an accepted version cannot be unpublished from here; an unexpected reply is this panel\'s error', async () => {
    m.get.mockResolvedValueOnce({ data: { ...OVERVIEW, proposals: [{ ...P, clientVisible: true, acceptance: { signerName: 'Jordan Lee', signerTitle: 'COO', version: 1, acceptedAt: '2026-11-21T00:00:00Z' } }] } });
    await render();
    expect((q('#pv-p1') as HTMLInputElement).disabled).toBe(true);
    expect(q('[data-testid="staff-proposal"]')!.textContent).toContain('Accepted by Jordan Lee, COO');
    act(() => root?.unmount()); container.remove();
    m.get.mockResolvedValueOnce({ data: { nope: true } });
    await render();
    expect(q('[role="alert"]')!.textContent).toContain('could not be loaded');
  });
});
