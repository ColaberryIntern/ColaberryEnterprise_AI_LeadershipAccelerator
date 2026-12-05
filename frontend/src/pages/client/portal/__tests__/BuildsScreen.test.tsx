/**
 * EV1.3 Builds screen (Guide clients): each build with who builds it, its stage and progress; an empty state;
 * a failed load says so instead of a blank page.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockBuilds = jest.fn();
jest.mock('../../../../services/clientPortalApi', () => ({ getClientBuilds: (...a: unknown[]) => mockBuilds(...a) }));

// eslint-disable-next-line import/first
import BuildsScreen from '../BuildsScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | undefined;
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<BuildsScreen />); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
afterEach(() => { act(() => root?.unmount()); container?.remove(); mockBuilds.mockReset(); });

describe('EV1.3 BuildsScreen', () => {
  it('lists each build with who builds it, its stage and its progress', async () => {
    mockBuilds.mockResolvedValue({ builds: [{ id: 'b1', builderName: 'Dana Ruiz', builderEmail: null, title: 'Invoice triage agent', stage: 'building', progress: 40, lastUpdate: 'Reads the inbox', updatedAt: new Date().toISOString() }] });
    await render();
    const row = q('team-build')!;
    expect(row.textContent).toContain('Invoice triage agent');
    expect(row.textContent).toContain('Built by Dana Ruiz');
    expect(row.textContent).toContain('Building');
    expect(row.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('40');
  });

  it('no builds yet shows the empty state', async () => {
    mockBuilds.mockResolvedValue({ builds: [] });
    await render();
    expect(q('builds-empty')).not.toBeNull();
  });

  it('a failed load says so', async () => {
    mockBuilds.mockRejectedValue(new Error('down'));
    await render();
    expect(q('builds-error')).not.toBeNull();
  });
});
