/**
 * SC4.2: "Your AI Blueprint" as a visitor uses it: BlueprintHero, SplitTheWork and ReturnCalculator inside AiBlueprint.
 * Every figure on the screen follows the four inputs on the same screen.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import AiBlueprint from '../AiBlueprint';
import type { BlueprintInputs, SelectedOpportunity } from '../../../services/aliCardApi';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPP: SelectedOpportunity = {
  key: 'construction.estimates', title: 'Faster estimates', unit: 'estimates', blurb: 'b', incoming: 'Request arrives',
  ai_roles: ['R1', 'R2', 'R3', 'R4'], ai_verbs: ['Read the request', 'Price it', 'Draft the estimate', 'Chase the reply'],
  outputs: ['o1', 'o2', 'o3', 'o4'], human_gates: ['Approve the price', 'Approve what goes out'],
  inputs: { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 },
};
let container: HTMLDivElement;
let root: Root | null = null;
const onGetBlueprint = jest.fn<void, [BlueprintInputs]>();
const onBuild = jest.fn<void, [BlueprintInputs]>();
const onOthers = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(opp: SelectedOpportunity = OPP): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(<AiBlueprint opportunity={opp} crumb="Construction / Faster estimates" onGetBlueprint={onGetBlueprint} onBuild={onBuild} onOthers={onOthers} />);
  });
}
const $ = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const texts = (sel: string) => Array.from(container.querySelectorAll(sel)).map((e) => e.textContent);
const slider = (field: string) => container.querySelector(`input[type="range"][data-field="${field}"]`) as HTMLInputElement;
const byText = (sel: string, t: string) => Array.from(container.querySelectorAll(sel)).find((e) => e.textContent?.includes(t)) as HTMLElement;
async function slide(field: string, v: number): Promise<void> {
  await act(async () => {
    const el = slider(field);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function click(el: Element | null): Promise<void> { await act(async () => { (el as HTMLElement).click(); }); }
const table = () => Object.fromEntries(Array.from(container.querySelectorAll('.ac-tbl tr')).map((r) => [r.querySelector('th')?.textContent, r.querySelector('td')?.textContent]));
const snapshot = () => ({ big: $('.ac-big')?.textContent, sub: $('.ac-bigsub')?.textContent, pct: $('.ac-stat-time b')?.textContent, table: table() });

describe('the check case', () => {
  it('reads $42,120 and, on Hours, 1,404, with the inputs in one line', async () => {
    await render();
    expect($('.ac-crumb')?.textContent).toBe('Construction / Faster estimates');
    expect($('.ac-big')?.textContent).toBe('$42,120');
    expect($('.ac-biglab')?.textContent).toBe('of staff time recovered each year');
    expect($('.ac-bigsub')?.textContent).toBe('60 estimates a week, 45 minutes each, at $30 an hour');
    expect(texts('.ac-stat b')).toEqual(['60%', '4', '2']);
    expect(table()).toEqual({
      'Staff time spent on this today': '$70,200', 'Still done by your people': '$28,080', 'Recovered each year': '$42,120',
      'Hours recovered': '1,404', 'Equal to workdays': '175.5',
    });
    await click(byText('.ac-seg button', 'Hours'));
    expect($('.ac-big')?.textContent).toBe('1,404');
    expect($('.ac-biglab')?.textContent).toBe('hours recovered each year');
  });
});

describe('every figure follows the inputs', () => {
  it.each([
    ['perWeek', 120, '$84,240', '120 estimates a week, 45 minutes each, at $30 an hour', '60%'],
    ['minutesEach', 90, '$84,240', '60 estimates a week, 90 minutes each, at $30 an hour', '60%'],
    ['hourlyRate', 60, '$84,240', '60 estimates a week, 45 minutes each, at $60 an hour', '60%'],
    ['recoveryPercent', 30, '$21,060', '60 estimates a week, 45 minutes each, at $30 an hour', '30%'],
  ])('moving %s to %p moves the hero, the line, the fact and the table together', async (field, v, big, sub, pct) => {
    await render();
    const before = snapshot();
    await slide(field, v);
    const after = snapshot();
    expect(after.big).toBe(big);
    expect(after.sub).toBe(sub);
    expect(after.pct).toBe(pct);
    expect(after.table['Recovered each year']).toBe(big);
    // The hourly cost changes dollars only: hours and workdays stay, which is itself the model following its inputs.
    if (field === 'hourlyRate') expect(after.table['Hours recovered']).toBe(before.table['Hours recovered']);
    else {
      expect(after.table['Hours recovered']).not.toBe(before.table['Hours recovered']);
      expect(after.table['Equal to workdays']).not.toBe(before.table['Equal to workdays']);
    }
    expect(after.table['Still done by your people']).not.toBe(before.table['Still done by your people']);
    if (field !== 'recoveryPercent') expect(after.table['Staff time spent on this today']).not.toBe(before.table['Staff time spent on this today']);
  });

  it('a value outside the range is held at the edge', async () => {
    await render();
    await slide('perWeek', 9999);
    expect($('.ac-bigsub')?.textContent).toBe('400 estimates a week, 45 minutes each, at $30 an hour');
    await slide('recoveryPercent', 62);
    expect($('.ac-stat-time b')?.textContent).toBe('60%');
  });

  it('the unit switch follows the sliders too', async () => {
    await render();
    await click(byText('.ac-seg button', 'Workdays'));
    expect($('.ac-big')?.textContent).toBe('175.5');
    await slide('recoveryPercent', 30);
    expect($('.ac-big')?.textContent).toBe('87.8');
    await click(byText('.ac-seg button', 'Per week'));
    expect($('.ac-big')?.textContent).toBe('14');
    expect($('.ac-biglab')?.textContent).toBe('hours of repetitive work off the team every week');
  });
});

describe('keyboard and signals', () => {
  it('sliders are native ranges with a label, the spec limits and a spoken value, reachable by Tab', async () => {
    await render();
    const all = Array.from(container.querySelectorAll('input[type="range"]')) as HTMLInputElement[];
    expect(all.map((s) => [s.closest('label')?.querySelector('span')?.textContent, s.min, s.max, s.step])).toEqual([
      ['Estimates per week', '1', '400', '1'], ['Minutes each, today', '2', '240', '1'], ['Hourly labor cost', '15', '150', '1'],
      ['Time AI takes off each one', '20', '80', '5'],
    ]);
    expect(all.map((s) => s.getAttribute('aria-valuetext'))).toEqual(['60 estimates a week', '45 minutes each', '30 dollars an hour', '60 percent']);
    expect(all.every((s) => s.tabIndex >= 0 && !s.disabled)).toBe(true);
    expect(texts('.ac-sl output')).toEqual(['60', '45 min', '$30', '60%']);
  });

  it('color is never the only signal: the chosen unit is aria-pressed, the key row and the columns are named in words', async () => {
    await render();
    expect(Array.from(container.querySelectorAll('.ac-seg button')).map((b) => [b.textContent, b.getAttribute('aria-pressed')]))
      .toEqual([['Dollars', 'true'], ['Hours', 'false'], ['Workdays', 'false'], ['Per week', 'false']]);
    await click(byText('.ac-seg button', 'Hours'));
    expect(texts('.ac-seg button[aria-pressed="true"]')).toEqual(['Hours']);
    expect(container.querySelector('.ac-seg')?.getAttribute('aria-label')).toBe('Show the return as');
    expect($('.ac-tbl tr.ac-key th')?.textContent).toBe('Recovered each year');
    expect($('.ac-tbl th')?.getAttribute('scope')).toBe('row');
    expect(texts('.ac-split h3')).toEqual(['AI employees do', 'Your people keep']);
  });
});

describe('the rest of the screen', () => {
  it('Split the Work lists the four AI verbs and what your people keep', async () => {
    await render();
    expect(texts('.ac-split-ai li')).toEqual(['Read the request', 'Price it', 'Draft the estimate', 'Chase the reply']);
    expect(texts('.ac-split-human li')).toEqual(['Approve the price', 'Approve what goes out', 'Handle the exceptions', 'Own the relationship']);
  });

  it('the capacity line shows, and no revenue figure appears', async () => {
    await render();
    expect(container.textContent).toContain('This is staff capacity, not cash savings or new revenue. Those are sized together in a discovery call.');
    expect(container.textContent).not.toMatch(/revenue (of|figure|gain)|\bprofit\b|\bROI\b/i);
  });

  it('the three actions hand back the current inputs', async () => {
    await render();
    await slide('perWeek', 80);
    await click(byText('button', 'Get my AI Blueprint'));
    await click(byText('button', 'Build this with Ali'));
    await click(byText('button', 'See the other opportunities'));
    expect(onGetBlueprint).toHaveBeenCalledWith({ perWeek: 80, minutesEach: 45, hourlyRate: 30, recovery: 0.6 });
    expect(onBuild).toHaveBeenCalledWith({ perWeek: 80, minutesEach: 45, hourlyRate: 30, recovery: 0.6 });
    expect(onOthers).toHaveBeenCalledTimes(1);
  });
});

describe('SC9.4: "Build this with Ali" opens the sign-up form on the live card, signed out', () => {
  const mount = async (props: Partial<React.ComponentProps<typeof AiBlueprint>>): Promise<void> => {
    await act(async () => {
      root = createRoot(container);
      root.render(<AiBlueprint opportunity={OPP} crumb="c" onBuild={onBuild} {...props} />);
    });
  };
  it('with buildSignup and a visit: the form opens at once (no "Create my account" button first), and onBuild still runs', async () => {
    await mount({ buildSignup: true, signupSessionId: 'visit-1' });
    const build = byText('button', 'Build this with Ali')!;
    expect(build.getAttribute('aria-expanded')).toBe('false');
    expect($('form[aria-label="Create my account"]')).toBeNull();
    await click(build);
    expect(build.getAttribute('aria-expanded')).toBe('true');
    expect($('form[aria-label="Create my account"]')).not.toBeNull();
    expect(onBuild).toHaveBeenCalledTimes(1);
  });
  it('without buildSignup (signed in, or the saved page), or with no visit: only onBuild, no form', async () => {
    await mount({ signupSessionId: 'visit-1' });
    await click(byText('button', 'Build this with Ali'));
    expect($('form[aria-label="Create my account"]')).toBeNull();
    expect(byText('button', 'Build this with Ali')!.hasAttribute('aria-expanded')).toBe(false);
    act(() => root?.unmount());
    await mount({ buildSignup: true, signupSessionId: null });
    await click(byText('button', 'Build this with Ali'));
    expect($('form[aria-label="Create my account"]')).toBeNull();
    expect(onBuild).toHaveBeenCalledTimes(2);
  });
});
