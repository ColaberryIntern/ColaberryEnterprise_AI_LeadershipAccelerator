/**
 * EP1.5 Files and requests (client): a viewer sees and downloads but has no upload buttons; a contributor
 * uploads against a request, sees a plain result (sent / already here / too big), and the list reloads.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockFiles = jest.fn();
const mockUpload = jest.fn();
const mockDownload = jest.fn();
jest.mock('../../../../services/clientPortalApi', () => ({
  getClientFiles: (...a: unknown[]) => mockFiles(...a),
  uploadClientFile: (...a: unknown[]) => mockUpload(...a),
  downloadClientFile: (...a: unknown[]) => mockDownload(...a),
}));

// eslint-disable-next-line import/first
import FilesScreen from '../FilesScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCREEN = {
  requests: [
    { id: 'r1', title: 'November pay applications', detail: null, ownerName: 'Dana (Billing)', dueOn: '2026-12-04', status: 'open', files: [] },
    { id: 'r2', title: 'Job list', detail: null, ownerName: null, dueOn: null, status: 'accepted', files: [{ id: 'f9', name: 'jobs.xlsx', size: 2048, mime: 'x', uploadedAt: '2026-12-01T00:00:00Z', fromUs: false }] },
  ],
  shared: [{ id: 'f1', name: 'Pilot plan.pdf', size: 3 * 1024 * 1024, mime: 'application/pdf', uploadedAt: '2026-12-01T00:00:00Z', fromUs: true }],
  uploads: [],
};

let container: HTMLDivElement;
let root: Root | undefined;
async function render(role?: 'admin' | 'contributor' | 'viewer'): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<FilesScreen role={role} />); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const buttons = (text: string) => Array.from(container.querySelectorAll('button')).filter((b) => b.textContent === text);
async function choose(testid: string, name: string): Promise<void> {
  const input = q(`[data-testid="${testid}"]`) as HTMLInputElement;
  const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}
beforeEach(() => { mockFiles.mockResolvedValue(SCREEN); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); });

describe('EP1.5 FilesScreen', () => {
  it('a viewer sees requests, statuses and shared files with downloads, but no upload buttons', async () => {
    await render('viewer');
    const items = Array.from(container.querySelectorAll('[data-testid="request-item"]'));
    expect(items[0].textContent).toContain('Needed · Due Fri, Dec 4 · owner: Dana (Billing)');
    expect(items[1].textContent).toContain('Received');
    expect(buttons('Upload')).toHaveLength(0);
    expect(buttons('Upload a file')).toHaveLength(0);
    expect(q('[data-testid="card-shared"]')!.textContent).toContain('Pilot plan.pdf');
    expect(q('[data-testid="card-shared"]')!.textContent).toContain('3.0 MB');
    await act(async () => { buttons('Download')[1].click(); });
    expect(mockDownload).toHaveBeenCalledWith('f1', 'Pilot plan.pdf');
  });

  it('a contributor uploads against an open request (not an accepted one); success reloads the list', async () => {
    await render('contributor');
    expect(buttons('Upload')).toHaveLength(1); // r1 only; r2 is accepted
    mockUpload.mockResolvedValueOnce({ created: true });
    await choose('upload-input-r1', 'pay-apps.pdf');
    expect(mockUpload).toHaveBeenCalledWith(expect.any(File), 'r1');
    expect(container.textContent).toContain('pay-apps.pdf sent.');
    expect(mockFiles).toHaveBeenCalledTimes(2);
  });

  it('plain results: duplicate, too big, and a server reason', async () => {
    await render('admin');
    mockUpload.mockResolvedValueOnce({ created: false });
    await choose('upload-input-general', 'a.pdf');
    expect(container.textContent).toContain('a.pdf was already here.');
    mockUpload.mockRejectedValueOnce({ response: { status: 413 } });
    await choose('upload-input-general', 'big.pdf');
    expect(container.textContent).toContain('That file is over 25 MB.');
    mockUpload.mockRejectedValueOnce({ response: { status: 400, data: { error: 'That file is not the type its name says.' } } });
    await choose('upload-input-r1', 'fake.pdf');
    expect(container.textContent).toContain('That file is not the type its name says.');
  });

  it('empty and failed states', async () => {
    mockFiles.mockResolvedValueOnce({ requests: [], shared: [], uploads: [] });
    await render('admin');
    expect(q('[data-testid="card-requests"]')!.textContent).toContain('Nothing needed from you right now.');
    expect(q('[data-testid="card-shared"]')!.textContent).toContain('Nothing shared with you yet.');
    act(() => root?.unmount()); container.remove();
    mockFiles.mockRejectedValueOnce(new Error('500'));
    await render('admin');
    expect(q('[data-testid="files-error"]')).not.toBeNull();
  });
});
