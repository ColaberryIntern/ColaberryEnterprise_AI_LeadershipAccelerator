/**
 * SC5.5: the capture flow on /ali/connect. A card photo becomes "Contact identified" with the unsure fields marked;
 * Confirm tapped twice saves once, and a retry after a failure reuses the same capture id; a contact with no email says
 * why it is not a lead; a voice note fills the fields and the note; Add contact is by hand; the note is saved before
 * "Prepare their experience". The API module is mocked; the backend contracts live in
 * backend/src/routes/admin/__tests__/connectCaptureRoutes.test.ts and connectContactRoutes.test.ts.
 */
const mockUpload = jest.fn();
const mockSave = jest.fn();
const mockEdit = jest.fn();
const mockConfirm = jest.fn();
const mockPrepare = jest.fn();
jest.mock('../../../services/connectCaptureApi', () => ({
  uploadCapture: (...a: unknown[]) => mockUpload(...a),
  saveContact: (...a: unknown[]) => mockSave(...a),
  editContact: (...a: unknown[]) => mockEdit(...a),
  confirmContact: (...a: unknown[]) => mockConfirm(...a),
  prepareContact: (...a: unknown[]) => mockPrepare(...a),
  // SC6.3: the review opens after Prepare and polls; here it stays pending (ConnectReview.test.tsx covers it).
  getPrepareState: () => new Promise(() => undefined),
  newCaptureId: () => 'cap-test-0001',
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ConnectCaptureFlow, { type CaptureMode } from '../ConnectCaptureFlow';
import { draftFromCard, fieldsToSend, noteText } from '../captureLogic';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NO_EMAIL = 'No email yet: this contact cannot be a lead until an email is added.';
const ID = '00000000-0000-4000-8000-0000000000aa';
const rf = (value: string | null, confidence = 0.95) => ({ value, confidence, low: value !== null && confidence < 0.7 });
const EXTRACTION = {
  fields: { name: rf('Dana Reyes'), title: rf('VP Operations'), company: rf('Northwind Freight', 0.4), email: rf('dana@northwind.example'),
    phone: rf('214-555-0100'), website: rf(null, 0), address: rf(null, 0) },
  industry: { value: 'Logistics', inferred: true as const }, city: { value: 'Dallas', inferred: true as const }, source: 'model' as const, reason: null,
};
const view = (over: Record<string, unknown> = {}) => ({
  id: ID, capture_id: 'cap-test-0001', method: 'card_photo', name: 'Dana Reyes', title: 'VP Operations', company: 'Northwind Freight',
  email: 'dana@northwind.example', phone: '214-555-0100', website: null, city: 'Dallas', status: 'confirmed', lead_id: 7,
  cannot_be_lead_reason: null, duplicate_of: null, private_note: null, ...over,
});
const NODUPS = { key: null, leads: [], contacts: [] };

let container: HTMLDivElement;
let root: Root | null = null;
const onClose = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => 'blob:card';
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
});
afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  container.remove();
});

