/**
 * SC8.4: "Create my account" on a phone (390 px). The API is mocked; the real route is covered by backend
 * aliSignupRoutes.test.ts and connectSignup.integration.test.ts.
 */
const mockSignup = jest.fn();
jest.mock('../../../services/aliCardApi', () => ({
  submitSignup: (...a: unknown[]) => mockSignup(...a),
  SIGNUP_LINK_MINUTES: 15,
  errorMessageOf: (e: { response?: { data?: { error?: string } } }) => e?.response?.data?.error ?? null,
}));
const mockTap = jest.fn();
jest.mock('../cardTaps', () => ({ useTap: () => mockTap }));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import QuickSignup, { type QuickSignupProps } from '../QuickSignup';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SID = '5e550000-0000-4000-8000-000000000001';
let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  jest.clearAllMocks();
  mockSignup.mockResolvedValue(undefined);
  window.innerWidth = 390;
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(props: Partial<QuickSignupProps> = {}): Promise<void> {
  root = createRoot(container);
  await act(async () => { root?.render(<QuickSignup sessionId={props.sessionId === undefined ? SID : props.sessionId} prefill={props.prefill} />); });
}
const $ = <T extends Element>(sel: string) => container.querySelector(sel) as T | null;
const field = (label: string) => Array.from(container.querySelectorAll('label')).find((l) => l.textContent?.startsWith(label))?.querySelector('input') as HTMLInputElement;
async function type(label: string, value: string): Promise<void> {
  const el = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const open = async () => { await act(async () => { ($<HTMLButtonElement>('.ac-signup button'))?.click(); }); };
const submitEvent = () => $<HTMLFormElement>('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const submit = async () => { await act(async () => { submitEvent(); }); };

describe('QuickSignup', () => {
  it('starts as one "Create my account" button; nothing is sent until the form is submitted', async () => {
    await render();
    expect($('.ac-signup button')?.textContent).toBe('Create my account');
    expect($('form')).toBeNull();
    await open();
    expect(field('Name').required).toBe(true);
    expect(field('Email').getAttribute('type')).toBe('email');
    expect(container.querySelector('input[type="tel"]')).toBeNull();
    expect(mockSignup).not.toHaveBeenCalled();
  });

  it('prefilled from what the visitor typed: one tap sends name, email and company once, then "Check your email"', async () => {
    await render({ prefill: { name: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders' } });
    await open();
    await submit();
    expect(mockSignup).toHaveBeenCalledTimes(1);
    expect(mockSignup.mock.calls[0][0]).toBe(SID);
    expect(mockSignup.mock.calls[0][1]).toEqual({ name: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders' });
    expect(typeof mockSignup.mock.calls[0][2]).toBe('string');
    const status = $('[role="status"]')?.textContent ?? '';
    expect(status).toContain('Check your email.');
    expect(status).toContain('We sent a sign-in link to dana@example.com. It works for 15 minutes.');
    expect($('form')).toBeNull();
    expect(mockTap).toHaveBeenCalledWith('signup_sent');
  });

  it('a blank company is left out of the request; values are trimmed', async () => {
    await render();
    await open();
    await type('Name', '  Dana Reyes ');
    await type('Email', ' dana@example.com ');
    await submit();
    expect(mockSignup.mock.calls[0][1]).toEqual({ name: 'Dana Reyes', email: 'dana@example.com' });
  });

  it('a double tap sends once (two submits before React re-renders)', async () => {
    let finish: () => void = () => undefined;
    mockSignup.mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    await render({ prefill: { name: 'Dana Reyes', email: 'dana@example.com' } });
    await open();
    await act(async () => { submitEvent(); submitEvent(); });
    expect($<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect($('button[type="submit"]')?.textContent).toBe('Sending…');
    await act(async () => { finish(); });
    expect(mockSignup).toHaveBeenCalledTimes(1);
  });

  it('a server refusal shows the server\'s words and keeps the form; the retry reuses the attempt id, then succeeds', async () => {
    mockSignup.mockRejectedValueOnce({ response: { status: 502, data: { error: 'We could not send the email. Try again.' } } });
    await render({ prefill: { name: 'Dana Reyes', email: 'dana@example.com' } });
    await open();
    await submit();
    expect($('[role="alert"]')?.textContent).toBe('We could not send the email. Try again.');
    expect($('form')).not.toBeNull();
    expect(mockTap).not.toHaveBeenCalled();
    await submit();
    expect(mockSignup).toHaveBeenCalledTimes(2);
    expect(mockSignup.mock.calls[1][2]).toBe(mockSignup.mock.calls[0][2]);
    expect($('[role="status"]')?.textContent).toContain('Check your email.');
  });

  it('no server message: a plain fallback', async () => {
    mockSignup.mockRejectedValueOnce(new Error('Network Error'));
    await render({ prefill: { name: 'Dana Reyes', email: 'dana@example.com' } });
    await open();
    await submit();
    expect($('[role="alert"]')?.textContent).toBe('That did not go through. Try again.');
  });

  it('missing name or email: nothing is sent', async () => {
    await render();
    await open();
    await type('Email', 'dana@example.com');
    await submit();
    expect(mockSignup).not.toHaveBeenCalled();
    expect($('[role="alert"]')?.textContent).toBe('Add your name and email.');
  });

  it('without a session nothing is sent and the visitor is told to reload', async () => {
    await render({ sessionId: null, prefill: { name: 'Dana Reyes', email: 'dana@example.com' } });
    await open();
    await submit();
    expect(mockSignup).not.toHaveBeenCalled();
    expect($('[role="alert"]')?.textContent).toBe('This visit has ended. Reload the card and try again.');
  });
});
