/**
 * EP1.5 staff side: asking the client for an item (internal unless ticked, one-time key) and sharing a file
 * (internal unless ticked), showing the client's uploads with visibility and download.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import StaffRequestsPanel from '../StaffRequestsPanel';
import StaffFilesPanel from '../StaffFilesPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'post' | 'patch' | 'delete', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal`;

let container: HTMLDivElement;
let root: Root | undefined;
async function render(el: React.ReactElement): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(el); });
  await settle();
}
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
function type(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
afterEach(() => { act(() => root?.unmount()); container?.remove(); Object.values(m).forEach((f) => f.mockReset()); });

describe('EP1.5 StaffRequestsPanel', () => {
  it('asks the client: internal by default, with a one-time key, then resets', async () => {
    m.get.mockResolvedValue({ data: { requests: [] } });
    m.post.mockResolvedValue({ data: { created: true } });
    await render(<StaffRequestsPanel clientId={ID} />);
    expect(q('[data-testid="requests-empty"]')).not.toBeNull();
    await act(async () => { type(q('input[aria-label="What we need"]') as HTMLInputElement, 'Pay applications'); });
    await act(async () => { (q('[data-testid="request-add"] button[type="submit"]') as HTMLButtonElement).click(); });
    await settle();
    const [url, body] = m.post.mock.calls[0];
    expect(url).toBe(`${BASE}/requests`);
    expect(body).toMatchObject({ title: 'Pay applications', clientVisible: false, dueOn: null });
    expect(body.clientKey).toMatch(/^rq-/);
    expect((q('input[aria-label="What we need"]') as HTMLInputElement).value).toBe('');
  });

  it('a request row: internal badge, visibility toggles with one PATCH', async () => {
    m.get.mockResolvedValue({ data: { requests: [{ id: 'r1', title: 'Pay apps', detail: null, ownerName: 'Dana', dueOn: '2026-12-04', status: 'open', clientVisible: false }] } });
    m.patch.mockResolvedValue({ data: {} });
    await render(<StaffRequestsPanel clientId={ID} />);
    expect(q('[data-testid="request-row"]')!.textContent).toContain('Internal');
    await act(async () => { (q('[data-testid="request-row"] input[type="checkbox"]') as HTMLInputElement).click(); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/requests/r1`, { clientVisible: true });
  });
});

describe('EP1.5 StaffFilesPanel', () => {
  const FILE = { id: 'f1', name: 'jobs.xlsx', size: 4096, mime: 'x', direction: 'from_client', requestId: 'r1', clientVisible: true, uploadedAt: '2026-12-01T00:00:00Z', byClient: true };

  it('lists the client\'s uploads with who sent them; visibility is one PATCH', async () => {
    m.get.mockResolvedValue({ data: { files: [FILE] } });
    m.patch.mockResolvedValue({ data: {} });
    await render(<StaffFilesPanel clientId={ID} />);
    expect(q('[data-testid="file-row"]')!.textContent).toContain('From the client');
    expect(q('[data-testid="file-row"]')!.textContent).toContain('answers a request');
    await act(async () => { (q('[data-testid="file-row"] input[type="checkbox"]') as HTMLInputElement).click(); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/files/f1`, { clientVisible: false });
  });

  it('sharing a file sends clientVisible=false unless ticked', async () => {
    m.get.mockResolvedValue({ data: { files: [] } });
    m.post.mockResolvedValue({ data: { created: true } });
    await render(<StaffFilesPanel clientId={ID} />);
    const input = q('[data-testid="share-input"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['%PDF-1.7'], 'plan.pdf')], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    const [url, body] = m.post.mock.calls[0];
    expect(url).toBe(`${BASE}/files`);
    expect((body as FormData).get('clientVisible')).toBe('false');
    expect(((body as FormData).get('file') as File).name).toBe('plan.pdf');
  });
});
