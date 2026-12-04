/**
 * EI2.1: "See their screen" asks for a fresh read-only link on the click and opens it in a new tab; a refusal says
 * why and leaves no blank tab; a double click while it works asks once.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockPost = jest.fn();
jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { post: (...a: unknown[]) => mockPost(...a) } }));

// eslint-disable-next-line import/first
import SeeClientScreenButton from '../SeeClientScreenButton';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '11111111-2222-4333-8444-555555555555';
const URL_ = 'https://enterprise.colaberry.ai/portal/view-as#t=RO.TOKEN.X&next=%2Fportal%2Fclient';
let root: Root;
let host: HTMLDivElement;
let tab: { opener: unknown; location: { href: string }; close: jest.Mock };

beforeEach(() => {
  jest.clearAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  tab = { opener: 'admin', location: { href: 'about:blank' }, close: jest.fn() };
  jest.spyOn(window, 'open').mockImplementation(() => tab as unknown as Window);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const click = async () => {
  await act(async () => { (host.querySelector('[data-testid="see-client-screen"]') as HTMLButtonElement).click(); });
};

it('opens the client\'s read-only screen in a new tab, cut off from this one', async () => {
  mockPost.mockResolvedValue({ data: { url: URL_ } });
  act(() => root.render(<SeeClientScreenButton clientId={ID} />));
  expect(host.textContent).toContain('See their screen');
  await click();
  expect(mockPost).toHaveBeenCalledWith(`/api/admin/enterprise-clients/${ID}/view-as`);
  expect(tab.location.href).toBe(URL_);
  expect(tab.opener).toBeNull();
  expect(host.querySelector('[data-testid="see-client-screen-error"]')).toBeNull();
});

it('no business account yet: shows the server\'s sentence and closes the blank tab', async () => {
  mockPost.mockRejectedValue({ response: { status: 409, data: { error: 'This client has no business account yet, so there is no screen to see.' } } });
  act(() => root.render(<SeeClientScreenButton clientId={ID} />));
  await click();
  expect(tab.close).toHaveBeenCalled();
  expect(host.textContent).toContain('no business account yet');
});

it('a network failure or a reply with no link says so plainly', async () => {
  for (const r of [() => mockPost.mockRejectedValue(new Error('Network Error')), () => mockPost.mockResolvedValue({ data: {} })]) {
    r();
    act(() => root.render(<SeeClientScreenButton clientId={ID} />));
    await click();
    expect(host.textContent).toContain('Could not open their screen. Try again.');
  }
});

it('while it works the button is disabled, so a double click asks once', async () => {
  let resolve: (v: unknown) => void = () => undefined;
  mockPost.mockReturnValue(new Promise((r) => { resolve = r; }));
  act(() => root.render(<SeeClientScreenButton clientId={ID} />));
  const b = host.querySelector('[data-testid="see-client-screen"]') as HTMLButtonElement;
  await act(async () => { b.click(); });
  expect(b.disabled).toBe(true);
  await act(async () => { b.click(); });
  expect(mockPost).toHaveBeenCalledTimes(1);
  await act(async () => { resolve({ data: { url: URL_ } }); });
  expect(b.disabled).toBe(false);
});
