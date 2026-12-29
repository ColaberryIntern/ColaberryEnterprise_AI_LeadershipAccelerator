/** W40: an Enterprise Client's Command Center and demo on their company page. */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockGet = jest.fn();
jest.mock('../../../../services/orgApi', () => ({ getOrgClientDemo: (...a: unknown[]) => mockGet(...a) }));

// eslint-disable-next-line import/first
import ClientProjectCard, { CLIENT_PROJECT_TITLE } from '../ClientProjectCard';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | undefined;

async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<ClientProjectCard />);
  });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  mockGet.mockReset();
});

const base = { message: 'Words.', commandCenterUrl: null, demoUrl: null, videoUrl: null, linkExpiresAt: null };
const links = () => [...container.querySelectorAll('a')].map((a) => [a.textContent?.trim(), a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]);

describe('ClientProjectCard', () => {
  it('ready with no walkthrough: one button, Open my demo, opening in a new tab (no Command Center link sent)', async () => {
    mockGet.mockResolvedValue({ ...base, state: 'ready', demoUrl: 'https://x/cc/demo/' });
    await render();
    expect(container.textContent).toContain(CLIENT_PROJECT_TITLE);
    expect(container.textContent).toContain('Words.');
    expect(links()).toEqual([
      ['Open my demo', 'https://x/cc/demo/', '_blank', 'noopener noreferrer'],
    ]);
  });

  it('ready with a walkthrough: Watch appears beside Open, with the movie mark (2026-12-14)', async () => {
    mockGet.mockResolvedValue({
      ...base, state: 'ready', demoUrl: 'https://x/cc/demo/', videoUrl: 'https://x/cc/walkthrough/',
    });
    await render();
    expect(links()).toEqual([
      ['Open my demo', 'https://x/cc/demo/', '_blank', 'noopener noreferrer'],
      ['Watch the walkthrough', 'https://x/cc/walkthrough/', '_blank', 'noopener noreferrer'],
    ]);
    expect(container.querySelector('[data-testid="client-project-watch"] svg')).not.toBeNull();
  });

  it('a Command Center link from the server adds its button (2026-12-29)', async () => {
    mockGet.mockResolvedValue({ ...base, state: 'ready', commandCenterUrl: 'https://x/cc/', demoUrl: 'https://x/cc/demo/' });
    await render();
    expect(links()).toEqual([
      ['Open my demo', 'https://x/cc/demo/', '_blank', 'noopener noreferrer'],
      ['Open Command Center', 'https://x/cc/', '_blank', 'noopener noreferrer'],
    ]);
  });

  it.each(['waiting', 'building', 'unavailable'])('%s: the message and no buttons', async (state) => {
    mockGet.mockResolvedValue({ ...base, state });
    await render();
    expect(container.textContent).toContain('Words.');
    expect(links()).toEqual([]);
  });

  it('a company that never booked a demo pilot sees nothing at all', async () => {
    mockGet.mockResolvedValue({ ...base, state: 'none' });
    await render();
    expect(container.innerHTML).toBe('');
  });

  it('a failed read shows nothing rather than breaking the page', async () => {
    mockGet.mockRejectedValue(new Error('403'));
    await render();
    expect(container.innerHTML).toBe('');
  });
});
