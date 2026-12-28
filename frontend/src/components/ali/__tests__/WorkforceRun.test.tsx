/**
 * SC4.3: "Watch them work" with fake timers. Nothing moves past a decision until Approve; the run completes; the
 * reduced-motion path runs the same steps to the end and the hero still lands on the right figure.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import WorkforceRun from '../WorkforceRun';
import AiBlueprint from '../AiBlueprint';
import type { SelectedOpportunity } from '../../../services/aliCardApi';
import { AI_MS, ARRIVE_MS, GAP_MS, RESULT_MS, runNodes, unattendedMs } from '../../../pages/ali/workforceRun';
import { RECOUNT_MS } from '../BlueprintHero';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPP: SelectedOpportunity = {
  key: 'construction.faster_estimates', title: 'Faster estimates', unit: 'estimates', blurb: 'b', incoming: 'Estimate request arrives',
  ai_roles: ['Intake Specialist', 'Estimator', 'Proposal Writer', 'Follow-Up Specialist'],
  ai_verbs: ['Read requests', 'Build estimates', 'Draft proposals', 'Track follow-ups'],
  outputs: ['Request captured', 'Estimate built', 'Proposal drafted', 'Follow-up scheduled'],
  human_gates: ['Approve the pricing', 'Approve the send'],
  inputs: { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 },
};
let container: HTMLDivElement;
let root: Root | null = null;
let reduced = false;
const onDone = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  reduced = false;
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); jest.useRealTimers(); });

async function renderRun(): Promise<void> {
  await act(async () => { root = createRoot(container); root.render(<WorkforceRun opportunity={OPP} inputs={OPP.inputs} onDone={onDone} />); });
}
const states = () => Array.from(container.querySelectorAll('.ac-node')).map((n) => n.getAttribute('data-state'));
const statusTexts = () => Array.from(container.querySelectorAll('.ac-st')).map((n) => n.textContent);
const watch = () => container.querySelector('.ac-watch') as HTMLButtonElement;
const approve = () => container.querySelector('.ac-approve') as HTMLButtonElement | null;
/** Each step's timer is scheduled after its render, so time moves in 50 ms slices with a render between them. */
async function advance(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 50) {
    await act(async () => { jest.advanceTimersByTime(Math.min(50, left)); });
  }
}
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click(); }); };

describe('before the first tap', () => {
  it('shows the eight nodes in order with their idle lines, and one button', async () => {
    await renderRun();
    expect(Array.from(container.querySelectorAll('.ac-who')).map((n) => n.textContent)).toEqual([
      'Incoming', 'AI employee', 'AI employee', 'Your decision', 'AI employee', 'Your decision', 'AI employee', 'Result',
    ]);
    expect(Array.from(container.querySelectorAll('.ac-node b')).map((n) => n.textContent)).toEqual([
      'Estimate request arrives', 'Intake Specialist', 'Estimator', 'Approve the pricing', 'Proposal Writer', 'Approve the send', 'Follow-Up Specialist',
      'Done, with your people in control',
    ]);
    expect(states()).toEqual(Array(8).fill('idle'));
    expect(statusTexts()[3]).toBe('Work pauses here until a person says yes');
    expect(statusTexts()[5]).toBe('Nothing leaves without a person');
    expect(watch().textContent).toBe('Watch them work');
    expect(approve()).toBeNull();
    await advance(60000);
    expect(states()).toEqual(Array(8).fill('idle'));
  });
});

