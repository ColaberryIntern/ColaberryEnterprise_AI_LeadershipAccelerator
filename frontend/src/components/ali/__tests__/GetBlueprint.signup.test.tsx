/**
 * SC8.4: after "Get my AI Blueprint" saves, the live card also offers "Create my account", prefilled with the name and
 * email given there. The saved page (no signupSessionId) offers nothing new. Saving itself is SC4.4, unchanged and
 * pinned by GetBlueprint.test.tsx. submitSignup is mocked; the route is covered by backend aliSignupRoutes.test.ts.
 */
const mockSignup = jest.fn();
jest.mock('../../../services/aliCardApi', () => ({
  ...jest.requireActual('../../../services/aliCardApi'),
  submitSignup: (...a: unknown[]) => mockSignup(...a),
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import AiBlueprint from '../AiBlueprint';
import type { BlueprintDetails, BlueprintInputs, SavedLink, SelectedOpportunity } from '../../../services/aliCardApi';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SID = '5e550000-0000-4000-8000-000000000001';
const OPP: SelectedOpportunity = {
  key: 'construction.estimates', title: 'Faster estimates', unit: 'estimates', blurb: 'b', incoming: 'Request arrives',
  ai_roles: ['R1', 'R2', 'R3', 'R4'], ai_verbs: ['Read the request', 'Price it', 'Draft the estimate', 'Chase the reply'],
  outputs: ['o1', 'o2', 'o3', 'o4'], human_gates: ['Approve the price', 'Approve what goes out'],
  inputs: { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 },
};
const LINK: SavedLink = { path: '/ali/b/tok00000000000000000000000000001', expires_at: '2027-04-12T15:00:00.000Z', email: 'sent' };

let container: HTMLDivElement;
let root: Root | null = null;
const onSave = jest.fn<Promise<SavedLink>, [BlueprintInputs, BlueprintDetails]>();

beforeEach(() => {
  jest.clearAllMocks();
  onSave.mockResolvedValue(LINK);
  mockSignup.mockResolvedValue(undefined);
  window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(signupSessionId?: string | null): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(<AiBlueprint opportunity={OPP} crumb="Construction / Faster estimates" onSave={onSave} onBuild={jest.fn()} onOthers={jest.fn()} signupSessionId={signupSessionId} />);
  });
}
const byText = (sel: string, t: string) => Array.from(container.querySelectorAll(sel)).find((e) => e.textContent?.includes(t)) as HTMLElement | undefined;
const click = async (el: Element | null | undefined) => { if (!el) throw new Error('element not found'); await act(async () => { (el as HTMLElement).click(); }); };
async function type(scope: string, label: string, value: string): Promise<void> {
  await act(async () => {
    const el = Array.from(container.querySelectorAll(`${scope} label`)).find((l) => l.textContent?.startsWith(label))?.querySelector('input') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const submit = async (sel: string) => { await act(async () => { container.querySelector(sel)?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };

async function saveWith(name: string, email: string): Promise<void> {
  await click(byText('button', 'Get my AI Blueprint'));
  if (name) await type('form.ac-getbp', 'Name', name);
  if (email) await type('form.ac-getbp', 'Email', email);
  await submit('form.ac-getbp');
}

describe('GetBlueprint with "Create my account" (SC8.4)', () => {
  it('the form before saving is unchanged: no account offer until the blueprint is saved', async () => {
    await render(SID);
    await click(byText('button', 'Get my AI Blueprint'));
    expect(container.querySelector('.ac-signup')).toBeNull();
  });

  it('saved with a name and email: the offer is prefilled and one tap signs up once, then "Check your email"', async () => {
    await render(SID);
    await saveWith('Dana Reyes', 'dana@example.com');
    expect(onSave).toHaveBeenCalledTimes(1);
    await click(byText('.ac-signup button', 'Create my account'));
    await submit('form.ac-signup');
    expect(mockSignup).toHaveBeenCalledTimes(1);
    expect(mockSignup.mock.calls[0].slice(0, 2)).toEqual([SID, { name: 'Dana Reyes', email: 'dana@example.com' }]);
    expect(container.textContent).toContain('We sent a sign-in link to dana@example.com. It works for 15 minutes.');
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('saved as a link only: the offer opens empty and asks for both', async () => {
    onSave.mockResolvedValue({ ...LINK, email: 'none' });
    await render(SID);
    await saveWith('', '');
    await click(byText('.ac-signup button', 'Create my account'));
    await submit('form.ac-signup');
    expect(mockSignup).not.toHaveBeenCalled();
    expect(byText('[role="alert"]', 'Add your name and email.')).toBeTruthy();
  });

  it('the live card passes its visit id to the blueprint (AliCardPage), so the offer appears there', () => {
    const page = require('fs').readFileSync(require('path').join(__dirname, '..', '..', '..', 'pages', 'ali', 'AliCardPage.tsx'), 'utf8') as string;
    const element = page.slice(page.indexOf('<AiBlueprint key='), page.indexOf('onOthers={toOthers} />'));
    expect(element).toContain('signupSessionId={sessionId}');
  });

  it('the saved page (no visit id) offers no account', async () => {
    await render(undefined);
    await saveWith('Dana Reyes', 'dana@example.com');
    expect(byText('.ac-getbp', 'Your private link')).toBeTruthy();
    expect(container.querySelector('.ac-signup')).toBeNull();
  });
});
