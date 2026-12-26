/**
 * SC4.4: "Get my AI Blueprint" as a visitor uses it, inside AiBlueprint: the save panel, the private link, the email
 * line, Send again after a failed email, and Update my link after the numbers move. The API is a jest.fn standing in
 * for saveBlueprint (the route's own behavior is pinned by the backend's route and integration tests).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import AiBlueprint from '../AiBlueprint';
import type { BlueprintDetails, BlueprintInputs, SavedLink, SelectedOpportunity } from '../../../services/aliCardApi';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPP: SelectedOpportunity = {
  key: 'construction.estimates', title: 'Faster estimates', unit: 'estimates', blurb: 'b', incoming: 'Request arrives',
  ai_roles: ['R1', 'R2', 'R3', 'R4'], ai_verbs: ['Read the request', 'Price it', 'Draft the estimate', 'Chase the reply'],
  outputs: ['o1', 'o2', 'o3', 'o4'], human_gates: ['Approve the price', 'Approve what goes out'],
  inputs: { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 },
};
const LINK = (email: SavedLink['email']): SavedLink => ({ path: '/ali/b/tok00000000000000000000000000001', expires_at: '2027-04-12T15:00:00.000Z', email });

let container: HTMLDivElement;
let root: Root | null = null;
const onSave = jest.fn<Promise<SavedLink>, [BlueprintInputs, BlueprintDetails]>();
const onGetBlueprint = jest.fn<void, [BlueprintInputs]>();
const onBuild = jest.fn<void, [BlueprintInputs]>();
const onOthers = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(props: Partial<React.ComponentProps<typeof AiBlueprint>> = {}): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(<AiBlueprint opportunity={OPP} crumb="Construction / Faster estimates" onSave={onSave} onGetBlueprint={onGetBlueprint} onBuild={onBuild} onOthers={onOthers} {...props} />);
  });
}
const $ = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const byText = (sel: string, t: string) => Array.from(container.querySelectorAll(sel)).find((e) => e.textContent?.includes(t)) as HTMLElement | undefined;
async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error('element not found');
  await act(async () => { (el as HTMLElement).click(); });
}
async function type(label: string, value: string): Promise<void> {
  await act(async () => {
    const el = Array.from(container.querySelectorAll('.ac-getbp label')).find((l) => l.textContent?.startsWith(label))?.querySelector('input') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit(): Promise<void> {
  await act(async () => { $('form.ac-getbp')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}
async function slide(field: string, v: number): Promise<void> {
  await act(async () => {
    const el = container.querySelector(`input[type="range"][data-field="${field}"]`) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const openPanel = () => click(byText('button', 'Get my AI Blueprint'));

describe('the save panel', () => {
  it('Get opens the panel (aria-expanded) instead of calling the Exchange fallback; both fields are optional', async () => {
    await render();
    expect($('.ac-getbp')).toBeNull();
    await openPanel();
    expect(byText('button', 'Get my AI Blueprint')?.getAttribute('aria-expanded')).toBe('true');
    expect(onGetBlueprint).not.toHaveBeenCalled();
    expect(Array.from(container.querySelectorAll('.ac-getbp .ac-lbl')).map((l) => l.textContent)).toEqual(['Name (optional)', 'Email (optional)']);
    expect(byText('.ac-getbp button', 'Save my blueprint')).toBeTruthy();
  });

  it('link only: saves with no details at the numbers on screen and shows the link, its date in Central time, and no email line', async () => {
    onSave.mockResolvedValue(LINK('none'));
    await render();
    await slide('recoveryPercent', 75);
    await openPanel();
    await submit();
    expect(onSave).toHaveBeenCalledWith({ ...OPP.inputs, recovery: 0.75 }, {});
    expect($('.ac-bplink')?.getAttribute('href')).toBe(`${window.location.origin}/ali/b/tok00000000000000000000000000001`);
    expect($('.ac-getbp')?.textContent).toContain('It stays open until April 12, 2027.');
    expect($('.ac-getbp [role="alert"]')).toBeNull();
    expect($('.ac-getbp')?.textContent).not.toContain('email');
  });

  it('an email without a name is stopped here: the name box gets focus and nothing is sent', async () => {
    await render();
    await openPanel();
    await type('Email', 'dana@example.com');
    expect(byText('.ac-getbp button', 'Save and email me the link')).toBeTruthy();
    await submit();
    expect(onSave).not.toHaveBeenCalled();
    expect($('.ac-getbp [role="alert"]')?.textContent).toBe('Add your name to send the email.');
    expect(document.activeElement).toBe(container.querySelector('.ac-getbp input[autocomplete="name"]'));
  });

  it('with an email: trimmed details go to the server and the panel says the link was sent', async () => {
    onSave.mockResolvedValue(LINK('sent'));
    await render();
    await openPanel();
    await type('Name', '  Dana Reyes ');
    await type('Email', ' dana@example.com ');
    await submit();
    expect(onSave).toHaveBeenCalledWith(OPP.inputs, { name: 'Dana Reyes', email: 'dana@example.com' });
    expect($('.ac-getbp')?.textContent).toContain('We sent the link to your email.');
    expect(byText('.ac-getbp button', 'Send again')).toBeUndefined();
  });

  it('a failed email keeps the link, says so out loud, and Send again repeats the same details once', async () => {
    onSave.mockResolvedValueOnce(LINK('not_sent')).mockResolvedValueOnce(LINK('sent'));
    await render();
    await openPanel();
    await type('Name', 'Dana Reyes');
    await type('Email', 'dana@example.com');
    await submit();
    expect($('.ac-bplink')).not.toBeNull();
    expect($('.ac-getbp [role="alert"]')?.textContent).toBe('The email did not go through. Your link works; try again to resend it.');
    await click(byText('.ac-getbp button', 'Send again'));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[1]).toEqual([OPP.inputs, { name: 'Dana Reyes', email: 'dana@example.com' }]);
    expect($('.ac-getbp')?.textContent).toContain('We sent the link to your email.');
  });

  it('a refused save shows the server\'s message and keeps the form', async () => {
    onSave.mockRejectedValue({ response: { status: 400, data: { error: 'Check your email address.' } } });
    await render();
    await openPanel();
    await type('Name', 'Dana');
    await type('Email', 'nope');
    await submit();
    expect($('.ac-getbp [role="alert"]')?.textContent).toBe('Check your email address.');
    expect($('form.ac-getbp')).not.toBeNull();
  });

  it('moving a slider after saving offers to update the link, which saves the new numbers', async () => {
    onSave.mockResolvedValue(LINK('none'));
    await render();
    await openPanel();
    await submit();
    expect(byText('.ac-getbp button', 'Update my link')).toBeUndefined();
    await slide('perWeek', 80);
    expect($('.ac-getbp')?.textContent).toContain('Your numbers changed since you saved.');
    await click(byText('.ac-getbp button', 'Update my link'));
    expect(onSave.mock.calls[1][0]).toEqual({ ...OPP.inputs, perWeek: 80 });
    expect(byText('.ac-getbp button', 'Update my link')).toBeUndefined();
  });

  it('Copy link writes the full link and says Copied', async () => {
    const writeText = jest.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    onSave.mockResolvedValue(LINK('none'));
    await render();
    await openPanel();
    await submit();
    await click(byText('.ac-getbp button', 'Copy link'));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/ali/b/tok00000000000000000000000000001`);
    expect(byText('.ac-getbp button', 'Copied')).toBeTruthy();
  });
});

describe('without onSave', () => {
  it('Get calls the Exchange fallback with the numbers (the visitor\'s own problem)', async () => {
    await render({ onSave: undefined });
    await openPanel();
    expect(onGetBlueprint).toHaveBeenCalledWith(OPP.inputs);
    expect($('.ac-getbp')).toBeNull();
  });

  it('the saved page passes neither and no onOthers: no Back, no Get, no other opportunities; its note shows', async () => {
    await render({ onSave: undefined, onGetBlueprint: undefined, onOthers: undefined, note: <p className="ac-savednote">Your saved blueprint.</p> });
    expect($('.ac-back')).toBeNull();
    expect(byText('button', 'Get my AI Blueprint')).toBeUndefined();
    expect(byText('button', 'See the other opportunities')).toBeUndefined();
    expect(byText('button', 'Build this with Ali')).toBeTruthy();
    expect($('.ac-savednote')?.textContent).toBe('Your saved blueprint.');
  });
});