describe('a run', () => {
  it('works through the AI steps at their pace and stops at the first decision until Approve', async () => {
    await renderRun();
    await click(watch());
    expect(watch().disabled).toBe(true);
    expect(watch().textContent).toBe('Working');
    expect(states()[0]).toBe('active');
    expect(statusTexts()[0]).toBe('Arrived');
    await advance(ARRIVE_MS + GAP_MS);
    expect(states().slice(0, 2)).toEqual(['done', 'active']);
    expect(statusTexts()[1]).toBe('Read requests');
    await advance(AI_MS + GAP_MS - 1);
    expect(states()[1]).toBe('active');
    await advance(1);
    expect(statusTexts()[1]).toBe('Request captured');
    await advance(AI_MS + GAP_MS);
    expect(states().slice(0, 4)).toEqual(['done', 'done', 'done', 'active']);
    expect(statusTexts()[3]).toBe('Waiting for you');
    expect(document.activeElement).toBe(approve());
    await advance(5 * 60 * 1000);
    expect(states().slice(3)).toEqual(['active', 'idle', 'idle', 'idle', 'idle']);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('Approve moves it on; it stops again at the second decision; the second Approve finishes it', async () => {
    await renderRun();
    await click(watch());
    await advance(6000);
    expect(statusTexts()[3]).toBe('Waiting for you');
    await click(approve());
    expect(statusTexts()[3]).toBe('Approved by you');
    expect(states()[4]).toBe('active');
    await advance(AI_MS + GAP_MS + 100);
    expect(states()[5]).toBe('active');
    expect(statusTexts()[5]).toBe('Waiting for you');
    await advance(5 * 60 * 1000);
    expect(states()[6]).toBe('idle');
    await click(approve());
    await advance(AI_MS + GAP_MS + 100);
    expect(states()[7]).toBe('active');
    await advance(RESULT_MS + GAP_MS + 100);
    expect(states()).toEqual(Array(8).fill('done'));
    expect(statusTexts()[7]).toBe('27 minutes back on this one');
    expect(container.querySelector('.ac-runres')?.textContent?.replace(/\s+/g, ' ').trim())
      .toBe('That was one of 60 this week. Today each takes 45 min of staff time. With this team it takes about 18 min, spent on the two decisions that matter.');
    expect(onDone).toHaveBeenCalledTimes(1);
    // Later renders (a slider moved after the run) must not tell the hero again.
    // A parent may pass a fresh callback on every render; a finished run still reports once.
    await act(async () => { root?.render(<WorkforceRun opportunity={OPP} inputs={{ ...OPP.inputs, perWeek: 80 }} onDone={() => onDone()} />); });
    await act(async () => { root?.render(<WorkforceRun opportunity={OPP} inputs={{ ...OPP.inputs, perWeek: 90 }} onDone={() => onDone()} />); });
    await advance(2000);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(watch().disabled).toBe(false);
    expect(watch().textContent).toBe('Watch again');
  });

  it('Watch again starts over and finishes again, telling the hero once more', async () => {
    await renderRun();
    for (let run = 1; run <= 2; run += 1) {
      await click(watch());
      expect(states()[0]).toBe('active');
      expect(container.querySelector('.ac-runres')).toBeNull();
      await advance(10000);
      await click(approve());
      await advance(10000);
      await click(approve());
      await advance(10000);
      expect(onDone).toHaveBeenCalledTimes(run);
    }
  });

  it('decisions read "Waiting for you" then "Approved by you": the state is in words, not only color', async () => {
    await renderRun();
    await click(watch());
    await advance(10000);
    const gate = container.querySelectorAll('.ac-node')[3];
    expect(gate.className).toContain('ac-node-hu');
    expect(gate.querySelector('.ac-st')?.textContent).toBe('Waiting for you');
    await click(approve());
    expect(gate.querySelector('.ac-st')?.textContent).toBe('Approved by you');
    expect(gate.getAttribute('data-state')).toBe('done');
  });
});

describe('styles', () => {
  // Regression: a finished node once carried "ac-done", the Exchange thank-you box's class, and rendered as a green card
  // with a green-on-green icon. No class on a node may have a rule of its own outside the run's ac-node rules.
  it('no class a node carries is styled on its own elsewhere in the card stylesheet', async () => {
    const css = fs.readFileSync(path.join(__dirname, '../../../pages/ali/aliCard.css'), 'utf8');
    await renderRun();
    await click(watch());
    await advance(10000);
    await click(approve());
    await advance(10000);
    await click(approve());
    await advance(10000);
    const classes = new Set(Array.from(container.querySelectorAll('.ac-node')).flatMap((n) => Array.from(n.classList)));
    expect([...classes].filter((c) => c.startsWith('ac-run-')).sort()).toEqual(['ac-run-done']);
    for (const c of classes) {
      if (c === 'ac-node' || c.startsWith('ac-node-')) continue;
      expect(css).not.toMatch(new RegExp(`\\.ali-card \\.${c}[\\s{:,]`));
    }
  });
});

describe('timing', () => {
  it('about 1.5 s per AI step and 8.8 s without the taps (the reference pace)', () => {
    expect(AI_MS).toBe(1500);
    expect(unattendedMs(runNodes(OPP, OPP.inputs))).toBe(ARRIVE_MS + 4 * AI_MS + RESULT_MS + 6 * GAP_MS);
    expect(unattendedMs(runNodes(OPP, OPP.inputs))).toBe(8720);
  });
});

describe('reduced motion and the hero', () => {
  async function renderBlueprint(): Promise<void> {
    await act(async () => {
      root = createRoot(container);
      root.render(<AiBlueprint opportunity={OPP} crumb="Construction / Faster estimates" onGetBlueprint={jest.fn()} onBuild={jest.fn()} onOthers={jest.fn()} />);
    });
  }
  const big = () => container.querySelector('.ac-big') as HTMLElement;

  it('with motion, a finished run counts the hero up from zero, pulses, and lands on the figure', async () => {
    await renderBlueprint();
    await click(watch());
    await advance(10000);
    await click(approve());
    await advance(10000);
    await click(approve());
    await advance(AI_MS + GAP_MS + RESULT_MS + GAP_MS + 150);
    expect(container.querySelector('.ac-runres')).not.toBeNull();
    expect(big().className).toContain('ac-pulse');
    expect(big().textContent).not.toBe('$42,120');
    await advance(RECOUNT_MS + 100);
    expect(big().className).not.toContain('ac-pulse');
    expect(big().textContent).toBe('$42,120');
  });

  it('reduced motion: the same steps run to the end, and the hero never counts or pulses', async () => {
    reduced = true;
    await renderBlueprint();
    await click(watch());
    await advance(10000);
    await click(approve());
    await advance(10000);
    await click(approve());
    // Checked right as the run ends, inside the window where a count-up would still be running.
    await advance(AI_MS + GAP_MS + RESULT_MS + GAP_MS + 150);
    expect(states()).toEqual(Array(8).fill('done'));
    expect(container.querySelector('.ac-runres')).not.toBeNull();
    expect(big().className).not.toContain('ac-pulse');
    expect(big().textContent).toBe('$42,120');
  });
});
