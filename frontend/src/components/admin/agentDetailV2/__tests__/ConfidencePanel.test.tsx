import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ConfidencePanel from '../ConfidencePanel';
import type { MayaOutboundConfidence } from '../../../../services/mayaConsoleApi';

/**
 * What this pins is the ONE property that makes a confidence number safe to show a reviewer who
 * is about to send mail to a real learner: that an absence is never drawn as a zero.
 *
 * `percent: null` means no input was recorded. Rendered as "0%" that becomes a claim about the
 * person - "we measured them and they scored nothing" - when the truth is a claim about us. The
 * same goes for a single unrecorded input inside the table.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | undefined;

async function render(confidence: MayaOutboundConfidence): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<ConfidencePanel confidence={confidence} />);
  });
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = undefined;
  container?.remove();
});

const text = () => (container.textContent || '');

const input = (over: Partial<MayaOutboundConfidence['inputs'][0]> = {}) => ({
  key: 'engagement',
  label: 'Their engagement (E)',
  why: 'Whether this person has actually been doing anything with us.',
  weight: 30,
  measured: '60 of 100',
  normalized: 0.6,
  recorded: true,
  ...over,
});

describe('a real score renders, so the absences below mean something', () => {
  it('CONTROL - shows the percentage, the coverage and a progress bar', async () => {
    await render({ percent: 72, coverage: 100, inputs: [input()], caveats: [] });
    expect(text()).toContain('72%');
    expect(text()).toContain('built from 100% of the inputs');
    expect(container.querySelectorAll('.progress-bar')).toHaveLength(1);
  });

  it('prints every input with its weight and what was measured', async () => {
    await render({ percent: 72, coverage: 100, inputs: [input()], caveats: [] });
    expect(text()).toContain('Their engagement (E)');
    expect(text()).toContain('60 of 100');
    expect(text()).toContain('30');
    // The reason the input is in the score at all, because a weight with no reason is not
    // something a reviewer can check.
    expect(text()).toContain('Whether this person has actually been doing anything with us.');
  });
});

describe('an absence is never a zero', () => {
  it('renders no score, and no bar, when nothing was recorded', async () => {
    await render({
      percent: null,
      coverage: 0,
      inputs: [input({ normalized: null, recorded: false, measured: 'not recorded' })],
      caveats: ['Nothing behind this message is recorded, so there is no score to give.'],
    });
    // Scoped to the HEADLINE, not the whole panel: "built from 0% of the inputs" is a correct
    // sentence about coverage, so a blanket search for "0%" would fail on honest copy.
    const headline = container.querySelector('.fs-4');
    expect(headline?.textContent?.trim()).toBe('no score');
    expect(headline?.textContent).not.toContain('%');
    // A bar at zero width still reads as a measurement of zero. There must be no bar at all.
    expect(container.querySelectorAll('.progress-bar')).toHaveLength(0);
  });

  it('says "not recorded" for an unrecorded input rather than 0% or a dash', async () => {
    await render({
      percent: 80,
      coverage: 20,
      inputs: [input({ normalized: null, recorded: false, measured: 'no Governor decision' })],
      caveats: [],
    });
    expect(text()).toContain('not recorded');
    expect(text()).toContain('no Governor decision');
  });

  it('shows every caveat, because a thin score has to say it is thin', async () => {
    await render({
      percent: 20,
      coverage: 20,
      inputs: [input()],
      caveats: ['Your past agreement is measured over only 5 decisions.', 'Shadow mode.'],
    });
    expect(text()).toContain('only 5 decisions');
    expect(text()).toContain('Shadow mode.');
  });
});

describe('a low score is not drawn as an alarm', () => {
  it('reads as low, not as a failure, because the gap is in what we know', async () => {
    // Every message in this queue on 2026-12-04 scores low, because the Governor picked people
    // with almost no recorded engagement. That is a finding about the system, not a verdict on
    // the recipient, so it must not render in the colour reserved for something being wrong.
    await render({ percent: 12, coverage: 100, inputs: [input()], caveats: [] });
    expect(text()).toContain('12%');
    expect(text()).toContain('low');
    expect(container.querySelectorAll('.bg-danger')).toHaveLength(0);
    expect(container.querySelectorAll('.text-danger')).toHaveLength(0);
  });

  it('reads as high when it genuinely is', async () => {
    await render({ percent: 88, coverage: 100, inputs: [input()], caveats: [] });
    expect(text()).toContain('high');
    expect(container.querySelectorAll('.bg-success')).toHaveLength(1);
  });
});
