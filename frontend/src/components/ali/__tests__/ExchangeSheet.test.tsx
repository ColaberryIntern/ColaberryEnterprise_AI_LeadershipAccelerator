/**
 * SC2.2a: the Exchange sheet as a visitor uses it on a phone (390 px). The API is mocked; the real route is covered by
 * backend aliExchangeRoutes.test.ts and synapseConnectExchange.integration.test.ts.
 */
const mockSubmit = jest.fn();
const mockSignup = jest.fn();
const mockPhoto = jest.fn();
jest.mock('../../../services/aliCardApi', () => ({
  submitExchange: (...a: unknown[]) => mockSubmit(...a),
  photographCard: (...a: unknown[]) => mockPhoto(...a),
  submitSignup: (...a: unknown[]) => mockSignup(...a),
  SIGNUP_LINK_MINUTES: 15,
  errorMessageOf: (e: { response?: { data?: { error?: string } } }) => e?.response?.data?.error ?? null,
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ExchangeSheet, { INTEREST_CHIPS } from '../ExchangeSheet';
import type { CardContent, Interest } from '../../../services/aliCardApi';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CARD = { identity: { linkedin_url: 'https://www.linkedin.com/in/ali-muwwakkil-6278992b/' } } as unknown as CardContent;
const SID = '5e550000-0000-4000-8000-000000000001';
let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  jest.clearAllMocks();
  mockSubmit.mockResolvedValue(undefined);
  mockSignup.mockResolvedValue(undefined);
  window.innerWidth = 390;
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(props: { sessionId?: string | null; interest?: Interest | null; message?: string } = {}): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root?.render(<ExchangeSheet card={CARD} sessionId={props.sessionId === undefined ? SID : props.sessionId} interest={props.interest ?? null} message={props.message ?? ''} vcardHref="/api/ali/vcard" />);
  });
}
const $ = <T extends Element>(sel: string) => container.querySelector(sel) as T | null;
const field = (label: string) => Array.from(container.querySelectorAll('label')).find((l) => l.textContent?.startsWith(label))?.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement;
async function type(label: string, value: string): Promise<void> {
  const el = field(label);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const chip = (label: string) => Array.from(container.querySelectorAll('.ac-chip')).find((b) => b.textContent === label) as HTMLButtonElement;
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click(); }); };
const submit = async () => { await act(async () => { $<HTMLFormElement>('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };
async function fillRequired(): Promise<void> { await type('Name', ' Dana Reyes '); await type('Email', 'dana@example.com'); }

describe('ExchangeSheet', () => {
  it('at 390 px: Ali\'s contact first, the form, six interest chips, the updates box UNTICKED, the promise in fine print', async () => {
    await render();
    expect(window.innerWidth).toBe(390);
    expect(container.querySelector('.ac-mine a[href="/api/ali/vcard"]')?.textContent).toBe('Save my contact');
    expect(Array.from(container.querySelectorAll('.ac-chip')).map((b) => b.textContent)).toEqual(INTEREST_CHIPS.map((c) => c.label));
    expect(container.querySelectorAll('.ac-chip[aria-pressed="true"]')).toHaveLength(0);
    const box = $<HTMLInputElement>('.ac-check input[type="checkbox"]');
    expect(box?.checked).toBe(false);
    expect($('.ac-fine')?.textContent).toBe("You get Ali's contact either way. Yours is shared only when you tap Exchange.");
    expect(field('Name').required).toBe(true);
    expect(field('Email').getAttribute('type')).toBe('email');
    expect(container.querySelector('input[type="tel"]')).toBeNull();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('an inquiry opens with its interest picked; chips toggle', async () => {
    await render({ interest: 'speaking' });
    expect(chip('Public speaking').getAttribute('aria-pressed')).toBe('true');
    await click(chip('Partnerships'));
    await click(chip('Public speaking'));
    expect(chip('Public speaking').getAttribute('aria-pressed')).toBe('false');
    expect(chip('Partnerships').getAttribute('aria-pressed')).toBe('true');
  });

  it('Exchange sends trimmed details, the picks, updates false, no blank fields, then thanks the visitor', async () => {
    await render({ interest: 'training', message: 'We have 40 estimators.' });
    await fillRequired();
    await click(chip('Public speaking'));
    await submit();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    const [sid, body, cid] = mockSubmit.mock.calls[0];
    expect(sid).toBe(SID);
    expect(body).toEqual({ name: 'Dana Reyes', email: 'dana@example.com', interests: ['training', 'speaking'], updates: false, message: 'We have 40 estimators.' });
    expect(typeof cid).toBe('string');
    expect($('.ac-done')?.textContent).toContain('Thanks, Dana.');
    expect($('form')).toBeNull();
  });

  it('ticking the box is the only way updates become true; optional fields are sent when filled', async () => {
    await render();
    await fillRequired();
    await type('LinkedIn profile URL', 'https://www.linkedin.com/in/dana-reyes');
    await click($('.ac-check input'));
    await submit();
    expect(mockSubmit.mock.calls[0][1]).toMatchObject({ updates: true, linkedin_url: 'https://www.linkedin.com/in/dana-reyes' });
  });

  it('no chip picked sends "staying connected"', async () => {
    await render();
    await fillRequired();
    await submit();
    expect(mockSubmit.mock.calls[0][1].interests).toEqual(['staying_connected']);
  });

  it('a failure shows the server\'s message, keeps the form, and a retry reuses the same request id', async () => {
    mockSubmit.mockRejectedValueOnce({ response: { status: 429, data: { error: 'Too many submissions. Please try again in a few minutes.' } } });
    await render();
    await fillRequired();
    await submit();
    expect($('[role="alert"]')?.textContent).toBe('Too many submissions. Please try again in a few minutes.');
    expect($<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
    await submit();
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockSubmit.mock.calls[1][2]).toBe(mockSubmit.mock.calls[0][2]);
    expect($('.ac-done')).not.toBeNull();
  });

  it('a failure with no server message says so plainly', async () => {
    mockSubmit.mockRejectedValueOnce(new Error('Network Error'));
    await render();
    await fillRequired();
    await submit();
    expect($('[role="alert"]')?.textContent).toBe('Your details did not send. Try again.');
  });

  it('without a session nothing is sent and the visitor is told to reload', async () => {
    await render({ sessionId: null });
    await fillRequired();
    await submit();
    expect(mockSubmit).not.toHaveBeenCalled();
    expect($('[role="alert"]')?.textContent).toBe('This visit has ended. Reload the card and try again.');
  });

  it('the button is disabled while sending, so a double tap sends once', async () => {
    let finish: () => void = () => undefined;
    mockSubmit.mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    await render();
    await fillRequired();
    await submit();
    expect($<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect($('button[type="submit"]')?.textContent).toBe('Sending…');
    await act(async () => { finish(); });
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });
  it('SC8.4: after Exchange, "Create my account" is offered prefilled; one tap signs up once, then "Check your email"', async () => {
    await render();
    await fillRequired();
    await type('Company', 'Reyes Builders');
    await submit();
    expect(mockSignup).not.toHaveBeenCalled();
    const offer = Array.from(container.querySelectorAll('.ac-signup button')).find((b) => b.textContent === 'Create my account') as HTMLButtonElement;
    expect(offer).toBeTruthy();
    await click(offer);
    expect(field('Name').value).toBe('Dana Reyes');
    expect(field('Email').value).toBe('dana@example.com');
    await submit();
    expect(mockSignup).toHaveBeenCalledTimes(1);
    expect(mockSignup.mock.calls[0].slice(0, 2)).toEqual([SID, { name: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders' }]);
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Check your email.');
  });

  describe('SC5.5a: Photograph my business card', () => {
    const READ = { read: true, fields: { name: { value: 'Priya Nair', check: false }, company: { value: 'Fabrikam Health', check: true }, email: { value: 'priya@fabrikam.example', check: false } } };
    async function photograph(): Promise<void> {
      const input = container.querySelector('input[type="file"]') as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [new File(['jpeg'], 'me.jpg', { type: 'image/jpeg' })], configurable: true });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    }

    it('offers the rear camera for a photo of their own card', async () => {
      await render();
      const input = container.querySelector('input[type="file"]');
      expect(input?.getAttribute('accept')).toBe('image/*');
      expect(input?.getAttribute('capture')).toBe('environment');
      expect(input?.getAttribute('aria-label')).toBe('Photograph my business card');
    });

    it('fills name, company and email, marks the unsure one "Check this", and shares nothing until Exchange', async () => {
      mockPhoto.mockResolvedValue(READ);
      await render();
      await photograph();
      expect(mockPhoto).toHaveBeenCalledWith(SID, expect.any(File), 'me.jpg');
      expect(field('Name').value).toBe('Priya Nair');
      expect(field('Email').value).toBe('priya@fabrikam.example');
      expect(field('Company').value).toBe('Fabrikam Health');
      const company = Array.from(container.querySelectorAll('label')).find((l) => l.textContent?.startsWith('Company'));
      expect(company?.className).toBe('ac-unsure-row');
      expect(company?.textContent).toContain('Check this');
      expect(Array.from(container.querySelectorAll('label')).find((l) => l.textContent?.startsWith('Name'))?.textContent).not.toContain('Check this');
      expect(container.querySelector('.ac-photo-note')?.textContent).toBe('Check the details below, then tap Exchange.');
      expect(mockSubmit).not.toHaveBeenCalled();
      await submit();
      expect(mockSubmit).toHaveBeenCalledTimes(1);
      expect(mockSubmit.mock.calls[0][1]).toMatchObject({ name: 'Priya Nair', email: 'priya@fabrikam.example', company: 'Fabrikam Health' });
    });

    it('an unreadable card (or the daily limit) leaves what they typed and asks them to type', async () => {
      mockPhoto.mockResolvedValue({ read: false, fields: { name: { value: null, check: false }, company: { value: null, check: false }, email: { value: null, check: false } } });
      await render();
      await type('Name', 'Dana Reyes');
      await photograph();
      expect(field('Name').value).toBe('Dana Reyes');
      expect(container.querySelector('.ac-photo-note')?.textContent).toBe('Your card could not be read. Type your details instead.');
      await type('Email', 'dana@example.com');
      await submit();
      expect(mockSubmit).toHaveBeenCalledTimes(1);
      expect(mockSubmit.mock.calls[0][1]).toMatchObject({ name: 'Dana Reyes', email: 'dana@example.com' });
      expect(mockSubmit.mock.calls[0][1].company).toBeUndefined();
    });

    it('a refused photo says why (429 text from the server), and the form still works', async () => {
      mockPhoto.mockRejectedValue({ response: { status: 429, data: { error: 'Too many photos. Please type your details, or try again in a few minutes.' } } });
      await render();
      await photograph();
      expect(container.querySelector('.ac-photo-note')?.textContent).toContain('Too many photos');
      await fillRequired();
      await submit();
      expect(mockSubmit).toHaveBeenCalledTimes(1);
    });

    it('with no session the photo is not sent', async () => {
      await render({ sessionId: null });
      await photograph();
      expect(mockPhoto).not.toHaveBeenCalled();
      expect(container.querySelector('[role="alert"]')?.textContent).toBe('This visit has ended. Reload the card and try again.');
    });
  });
});
