import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import OpsTour, { TOUR_STORAGE_KEY, readSavedStop } from '../OpsTour';
import { TOUR_STOPS } from '../tourStops';
import { ringBox } from '../useTourRing';
import { OPS_BASE } from '../../screens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const visited: string[] = [];
const pressed = jest.fn();

/** Stands in for the screens: records every path, and fails the test if anything presses its button. */
function Screens(): React.ReactElement {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  React.useEffect(() => { visited.push(pathname); }, [pathname]);
  return (
    <main>
      <span data-testid="path">{pathname}</span>
      <button type="button" data-testid="wander" onClick={() => navigate(`${OPS_BASE}/reports`)}>Wander</button>
      {pathname === OPS_BASE && <button type="button" data-testid="today-lens-all" onClick={pressed}>Everything</button>}
      {pathname.endsWith('/sample-renee-okafor') && <div data-testid="student360-cards" onClick={pressed} />}
      <input data-testid="typing" />
    </main>
  );
}
const $ = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => act(async () => { $(id)!.click(); });
const path = () => $('path')!.textContent;
const at = (id: string) => TOUR_STOPS.findIndex((s) => s.id === id);
async function choose(id: string): Promise<void> {
  await act(async () => {
    const sel = $('tour-jump') as HTMLSelectElement;
    sel.value = String(at(id));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function open(start = OPS_BASE): Promise<void> {
  await act(async () => { root.render(<MemoryRouter initialEntries={[start]}><OpsTour /><Screens /></MemoryRouter>); });
  await click('tour-start');
}

beforeEach(() => {
  window.localStorage.clear(); visited.length = 0; pressed.mockReset();
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); jest.restoreAllMocks(); });

describe('OpsTour', () => {
  it('stays closed until asked, then opens on the welcome without moving the page', async () => {
    await act(async () => { root.render(<MemoryRouter initialEntries={[`${OPS_BASE}/setup`]}><OpsTour /><Screens /></MemoryRouter>); });
    expect($('ops-tour')).toBeNull();
    await click('tour-start');
    expect($('tour-title')!.textContent).toBe('Welcome to the tour');
    expect(document.activeElement).toBe($('tour-title'));
    expect(visited).toEqual([`${OPS_BASE}/setup`]);
  });

  it('walks every screen with Next, skips loading Support, never presses anything, and finishes', async () => {
    await open();
    for (let n = 1; n < TOUR_STOPS.length; n += 1) {
      await click('tour-next');
      expect($('tour-title')!.textContent).toBe(TOUR_STOPS[n].title);
    }
    expect(visited).toContain(`${OPS_BASE}/students/sample-renee-okafor`);
    expect(visited).toContain(`${OPS_BASE}/payments/tfc-audit`);
    expect(visited).not.toContain(`${OPS_BASE}/support`);
    expect(new Set(visited).size).toBe(15);
    expect(pressed).not.toHaveBeenCalled();
    expect($('tour-tickets')!.getAttribute('rel')).toContain('noopener');
    await click('tour-next');
    expect($('ops-tour')).toBeNull();
    expect(readSavedStop()).toBe(0);
  });

  it('opens Support only from the button that warns about it', async () => {
    await open();
    await choose('support'); await click('tour-go');
    expect(path()).toBe(OPS_BASE);
    expect($('tour-elsewhere')!.textContent).toContain('can save student links');
    expect($('tour-show-1')).toBeNull();
    await click('tour-next'); await click('tour-back');
    expect(visited).not.toContain(`${OPS_BASE}/support`);
    await click('tour-open');
    expect(path()).toBe(`${OPS_BASE}/support`);
    expect($('tour-elsewhere')).toBeNull();
  });

  it('choosing from the list does nothing until Go is pressed', async () => {
    await open();
    await choose('reports'); await choose('student360');
    expect(visited).toEqual([OPS_BASE]);
    expect($('tour-title')!.textContent).toBe('Welcome to the tour');
    await click('tour-go');
    expect(visited).toEqual([OPS_BASE, `${OPS_BASE}/students/sample-renee-okafor`]);
  });

  it('picks up at the saved step without moving, and offers the way back', async () => {
    window.localStorage.setItem(TOUR_STORAGE_KEY, 'payments');
    await open(`${OPS_BASE}/students/sample-renee-okafor`);
    expect($('tour-title')!.textContent).toBe('Payments');
    expect(visited).toEqual([`${OPS_BASE}/students/sample-renee-okafor`]);
    expect($('tour-elsewhere')!.textContent).toContain('real student records');
    await click('tour-open');
    expect(path()).toBe(`${OPS_BASE}/payments`);
  });

  it('stays on its step when the person goes somewhere else', async () => {
    await open();
    await click('tour-next');
    expect($('tour-elsewhere')).toBeNull();
    await click('wander');
    expect(path()).toBe(`${OPS_BASE}/reports`);
    expect($('tour-title')!.textContent).toBe('Today');
    expect($('tour-ring')).toBeNull();
    await click('tour-open');
    expect(path()).toBe(OPS_BASE);
  });

  it('a real student page does not count as the sample student', async () => {
    window.localStorage.setItem(TOUR_STORAGE_KEY, 'student360');
    await open(`${OPS_BASE}/students/3f0e-real`);
    expect($('tour-elsewhere')).not.toBeNull();
    expect($('tour-show-1')).toBeNull();
  });

  it('rings what it is about, and says so when that part is missing', async () => {
    await open();
    await click('tour-next');
    expect($('tour-ring')).not.toBeNull();
    expect($('tour-missing')).toBeNull();
    await click('tour-show-2');
    expect($('tour-show-2')!.getAttribute('aria-pressed')).toBe('true');
    expect($('tour-ring')).toBeNull();
    expect($('tour-missing')).not.toBeNull();
  });

  it('finds a part that loads late', async () => {
    jest.useFakeTimers();
    try {
      await open();
      await click('tour-next');
      await click('tour-show-2');
      expect($('tour-ring')).toBeNull();
      const late = document.createElement('div');
      late.setAttribute('data-testid', 'today-queue');
      host.appendChild(late);
      await act(async () => { jest.advanceTimersByTime(300); });
      expect($('tour-ring')).not.toBeNull();
    } finally { jest.useRealTimers(); }
  });

  it('rings only the visible width of a table that scrolls sideways', () => {
    const scroller = document.createElement('div');
    const table = document.createElement('div');
    scroller.appendChild(table); host.appendChild(scroller);
    const rect = (left: number, right: number) => () => ({ left, right, top: 100, bottom: 300, width: right - left, height: 200 }) as DOMRect;
    table.getBoundingClientRect = rect(50, 1250);
    scroller.getBoundingClientRect = rect(40, 840);
    expect(ringBox(table)).toEqual({ left: 44, top: 94, width: 1212, height: 212 });
    scroller.style.overflowX = 'auto';
    expect(ringBox(table)).toEqual({ left: 44, top: 94, width: 802, height: 212 });
  });

  it('Escape closes it from its card and returns focus, but not while typing on a screen', async () => {
    await open();
    await act(async () => { $('typing')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect($('ops-tour')).not.toBeNull();
    await act(async () => { $('tour-title')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect($('ops-tour')).toBeNull();
    expect(document.activeElement).toBe($('tour-start'));
  });

  it('Hide steps keeps the controls, and the next stop shows its steps again', async () => {
    await open();
    await click('tour-next');
    await click('tour-minimize');
    expect($('tour-show-1')).toBeNull();
    expect($('tour-next')).not.toBeNull();
    await click('tour-next');
    expect($('tour-show-1')).not.toBeNull();
  });

  it('works when storage is blocked or holds a bad step', async () => {
    window.localStorage.setItem(TOUR_STORAGE_KEY, 'not-a-stop');
    expect(readSavedStop()).toBe(0);
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    await open();
    await click('tour-next');
    expect($('tour-title')!.textContent).toBe('Today');
  });
});
