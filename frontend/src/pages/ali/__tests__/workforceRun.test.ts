/** SC4.3: the run's data, without a browser. */
import { DURATION, GAP_MS, minutesBack, nodeStatus, resultLine, runNodes, unattendedMs } from '../workforceRun';

const O = {
  incoming: 'In', ai_roles: ['A', 'B', 'C', 'D'], ai_verbs: ['va', 'vb', 'vc', 'vd'], outputs: ['oa', 'ob', 'oc', 'od'], human_gates: ['G1', 'G2'],
};
const I = { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 };

describe('runNodes', () => {
  it('the same eight-node shape for every opportunity, gates third and fifth after the AI steps', () => {
    const n = runNodes(O, I);
    expect(n.map((x) => x.kind)).toEqual(['in', 'ai', 'ai', 'hu', 'ai', 'hu', 'ai', 'out']);
    expect(n.map((x) => x.name)).toEqual(['In', 'A', 'B', 'G1', 'C', 'G2', 'D', 'Done, with your people in control']);
    expect(n.filter((x) => x.kind === 'ai').map((x) => [x.working, x.done])).toEqual([['va', 'oa'], ['vb', 'ob'], ['vc', 'oc'], ['vd', 'od']]);
    expect(n[7].done).toBe('27 minutes back on this one');
  });
});

describe('nodeStatus', () => {
  const n = runNodes(O, I);
  it('idle before the run, then done behind the step, active at it, idle ahead', () => {
    expect(nodeStatus(n[3], 3, -1)).toEqual({ state: 'idle', text: 'Work pauses here until a person says yes' });
    expect(nodeStatus(n[3], 3, 3)).toEqual({ state: 'active', text: 'Waiting for you' });
    expect(nodeStatus(n[3], 3, 4)).toEqual({ state: 'done', text: 'Approved by you' });
    expect(nodeStatus(n[4], 4, 3)).toEqual({ state: 'idle', text: 'vc' });
    expect(nodeStatus(n[1], 1, 8)).toEqual({ state: 'done', text: 'oa' });
  });
});

describe('minutes and the result line', () => {
  it.each([[45, 0.6, 27, 18], [30, 0.5, 15, 15], [2, 0.2, 0, 2], [240, 0.8, 192, 48], [25, 0.55, 14, 11]])(
    '%d min at %p: %d back, %d left', (min, rec, back, left) => {
      expect(minutesBack({ ...I, minutesEach: min, recovery: rec })).toBe(back);
      expect(resultLine({ ...I, minutesEach: min, recovery: rec })).toEqual({ perWeek: 60, today: min, after: left });
    },
  );
  it('the unattended time counts AI steps, arrival and result, never the decisions', () => {
    expect(unattendedMs(runNodes(O, I))).toBe(DURATION.in + 4 * DURATION.ai + DURATION.out + 6 * GAP_MS);
  });
});
