import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import AdminApolloPage from '../../../pages/admin/AdminApolloPage';
import { unavailableMessage } from '../ProspectSourceNotice';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ token: 't' }) }));
jest.mock('../../ui/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function searchReturning(body: object) {
  (global as any).fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => body });
  await act(async () => { root.render(<MemoryRouter><AdminApolloPage /></MemoryRouter>); });
  await act(async () => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

test('import off: the page says unavailable and does not show a zero match count', async () => {
  await searchReturning({
    people: [], total: 0, source_status: 'unavailable',
    unavailable_message: 'Source unavailable: list import switched off',
  });
  expect(host.textContent).toContain('Source unavailable: list import switched off.');
  expect(host.querySelector('.admin-stat-card__value')!.textContent).toBe('Unavailable');
});

test('a real empty result shows zero and no notice', async () => {
  await searchReturning({ people: [], total: 0, source_status: 'ok', unavailable_message: null });
  expect(host.textContent).not.toContain('unavailable');
  expect(host.querySelector('.admin-stat-card__value')!.textContent).toBe('0');
});

test('unavailableMessage handles missing data and a missing message', () => {
  expect(unavailableMessage(undefined)).toBeNull();
  expect(unavailableMessage({})).toBeNull();
  expect(unavailableMessage({ source_status: 'unavailable' })).toBe('Source unavailable');
});
