/**
 * SC9.4 (R5_DESIGN_NOTE.md D7): /demo-pilot for someone already signed in. With a draft, the form fills from it, the
 * submit saves each step into it and promotes it (never a second intake). Signed out, or with no usable draft, the
 * page is the public form. A draft read that fails shows the public form with one line saying so.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const mockGetDraft = jest.fn();
const mockSave = jest.fn();
const mockPromote = jest.fn();
const mockCreate = jest.fn();
const mockLive = jest.fn();
const mockReadOnly = jest.fn();
jest.mock('../../../services/orgApi', () => ({
  getIntakeDraft: (...a: unknown[]) => mockGetDraft(...a),
  saveIntakeStep: (...a: unknown[]) => mockSave(...a),
  promoteIntakeDraft: (...a: unknown[]) => mockPromote(...a),
}));
jest.mock('../../../services/enterpriseIntakeApi', () => ({ createIntake: (...a: unknown[]) => mockCreate(...a) }));
jest.mock('../../../utils/participantToken', () => ({
  hasLiveParticipantSession: () => mockLive(),
  isReadOnlyParticipantSession: () => mockReadOnly(),
}));
jest.mock('../../../utils/tracker', () => ({ trackEvent: jest.fn(), identifyVisitor: jest.fn() }));
jest.mock('../DemoPilotIntake', () => ({ __esModule: true, default: ({ token }: { token: string }) => <p data-testid="interview">{token}</p> }));
jest.mock('../DemoPilotTrust', () => ({ PrivacyNote: () => null, SampleBuild: () => null }));

// eslint-disable-next-line import/first
import { DemoPilotV2 } from '../DemoPilotV2';
// eslint-disable-next-line import/first
import { fillEmpty, LOAD_NOTICE, SENT_TITLE } from '../demoPilotDraft';
// eslint-disable-next-line import/first
import { EMPTY } from '../demoPilotModel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ANSWERS = {
  fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', role: 'Owner', process: 'Bids are retyped by hand.',
  service: 'build', department: 'Operations', startTiming: 'This quarter', peopleCount: 4, hoursPerWeek: 9.5, requiredReturn: 'Hours back',
};
const draft = (extra: Record<string, unknown> = {}) => ({ id: 'd-1', answers: ANSWERS, promoted: false, steps: [], missing: ['phone'], complete: false, stages: [], ...extra });
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

let container: HTMLDivElement;
let root: Root | undefined;
function Where(): React.ReactElement { return <p data-testid="where">{useLocation().search}</p>; }
const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <MemoryRouter initialEntries={['/demo-pilot']}>
        <Routes><Route path="/demo-pilot" element={<><DemoPilotV2 /><Where /></>} /></Routes>
      </MemoryRouter>,
    );
  });
  await flush();
}
beforeEach(() => {
  mockLive.mockReturnValue(true);
  mockReadOnly.mockReturnValue(false);
  mockSave.mockResolvedValue(draft());
  mockPromote.mockResolvedValue('11111111-1111-4111-8111-111111111111');
  mockCreate.mockResolvedValue({ token: '22222222-2222-4222-8222-222222222222', callAvailable: false });
  window.scrollTo = jest.fn() as never;
});
afterEach(() => {
  act(() => root?.unmount()); container?.remove();
  [mockGetDraft, mockSave, mockPromote, mockCreate, mockLive, mockReadOnly].forEach((m) => m.mockReset());
});

const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const val = (id: string) => (q(`#${id}`) as HTMLInputElement).value;
function type(id: string, value: string): void {
  const el = q(`#${id}`) as HTMLInputElement;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
function tick(id: string): void { act(() => { (q(`#${id}`) as HTMLInputElement).click(); }); }
async function submit(times = 1): Promise<void> {
  await act(async () => { for (let i = 0; i < times; i += 1) q('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
}
const fillPublic = (): void => {
  act(() => { (q('#dp-service-build') as HTMLInputElement).click(); });
  const ta = q('#dp-process') as HTMLTextAreaElement;
  act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, 'Retyping'); ta.dispatchEvent(new Event('input', { bubbles: true })); });
  type('dp-name', 'Lee'); type('dp-email', 'lee@example.com'); type('dp-company', 'Acme'); type('dp-phone', '214-555-0100'); tick('dp-consent');
};

describe('/demo-pilot signed in with a draft', () => {
  it('fills the form from the draft; email is shown, not edited; the two extras the draft cannot hold are not asked', async () => {
    mockGetDraft.mockResolvedValue(draft());
    await render();
    expect(val('dp-name')).toBe('Dana Reyes');
    expect((q('#dp-process') as HTMLTextAreaElement).value).toBe('Bids are retyped by hand.');
    expect(val('dp-hours')).toBe('9.5');
    expect(val('dp-email')).toBe('dana@example.com');
    expect((q('#dp-email') as HTMLInputElement).readOnly).toBe(true);
    expect(q('#dp-growth')).toBeNull();
    expect(container.textContent).not.toContain(LOAD_NOTICE);
  });

  it('the submit saves the four steps in order into the draft, promotes it once, and opens its interview; no public intake', async () => {
    mockGetDraft.mockResolvedValue(draft());
    await render();
    type('dp-phone', '214-555-0100'); tick('dp-consent');
    await submit();
    expect(mockSave.mock.calls.map((c) => c[0])).toEqual(['process', 'figures', 'about', 'reach']);
    expect(mockSave.mock.calls[3][1]).toEqual({ phone: '214-555-0100', callConsent: false, consentContact: true });
    expect(mockSave.mock.calls[1][1]).toMatchObject({ peopleCount: 4, hoursPerWeek: 9.5 });
    expect(mockPromote).toHaveBeenCalledTimes(1);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(q('[data-testid="interview"]')!.textContent).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('a double submit sends once: four saves and one promotion, never a second intake', async () => {
    mockGetDraft.mockResolvedValue(draft());
    await render();
    type('dp-phone', '214-555-0100'); tick('dp-consent');
    await submit(2);
    expect(mockSave).toHaveBeenCalledTimes(4);
    expect(mockPromote).toHaveBeenCalledTimes(1);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('a failed send keeps the answers and says so; the retry sends', async () => {
    mockGetDraft.mockResolvedValue(draft());
    mockPromote.mockRejectedValueOnce(httpError(502));
    await render();
    type('dp-phone', '214-555-0100'); tick('dp-consent');
    await submit();
    expect(q('[role="alert"]')!.textContent).toContain('That did not send.');
    expect(val('dp-phone')).toBe('214-555-0100');
    await submit();
    expect(mockPromote).toHaveBeenCalledTimes(2);
    expect(q('[data-testid="interview"]')).not.toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('a draft already sent: "Your intake is in." and the way to the AI project, no form to send again', async () => {
    mockGetDraft.mockResolvedValue(draft({ promoted: true }));
    await render();
    expect(container.textContent).toContain(SENT_TITLE);
    expect(q('a[href="/ai-project"]')).not.toBeNull();
    expect(q('form')).toBeNull();
  });
});

describe('/demo-pilot falls back to the public form', () => {
  it('a draft read that fails: the public form with one line saying so, and the public send', async () => {
    mockGetDraft.mockRejectedValue(new Error('Network Error'));
    await render();
    expect(q('[role="status"]')!.textContent).toBe(LOAD_NOTICE);
    expect(q('#dp-growth')).not.toBeNull();
    fillPublic();
    await submit();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockPromote).not.toHaveBeenCalled();
  });

  it.each([404, 403, 401])('a %i (switch off, not a client manager, session ended): the public form, no notice', async (status) => {
    mockGetDraft.mockRejectedValue(httpError(status));
    await render();
    expect(container.textContent).not.toContain(LOAD_NOTICE);
    expect((q('#dp-email') as HTMLInputElement).readOnly).toBe(false);
  });

  it('signed in with no draft: the public form, no notice', async () => {
    mockGetDraft.mockResolvedValue(null);
    await render();
    expect(container.textContent).not.toContain(LOAD_NOTICE);
    expect(val('dp-name')).toBe('');
  });

  it('signed out, or a read-only View-as tab: the draft is never read and the public send runs', async () => {
    mockLive.mockReturnValue(false);
    await render();
    expect(mockGetDraft).not.toHaveBeenCalled();
    fillPublic();
    await submit();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockSave).not.toHaveBeenCalled();
    act(() => root?.unmount()); container.remove();
    mockLive.mockReturnValue(true); mockReadOnly.mockReturnValue(true);
    await render();
    expect(mockGetDraft).not.toHaveBeenCalled();
  });

  it('signed out, the page is unchanged (snapshot of the public markup)', () => {
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/demo-pilot']}><DemoPilotV2 /></MemoryRouter>);
    expect(html).toMatchSnapshot();
  });
});

describe('fillEmpty', () => {
  it('a late draft fills only what the visitor has not typed', () => {
    const typed = { ...EMPTY, fullName: 'Lee', consentContact: true };
    expect(fillEmpty(typed, { fullName: 'Dana Reyes', company: 'Reyes Builders', consentContact: false })).toMatchObject({
      fullName: 'Lee', company: 'Reyes Builders', consentContact: true,
    });
  });
});