async function render(mode: CaptureMode): Promise<void> {
  await act(async () => { root = createRoot(container); root.render(<ConnectCaptureFlow mode={mode} onClose={onClose} />); });
}
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(text));
async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error('element not found');
  await act(async () => { (el as HTMLElement).click(); });
}
function typeInto(el: Element | null, value: string): void {
  if (!el) throw new Error('field not found');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function photograph(): Promise<void> {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(['jpeg'], 'card.jpg', { type: 'image/jpeg' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}
const deferred = <T,>() => { let resolve!: (v: T) => void; const p = new Promise<T>((r) => { resolve = r; }); return { p, resolve }; };

describe('Scan business card', () => {
  beforeEach(() => mockUpload.mockResolvedValue({ mode: 'card', file_ref: `photos/${'a'.repeat(8)}-aaaa-aaaa-aaaa-${'a'.repeat(12)}.jpg`, extraction: EXTRACTION }));

  it('offers the rear camera, then shows the photo and the fields with the unsure one marked', async () => {
    await render('card');
    const input = container.querySelector('input[type="file"]');
    expect(input?.getAttribute('accept')).toBe('image/*');
    expect(input?.getAttribute('capture')).toBe('environment');
    await photograph();
    expect(mockUpload).toHaveBeenCalledWith(expect.any(File), 'card', 'card.jpg');
    expect(container.querySelector('h2')?.textContent).toBe('Contact identified');
    expect(container.querySelector('.sc-photo')?.getAttribute('src')).toBe('blob:card');
    const company = container.querySelector('[data-field="company"]');
    expect(company?.getAttribute('data-low')).toBe('true');
    expect(company?.className).toContain('sc-low');
    expect(company?.textContent).toContain('Check this');
    expect(container.querySelector('[data-field="name"]')?.getAttribute('data-low')).toBe('false');
    expect(container.querySelector('[data-field="city"]')?.textContent).toContain('Dallas');
  });

  it('a double tap on Confirm saves once and confirms once', async () => {
    const save = deferred<unknown>();
    mockSave.mockReturnValueOnce(save.p);
    mockConfirm.mockResolvedValue({ contact: view(), lead: { outcome: 'created', leadId: 7 } });
    await render('card');
    await photograph();
    const confirm = button('Confirm');
    await click(confirm);
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await click(confirm);
    await act(async () => { save.resolve({ contact: view({ status: 'captured' }), created: true, duplicates: NODUPS }); });
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(mockSave.mock.calls[0][0]).toMatchObject({ capture_id: 'cap-test-0001', method: 'card_photo', photo_path: expect.stringMatching(/^photos\//), audio_path: null });
    expect(container.querySelector('.sc-ok')?.textContent).toBe('Saved as a lead under the active source.');
  });

  it('a retry after a dropped save sends the SAME capture id, so the server keeps one contact', async () => {
    mockSave.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ contact: view({ status: 'captured' }), created: false, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view(), lead: { outcome: 'created', leadId: 7 } });
    await render('card');
    await photograph();
    await click(button('Confirm'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('it will not be saved twice');
    await click(button('Confirm'));
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(mockSave.mock.calls.map((c) => c[0].capture_id)).toEqual(['cap-test-0001', 'cap-test-0001']);
  });

  it('a card with no email is saved and says why it is not a lead', async () => {
    mockUpload.mockResolvedValueOnce({ mode: 'card', file_ref: 'photos/x.jpg', extraction: { ...EXTRACTION, fields: { ...EXTRACTION.fields, email: rf(null, 0) } } });
    mockSave.mockResolvedValue({ contact: view({ email: null, status: 'captured' }), created: true, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view({ email: null, lead_id: null, cannot_be_lead_reason: NO_EMAIL }), lead: null });
    await render('card');
    await photograph();
    expect(container.querySelector('[data-field="email"]')?.textContent).toContain('Not found');
    await click(button('Confirm'));
    expect(container.querySelector('.sc-warn')?.textContent).toBe(NO_EMAIL);
  });

  it('Edit changes a field before Confirm', async () => {
    mockSave.mockResolvedValue({ contact: view({ status: 'captured' }), created: true, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view(), lead: { outcome: 'created', leadId: 7 } });
    await render('card');
    await photograph();
    await click(button('Edit'));
    typeInto(container.querySelector('#sc-f-company'), 'Northwind Freight Co');
    await click(button('Confirm'));
    expect(mockSave.mock.calls[0][0].fields.company).toBe('Northwind Freight Co');
  });

  it('a failed upload says so and offers the camera again', async () => {
    mockUpload.mockReset().mockRejectedValueOnce(new Error('413'));
    await render('card');
    await photograph();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That photo did not upload. Try again.');
    expect(container.querySelector('input[type="file"]')).not.toBeNull();
  });
});

describe('after Confirm: the note and Prepare their experience', () => {
  it('saves a typed note, then prepares', async () => {
    mockUpload.mockResolvedValue({ mode: 'card', file_ref: 'photos/x.jpg', extraction: EXTRACTION });
    mockSave.mockResolvedValue({ contact: view({ status: 'captured' }), created: true, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view(), lead: { outcome: 'created', leadId: 7 } });
    mockEdit.mockResolvedValue({ contact: view({ private_note: 'Routing pilot in Q2' }), duplicates: NODUPS });
    mockPrepare.mockResolvedValue({ contact: view({ status: 'preparing' }) });
    await render('card');
    await photograph();
    await click(button('Confirm'));
    const box = container.querySelector('textarea');
    expect(box?.getAttribute('placeholder')).toBe('Tap the mic and say what you remember. Only you see this.');
    expect(container.querySelector('[aria-label="Record a private voice note"]')).not.toBeNull();
    typeInto(box, 'Routing pilot in Q2');
    await click(button('Prepare their experience'));
    expect(mockEdit).toHaveBeenCalledWith(ID, { private_note: 'Routing pilot in Q2' });
    expect(mockPrepare).toHaveBeenCalledWith(ID);
    expect(container.textContent).toContain('You review it before anything is sent.');
  });

  it('a note that fails to save says so, and does not start preparing', async () => {
    mockUpload.mockResolvedValue({ mode: 'card', file_ref: 'photos/x.jpg', extraction: EXTRACTION });
    mockSave.mockResolvedValue({ contact: view({ status: 'captured' }), created: true, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view(), lead: { outcome: 'created', leadId: 7 } });
    mockEdit.mockRejectedValueOnce(new Error('network'));
    await render('card');
    await photograph();
    await click(button('Confirm'));
    typeInto(container.querySelector('textarea'), 'Routing pilot in Q2');
    await click(button('Prepare their experience'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Your note did not save. Your contact is saved; try again.');
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('a mic this browser cannot use still leaves typing', async () => {
    mockUpload.mockResolvedValue({ mode: 'card', file_ref: 'photos/x.jpg', extraction: EXTRACTION });
    mockSave.mockResolvedValue({ contact: view({ status: 'captured' }), created: true, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view(), lead: { outcome: 'created', leadId: 7 } });
    await render('card');
    await photograph();
    await click(button('Confirm'));
    await click(container.querySelector('[aria-label="Record a private voice note"]'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This browser cannot record here. Type instead.');
    expect(container.querySelector('textarea')).not.toBeNull();
  });
});

describe('Add contact and Record meeting notes', () => {
  it('Add contact starts with empty inputs and saves as manual with no file', async () => {
    mockSave.mockResolvedValue({ contact: view({ method: 'manual', status: 'captured' }), created: true, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view({ method: 'manual' }), lead: { outcome: 'attached', leadId: 7, matchedBy: 'email' } });
    await render('manual');
    expect(container.querySelectorAll('.sc-fieldrow input')).toHaveLength(7);
    typeInto(container.querySelector('#sc-f-name'), 'Sam Ortiz');
    typeInto(container.querySelector('#sc-f-email'), 'sam@contoso.example');
    await click(button('Confirm'));
    expect(mockSave.mock.calls[0][0]).toMatchObject({ method: 'manual', fields: { name: 'Sam Ortiz', email: 'sam@contoso.example' }, photo_path: null, audio_path: null });
    expect(container.querySelector('.sc-ok')?.textContent).toContain('already a lead');
  });

  it('Record meeting notes says when this browser cannot record', async () => {
    await render('voice');
    await click(button('Start recording'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This browser cannot record here. Type instead.');
  });
});

describe('with a working microphone (MediaRecorder mocked)', () => {
  const stopTrack = jest.fn();
  class FakeRecorder {
    static isTypeSupported = () => true;
    mimeType = 'audio/webm';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start(): void { /* recording */ }
    stop(): void { this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) }); this.onstop?.(); }
  }
  beforeEach(() => {
    (window as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] }) } });
  });
  afterEach(() => {
    delete (window as unknown as { MediaRecorder?: unknown }).MediaRecorder;
    delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
  });

  it('Record meeting notes: one voice note fills the fields (ambiguous marked) and the note, saved as voice with its audio', async () => {
    const AUDIO = `audio/${'b'.repeat(8)}-bbbb-bbbb-bbbb-${'b'.repeat(12)}/note.webm`;
    mockUpload.mockResolvedValue({ mode: 'voice', file_ref: AUDIO, note: { kind: 'transcript', text: 'Met Lee Wong from Acme, wants a pilot.', seconds: 9, editable: true },
      contact: { fields: { ...EXTRACTION.fields, name: rf('Lee Wong'), company: rf('Acme'), email: rf(null, 0), phone: rf(null, 0) }, missing: ['email', 'phone'], ambiguous: ['name'],
        industry: { value: null, inferred: true }, city: { value: null, inferred: true }, reason: null } });
    mockSave.mockResolvedValue({ contact: view({ method: 'voice', email: null, status: 'captured' }), created: true, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view({ method: 'voice', email: null, lead_id: null, cannot_be_lead_reason: NO_EMAIL }), lead: null });
    await render('voice');
    await click(button('Start recording'));
    await click(button('Stop and read it'));
    expect(mockUpload).toHaveBeenCalledWith(expect.any(Blob), 'voice', 'note.webm');
    expect(stopTrack).toHaveBeenCalled();
    expect(container.querySelector('[data-field="name"]')?.getAttribute('data-low')).toBe('true');
    expect((container.querySelector('#sc-f-name') as HTMLInputElement).value).toBe('Lee Wong');
    await click(button('Confirm'));
    expect(mockSave.mock.calls[0][0]).toMatchObject({ method: 'voice', audio_path: AUDIO, photo_path: null, private_note: 'Met Lee Wong from Acme, wants a pilot.' });
    expect(container.querySelector('textarea')?.value).toBe('Met Lee Wong from Acme, wants a pilot.');
    expect(container.querySelector('.sc-warn')?.textContent).toBe(NO_EMAIL);
  });

  it('the mic in "What did you discuss?" adds the words to what was typed', async () => {
    mockUpload.mockResolvedValueOnce({ mode: 'card', file_ref: 'photos/x.jpg', extraction: EXTRACTION })
      .mockResolvedValueOnce({ mode: 'note', file_ref: 'audio/x/note.webm', note: { kind: 'transcript', text: 'Asked about routing.', seconds: 4, editable: true } });
    mockSave.mockResolvedValue({ contact: view({ status: 'captured' }), created: true, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view(), lead: { outcome: 'created', leadId: 7 } });
    await render('card');
    await photograph();
    await click(button('Confirm'));
    typeInto(container.querySelector('textarea'), 'Met at the booth.');
    await click(container.querySelector('[aria-label="Record a private voice note"]'));
    await click(container.querySelector('[aria-label="Stop recording"]'));
    expect(mockUpload).toHaveBeenLastCalledWith(expect.any(Blob), 'note', 'note.webm');
    expect(container.querySelector('textarea')?.value).toBe('Met at the booth.\nAsked about routing.');
  });

  it('a recording that could not be written out keeps the typed note and says why', async () => {
    mockUpload.mockResolvedValueOnce({ mode: 'card', file_ref: 'photos/x.jpg', extraction: EXTRACTION })
      .mockResolvedValueOnce({ mode: 'note', file_ref: 'audio/x/note.webm', note: { kind: 'text_box', reason: 'daily_cap', audioKept: true } });
    mockSave.mockResolvedValue({ contact: view({ status: 'captured' }), created: true, duplicates: NODUPS });
    mockConfirm.mockResolvedValue({ contact: view(), lead: { outcome: 'created', leadId: 7 } });
    await render('card');
    await photograph();
    await click(button('Confirm'));
    typeInto(container.querySelector('textarea'), 'Met at the booth.');
    await click(container.querySelector('[aria-label="Record a private voice note"]'));
    await click(container.querySelector('[aria-label="Stop recording"]'));
    expect(container.querySelector('textarea')?.value).toBe('Met at the booth.');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Your recording is kept');
  });
});

describe('captureLogic', () => {
  it('maps a card read to the review draft, marking only low fields that have a value', () => {
    const d = draftFromCard(EXTRACTION);
    expect(d.values).toEqual({ name: 'Dana Reyes', title: 'VP Operations', company: 'Northwind Freight', email: 'dana@northwind.example', phone: '214-555-0100', city: 'Dallas' });
    expect(Array.from(d.low)).toEqual(['company']);
  });
  it('a transcript fills the note; a text box explains why and keeps the recording', () => {
    expect(noteText({ kind: 'transcript', text: 'hi', seconds: 3, editable: true })).toEqual({ text: 'hi', problem: null });
    expect(noteText({ kind: 'text_box', reason: 'daily_cap', audioKept: true }).problem).toContain('Your recording is kept');
  });
  it('drops empty fields on save, and sends them as empty to clear on edit', () => {
    expect(fieldsToSend({ name: ' Dana ', title: '' })).toEqual({ name: 'Dana' });
    expect(fieldsToSend({ name: 'Dana', title: '' }, true)).toEqual({ name: 'Dana', title: '' });
  });
});
