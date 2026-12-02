import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** WL9.1: paste the post copy, see every problem with the words to fix, or "Ready to post". */
jest.mock('../../../../services/weeklyLiveCopyApi', () => ({ __esModule: true, checkPostCopy: jest.fn() }));

import { checkPostCopy } from '../../../../services/weeklyLiveCopyApi';
import CopyCheckPanel from '../plan/CopyCheckPanel';

const mockCheck = checkPostCopy as unknown as jest.Mock;
let host: HTMLDivElement; let root: Root;
beforeEach(() => { mockCheck.mockReset(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const $ = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
function type(id: string, value: string) {
  const el = $(id);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); });
}

it('stays disabled until something is pasted', () => {
  act(() => root.render(<CopyCheckPanel />));
  expect($('copy-run').disabled).toBe(true);
  type('copy-description', 'Join us Monday');
  expect($('copy-run').disabled).toBe(false);
});

it('sends the platform, fields and split tags, then lists each problem with its words', async () => {
  mockCheck.mockResolvedValue({ ok: false, platform: 'youtube', problems: [
    { field: 'description', rule: 'zero_price', match: '$0', message: 'Never say a class costs nothing.' },
    { field: 'title', rule: 'too_long', match: '120 characters', message: 'The title is 120 characters; youtube allows 100.' },
  ] });
  act(() => root.render(<CopyCheckPanel />));
  type('copy-title', 'GTA 6'); type('copy-description', 'Join us, $0 to attend'); type('copy-tags', 'ai, , gta 6');
  await act(async () => { $('copy-run').click(); });
  expect(mockCheck).toHaveBeenCalledWith({ platform: 'youtube', title: 'GTA 6', description: 'Join us, $0 to attend', tags: ['ai', 'gta 6'] });
  expect($('copy-verdict').textContent).toContain('Fix 2 problems');
  expect($('copy-problems').textContent).toContain('Description:');
  expect($('copy-problems').textContent).toContain('"$0"');
});

it('says "Ready to post" for clean copy, and hides the title off YouTube', async () => {
  mockCheck.mockResolvedValue({ ok: true, platform: 'linkedin', problems: [] });
  act(() => root.render(<CopyCheckPanel />));
  type('copy-platform', 'linkedin');
  expect($('copy-title')).toBeNull();
  type('copy-description', 'Build with AI, live, Mondays.');
  await act(async () => { $('copy-run').click(); });
  expect(mockCheck).toHaveBeenCalledWith({ platform: 'linkedin', description: 'Build with AI, live, Mondays.', tags: [] });
  expect($('copy-verdict').textContent).toContain('Ready to post');
});

it('shows the server message when the check fails', async () => {
  mockCheck.mockRejectedValue({ response: { status: 400, data: { error: 'Invalid request' } } });
  act(() => root.render(<CopyCheckPanel />));
  type('copy-description', 'x');
  await act(async () => { $('copy-run').click(); });
  expect($('copy-error').textContent).toBe('Invalid request');
  expect($('copy-result')).toBeNull();
});
