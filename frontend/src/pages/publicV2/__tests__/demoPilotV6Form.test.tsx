/**
 * WS2.7: /demo-pilot in Aleem's v6 design with every behavior of the live form kept. These drive the
 * real page (signed out, the public path) and pin what the re-skin must not change: the field names,
 * the exact body POST /api/enterprise/intake receives, one send per double click, a 400 that names
 * the field under it, a 500 that keeps the answers, the 5,000-character boundary and the counter.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const mockCreate = jest.fn();
jest.mock('../../../services/enterpriseIntakeApi', () => ({ createIntake: (...a: unknown[]) => mockCreate(...a) }));
jest.mock('../../../utils/participantToken', () => ({ hasLiveParticipantSession: () => false, isReadOnlyParticipantSession: () => false }));
jest.mock('../../../utils/tracker', () => ({ trackEvent: jest.fn(), identifyVisitor: jest.fn() }));
jest.mock('../DemoPilotIntake', () => ({ __esModule: true, default: ({ token }: { token: string }) => <p data-testid="interview">{token}</p> }));

// eslint-disable-next-line import/first
import { DemoPilotV2 } from '../DemoPilotV2';
// eslint-disable-next-line import/first
import { FIELD_LIMITS } from '../demoPilotModel';
// eslint-disable-next-line import/first
import { isV6Ported } from '../../../components/publicV2/behavior/v6PortedRoutes';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LIMIT = FIELD_LIMITS.process as number;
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
      <MemoryRouter initialEntries={['/demo-pilot?utm_source=ws27']}>
        <Routes><Route path="/demo-pilot" element={<><DemoPilotV2 /><Where /></>} /></Routes>
      </MemoryRouter>,
    );
  });
  await flush();
}
beforeEach(() => {
  mockCreate.mockResolvedValue({ token: '33333333-3333-4333-8333-333333333333', callAvailable: false });
  window.scrollTo = jest.fn() as never;
});
afterEach(() => { act(() => root?.unmount()); container?.remove(); mockCreate.mockReset(); });

const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
function setValue(id: string, value: string): void {
  const el = q(`#${id}`) as HTMLInputElement | HTMLTextAreaElement;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
function pick(id: string, value: string): void {
  const el = q(`#${id}`) as HTMLSelectElement;
  act(() => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); });
}
const click = (id: string): void => { act(() => { (q(`#${id}`) as HTMLInputElement).click(); }); };
function fill(process = 'Bids are retyped by hand.'): void {
  click('dp-service-guide');
  pick('dp-dept', 'Operations');
  pick('dp-start', 'This quarter');
  pick('dp-growth', 'budget');
  setValue('dp-process', process);
  setValue('dp-people', '4');
  setValue('dp-hours', '1,200');
  setValue('dp-return', 'Hours back');
  setValue('dp-deciders', 'Our CFO');
  setValue('dp-name', 'Dana Reyes');
  setValue('dp-email', 'dana@example.com');
  setValue('dp-company', 'Reyes Builders');
  setValue('dp-role', 'Owner');
  setValue('dp-website', 'reyes.example');
  setValue('dp-phone', '214-555-0100');
  click('dp-phone-consent');
  click('dp-consent');
}
async function submit(times = 1): Promise<void> {
  await act(async () => { for (let i = 0; i < times; i += 1) q('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
}
const refused = (status: number, details?: unknown) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { error: 'x', details } } });

describe('the field names and the body sent are unchanged by the re-skin', () => {
  it('renders every live field name, in the live order', () => {
    const h = renderToStaticMarkup(<MemoryRouter initialEntries={['/demo-pilot']}><DemoPilotV2 /></MemoryRouter>);
    const names = Array.from(h.matchAll(/<(?:input|select|textarea)[^>]*\bname="([^"]+)"/g)).map((m) => m[1]);
    expect(Array.from(new Set(names))).toEqual([
      'service', 'department', 'startTiming', 'growthPreference', 'process', 'peopleCount', 'hoursPerWeek', 'requiredReturn',
      'otherDeciders', 'fullName', 'email', 'company', 'role', 'website', 'phone', 'callConsent', 'consentContact',
    ]);
  });

  it('happy: one submit posts exactly this body once and opens the interview', async () => {
    await render();
    fill();
    await submit();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0]).toEqual({
      fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', role: 'Owner', phone: '214-555-0100',
      callConsent: true, website: 'reyes.example', service: 'guide', department: 'Operations', process: 'Bids are retyped by hand.',
      peopleCount: 4, hoursPerWeek: 1200, requiredReturn: 'Hours back', startTiming: 'This quarter', otherDeciders: 'Our CFO',
      growthPreference: 'budget', consentContact: true, utmSource: '', utmMedium: '', utmCampaign: '', pageUrl: window.location.href,
    });
    expect(q('[data-testid="where"]')!.textContent).toBe('?intake=33333333-3333-4333-8333-333333333333');
    expect(q('[data-testid="interview"]')).not.toBeNull();
  });
});

describe('idempotency: a double click sends once', () => {
  it('two submits before the first settles post once', async () => {
    let settle: (v: unknown) => void = () => undefined;
    mockCreate.mockImplementation(() => new Promise((r) => { settle = r; }));
    await render();
    fill();
    await submit(2);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect((q('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    expect(q('button[type="submit"]')!.getAttribute('aria-busy')).toBe('true');
    await act(async () => { settle({ token: '44444444-4444-4444-8444-444444444444', callAvailable: false }); });
    await flush();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(q('[data-testid="interview"]')!.textContent).toBe('44444444-4444-4444-8444-444444444444');
  });
});

describe('failure: a refused send says why', () => {
  it('a 400 names the field: the reason sits under it, the field is marked, the alert names it', async () => {
    mockCreate.mockRejectedValueOnce(refused(400, [{ field: 'email', message: 'Invalid email address' }]));
    await render();
    fill();
    await submit();
    const err = q('#dp-email-err')!;
    expect(err.className).toBe('b-error-text');
    expect(err.textContent).toContain('Invalid email address');
    expect(q('#dp-email')!.getAttribute('aria-invalid')).toBe('true');
    expect(q('#dp-email')!.getAttribute('aria-describedby')).toBe('dp-email-err');
    const alert = q('[role="alert"]')!;
    expect(alert.className).toContain('b-alert--danger');
    expect(alert.textContent).toBe('That did not send. Please fix: Work email (marked in red above).');
    expect(q('[data-testid="where"]')!.textContent).toBe('?utm_source=ws27');
  });

  it('a 500 gives the email route and keeps every answer; the retry sends', async () => {
    mockCreate.mockRejectedValueOnce(refused(500));
    await render();
    fill();
    await submit();
    expect(q('[role="alert"]')!.textContent).toContain('info@colaberry.com');
    expect((q('#dp-process') as HTMLTextAreaElement).value).toBe('Bids are retyped by hand.');
    expect((q('#dp-phone') as HTMLInputElement).value).toBe('214-555-0100');
    await submit();
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(q('[data-testid="interview"]')).not.toBeNull();
  });

  it('an empty send is stopped in the page with the live summary, nothing posted', async () => {
    await render();
    await submit();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(q('[role="alert"]')!.textContent).toMatch(/^Please fix: Your name, Work email, Company, The process you would start with, What you need, Mobile number, Agreement to be contacted/);
    expect(q('#dp-service-err')!.textContent).toContain('Not sure yet');
    expect(q('fieldset')!.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('boundary: the shared 5,000-character limit', () => {
  it('reads the limit from the shared model (5,000)', () => { expect(LIMIT).toBe(5000); });

  it('exactly 5,000 is sent, with the counter at 5,000 / 5,000 and not red', async () => {
    await render();
    fill('x'.repeat(LIMIT));
    expect(q('#dp-process-count')!.textContent).toBe('5,000 / 5,000 characters');
    expect(q('#dp-process-count')!.className).toBe('b-help');
    await submit();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect((mockCreate.mock.calls[0][0] as { process: string }).process).toHaveLength(LIMIT);
  });

  it('5,001 is stopped before sending, the counter turns red and the reason sits under the box', async () => {
    await render();
    fill('x'.repeat(LIMIT + 1));
    expect(q('#dp-process-count')!.textContent).toBe('5,001 / 5,000 characters (too long, please shorten)');
    expect(q('#dp-process-count')!.className).toBe('b-error-text');
    await submit();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(q('#dp-process-err')!.textContent).toMatch(/under 5,000 characters \(it is 5,001 now\)/);
    expect(q('#dp-process')!.getAttribute('aria-describedby')).toBe('dp-process-count dp-process-err');
  });

  it('the counter follows typing', async () => {
    await render();
    setValue('dp-process', 'Twelve chars');
    expect(q('#dp-process-count')!.textContent).toBe('12 / 5,000 characters');
  });

  it('the counter never adds height: label line where it fits, the box corner on a phone, in the flow when red', () => {
    const h = renderToStaticMarkup(<MemoryRouter initialEntries={['/demo-pilot']}><DemoPilotV2 /></MemoryRouter>);
    // The count sits in the label's row, and both are inside the box's positioning wrapper with the textarea.
    expect(h).toMatch(/<div class="dp6-procbox"><div class="dp6-labelrow"><label for="dp-process">[^<]+<\/label><p id="dp-process-count"[^>]*>[^]*?<\/p><\/div><textarea/);
    const cssText = fs.readFileSync(path.resolve(__dirname, '../demoPilotV6/demoPilotV6.css'), 'utf8');
    expect(cssText).toMatch(/container: dp6proc \/ inline-size/);
    // Only the calm (b-help) count is lifted into the corner; the red one stays in the flow.
    expect(cssText).toMatch(/@container dp6proc \(max-width: 340px\)[^]*#dp-process-count\.b-help \{[^}]*position: absolute/);
    expect(cssText).not.toMatch(/#dp-process-count\.b-error-text[^{]*\{[^}]*position: absolute/);
  });

  it('dark draws the native radios and checkboxes dark: the shared site.css rule wins, so the page needs none of its own', () => {
    // Fixed for every v6 page in scripts/enterpriseV6/scopeCss.js; the cascade itself is resolved and guarded in
    // styles/__tests__/enterpriseV6Scope.test.ts ("native radios and checkboxes follow the theme").
    const cssText = fs.readFileSync(path.resolve(__dirname, '../demoPilotV6/demoPilotV6.css'), 'utf8');
    expect(cssText).not.toMatch(/color-scheme/);
    const site = fs.readFileSync(path.resolve(__dirname, '../../../styles/enterpriseV6/site.css'), 'utf8');
    expect(site).toContain(':where(html.ent6):root{color-scheme:light}');
    expect(site).not.toContain('html.ent6{color-scheme:light}');
  });
});

describe('Aleem\'s markup, scoped to this page', () => {
  it('his classes: lp-demo with intro, more and form; the form is his b-card', () => {
    const h = renderToStaticMarkup(<MemoryRouter initialEntries={['/demo-pilot']}><DemoPilotV2 /></MemoryRouter>);
    expect(h).toContain('class="b-section lp-sec lp-hero"');
    expect(h).toContain('class="lp-demo dp6-demo"');
    expect(h).toMatch(/<form class="lp-swap b-card"/);
    expect(h).toContain('class="b-btn b-btn--block"');
    // W50: the demo before the ask, in the document and on one column.
    expect(h.indexOf('lp-demo__intro')).toBeLessThan(h.indexOf('lp-demo__more'));
    expect(h.indexOf('lp-demo__more')).toBeLessThan(h.indexOf('lp-demo__form'));
    const cssText = fs.readFileSync(path.resolve(__dirname, '../demoPilotV6/demoPilotV6.css'), 'utf8');
    expect(cssText).toMatch(/grid-template-areas: "intro" "more" "form"/);
  });

  it('no em or en dash and no emoji on the page', () => {
    const t = renderToStaticMarkup(<MemoryRouter initialEntries={['/demo-pilot']}><DemoPilotV2 /></MemoryRouter>).replace(/<[^>]*>/g, ' ');
    expect(t).not.toMatch(/[\u2013\u2014]/);
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('is a v6 route; /contact and /lab only redirect to it', () => {
    expect(isV6Ported('/demo-pilot')).toBe(true);
    expect(isV6Ported('/contact')).toBe(false);
    expect(isV6Ported('/lab')).toBe(false);
  });
});
