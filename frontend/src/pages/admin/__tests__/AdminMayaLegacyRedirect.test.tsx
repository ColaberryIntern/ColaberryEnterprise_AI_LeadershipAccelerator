/**
 * The old `/admin/outbound-approvals` link resolves Maya's agent id and lands on her Outbound tab,
 * carrying any `#fragment` through so a deep link to a section survives the redirect.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import AdminMayaLegacyRedirect, { AGENT_LIST_FALLBACK } from '../AdminMayaLegacyRedirect';
import routeTable from '../../../routes/__fixtures__/adminRouteTable.json';
import * as api from '../../../services/mayaConsoleApi';

jest.mock('../../../services/mayaConsoleApi', () => ({
  ...jest.requireActual('../../../services/mayaConsoleApi'),
  getMayaGoLive: jest.fn(),
}));

const mocked = api as jest.Mocked<typeof api>;
let container: HTMLDivElement;
let root: Root | null = null;

function Where(): React.ReactElement {
  const l = useLocation();
  return <p id="where">{`${l.pathname}${l.search}${l.hash}`}</p>;
}

async function land(entry: string): Promise<string> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/admin/outbound-approvals" element={<AdminMayaLegacyRedirect tab="outbound" />} />
          <Route path="/admin/agents/*" element={<Where />} />
          <Route path={AGENT_LIST_FALLBACK} element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
  return container.querySelector('#where')?.textContent ?? '';
}

beforeEach(() => {
  jest.clearAllMocks();
  mocked.getMayaGoLive.mockResolvedValue({ agent: { id: 'maya-id' } } as unknown as Awaited<ReturnType<typeof api.getMayaGoLive>>);
});

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  container.remove();
});

it('keeps the #fragment so the link can land on a section', async () => {
  expect(await land('/admin/outbound-approvals#maya-auto-approve')).toBe('/admin/agents/maya-id?tab=outbound#maya-auto-approve');
});

it('adds nothing when there is no fragment', async () => {
  expect(await land('/admin/outbound-approvals')).toBe('/admin/agents/maya-id?tab=outbound');
});

it('falls back to the agent list when Maya has no agent row', async () => {
  mocked.getMayaGoLive.mockResolvedValue({ agent: null } as unknown as Awaited<ReturnType<typeof api.getMayaGoLive>>);
  expect(await land('/admin/outbound-approvals')).toBe(AGENT_LIST_FALLBACK);
});

it('offers the agent list as a link when the lookup fails', async () => {
  mocked.getMayaGoLive.mockRejectedValue(new Error('network down'));
  await land('/admin/outbound-approvals');
  expect(container.querySelector('a')?.getAttribute('href')).toBe(AGENT_LIST_FALLBACK);
});

it('sends the reader to a route that exists, never the old dead /admin/agents', () => {
  const paths = new Set((routeTable as { entries: Array<{ path: string }> }).entries.map((e) => e.path));
  expect(paths.has(AGENT_LIST_FALLBACK)).toBe(true);
  expect(paths.has('/admin/agents')).toBe(false);
});
