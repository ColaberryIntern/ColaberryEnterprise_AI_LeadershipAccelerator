import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import BoardConnectPage, { BOARD_CALLBACK } from '../BoardConnectPage';

// /board/connect: hands a one-time code back to the Tab Board, using only the real sign-in (CC-20261130-u0st).

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STATE = 'a'.repeat(48), CODE = 'c'.repeat(64);
const good = `?state=${STATE}&redirect=${encodeURIComponent(BOARD_CALLBACK)}`;
const answer = (status: number, body: unknown) => Promise.resolve({ status, json: () => Promise.resolve(body) } as unknown as Response);

let host: HTMLDivElement;
let root: Root;
let assign: jest.Mock;
const fetchMock = jest.fn();
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  assign = jest.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign } });
  fetchMock.mockReset();
  (globalThis as unknown as { fetch: jest.Mock }).fetch = fetchMock;
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
async function open(qs: string) {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[`/board/connect${qs}`]}><Routes><Route path="/board/connect" element={<BoardConnectPage />} /></Routes></MemoryRouter>);
  });
  await settle();
}
const text = () => host.textContent || '';

it('refuses a link that did not come from the board (wrong redirect or state) and calls nothing', async () => {
  localStorage.setItem('participant_token', 'p.p.p');
  await open(`?state=${STATE}&redirect=${encodeURIComponent('https://evil.example/cb')}`);
  expect(text()).toMatch(/did not come from your Tab Board/);
  await open(`?state=nothex&redirect=${encodeURIComponent(BOARD_CALLBACK)}`);
  expect(text()).toMatch(/did not come from your Tab Board/);
  expect(fetchMock).not.toHaveBeenCalled(); expect(assign).not.toHaveBeenCalled();
});

it('signed out: asks the person to sign in to the portal first', async () => {
  await open(good);
  expect(text()).toMatch(/Sign in to the portal with the email you use for work/);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('signed in: gets a code and sends ONLY the code back to the board; a View-as preview is never used', async () => {
  localStorage.setItem('participant_token', 'p.p.p');
  sessionStorage.setItem('view_as_participant_token', 'viewas.v.v');
  fetchMock.mockReturnValue(answer(200, { code: CODE }));
  await open(good);
  expect(assign).toHaveBeenCalledWith(`${BOARD_CALLBACK}?state=${STATE}&code=${CODE}`);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('/api/board/session/handoff');
  expect(init.headers.Authorization).toBe('Bearer p.p.p');
  expect(JSON.parse(init.body)).toEqual({ state: STATE });
  expect(text()).toMatch(/You can close this tab/);
});

it('an expired portal sign-in falls back to the admin sign-in', async () => {
  localStorage.setItem('participant_token', 'p.p.p'); localStorage.setItem('admin_token', 'a.a.a');
  fetchMock.mockReturnValueOnce(answer(401, { error: 'x' })).mockReturnValueOnce(answer(200, { code: CODE }));
  await open(good);
  expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer a.a.a');
  expect(assign).toHaveBeenCalled();
});

it('a server error shows the reason and does not send the person anywhere', async () => {
  localStorage.setItem('admin_token', 'a.a.a');
  fetchMock.mockReturnValue(answer(503, { error: 'The board is starting up. Try again in a minute.' }));
  await open(good);
  expect(text()).toMatch(/starting up/);
  expect(assign).not.toHaveBeenCalled();
});
