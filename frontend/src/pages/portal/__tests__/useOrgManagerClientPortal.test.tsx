/**
 * EP1.7 test (c) from the plan audit: an invited colleague of a company whose client portal is open
 * (account.client_portal.enabled true, is_org_manager false, org null) is NOT a manager in the training:
 * useOrgManager gives isManager false and no org, so the portal's manager navigation never appears for them.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockFetch = jest.fn();
jest.mock('../../../services/portalSettingsApi', () => ({ fetchSettings: (...a: unknown[]) => mockFetch(...a) }));

// eslint-disable-next-line import/first
import { useOrgManager } from '../useIsOrgManager';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let seen: ReturnType<typeof useOrgManager> | null = null;
function Probe(): null { seen = useOrgManager(); return null; }

describe('EP1.7 useOrgManager for an invited colleague', () => {
  it('client_portal open does not make a member a manager', async () => {
    mockFetch.mockResolvedValue({ account: { is_org_manager: false, org: null, client_portal: { enabled: true } } });
    const container = document.createElement('div');
    let root: Root | undefined;
    await act(async () => { root = createRoot(container); root.render(<Probe />); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    expect(seen).toEqual({ isManager: false, org: null, loaded: true });
    act(() => root?.unmount());
  });
});
